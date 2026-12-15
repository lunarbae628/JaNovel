package com.janovel.domain.interview.app;

import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.interview.dto.RecordingLink;
import com.janovel.domain.interview.exception.InterviewErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.global.storage.FilePurpose;
import com.janovel.global.storage.ObjectStorage;
import com.janovel.global.storage.StoredFiles;
import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 면접 질문에 붙는 녹음 파일의 업로드·서명 주소·삭제. 저장소 호출이 있어 메서드 전체를 트랜잭션으로 감싸지 않는다. */
@Service
public class InterviewRecordings {

    static final Duration LINK_TTL = Duration.ofMinutes(5);

    private static final Logger log = LoggerFactory.getLogger(InterviewRecordings.class);

    private final JdbcClient jdbc;
    private final StoredFiles storedFiles;
    private final ObjectStorage storage;
    private final TransactionTemplate tx;

    public InterviewRecordings(JdbcClient jdbc, StoredFiles storedFiles, ObjectStorage storage,
                               PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.storedFiles = storedFiles;
        this.storage = storage;
        this.tx = new TransactionTemplate(transactionManager);
    }

    public UUID upload(long userId, long applicationId, String clientId, UUID expectedVersion,
                       String contentType, long size, InputStream body) {
        requireQuestion(userId, applicationId, clientId);
        var file = storedFiles.reserve(userId, FilePurpose.INTERVIEW_RECORDING, contentType, size);
        try {
            storage.put(file.objectKey(), contentType, size, body);
            tx.executeWithoutResult(status -> link(applicationId, clientId, expectedVersion, file.id()));
            return file.id();
        } catch (RuntimeException e) {
            requestDeleteQuietly(file.id());
            if (e instanceof CustomException custom) {
                throw custom;
            }
            log.warn("녹음 저장 실패 applicationId={} clientId={}", applicationId, clientId, e);
            throw new CustomException(InterviewErrorCode.STORAGE_UNAVAILABLE, e);
        }
    }

    public RecordingLink link(long userId, long applicationId, String clientId) {
        requireQuestion(userId, applicationId, clientId);
        record Recording(UUID version, String key) {}
        var recording = jdbc.sql("""
                SELECT f.id, f.object_key FROM interview_questions q JOIN stored_files f ON f.id = q.recording_file_id
                WHERE q.application_id = :app AND q.client_id = :cid
                    AND f.status = 'ready' AND f.delete_requested_at IS NULL
                """).param("app", applicationId).param("cid", clientId)
                .query((row, index) -> new Recording(row.getObject("id", UUID.class), row.getString("object_key"))).optional()
                .orElseThrow(() -> new CustomException(InterviewErrorCode.RECORDING_NOT_FOUND));
        var expiresAt = Instant.now().plus(LINK_TTL);
        return new RecordingLink(storage.presignGet(recording.key(), LINK_TTL), expiresAt, recording.version());
    }

    public void delete(long userId, long applicationId, String clientId, UUID expectedVersion) {
        requireQuestion(userId, applicationId, clientId);
        tx.executeWithoutResult(status -> {
            var current = lockRecording(applicationId, clientId, expectedVersion);
            jdbc.sql("UPDATE interview_questions SET recording_file_id = NULL WHERE application_id = :app AND client_id = :cid")
                    .param("app", applicationId).param("cid", clientId).update();
            current.ifPresent(id -> storedFiles.requestDelete(List.of(id)));
        });
    }

    private void link(long applicationId, String clientId, UUID expectedVersion, UUID newFile) {
        var previous = lockRecording(applicationId, clientId, expectedVersion);
        storedFiles.markReady(newFile);
        jdbc.sql("UPDATE interview_questions SET recording_file_id = :file WHERE application_id = :app AND client_id = :cid")
                .param("file", newFile).param("app", applicationId).param("cid", clientId).update();
        previous.ifPresent(id -> storedFiles.requestDelete(List.of(id)));
    }

    /** 질문 행을 잠근 뒤 조회했던 녹음과 비교한다. 최초 저장은 연결된 파일이 없어야 한다. */
    private Optional<UUID> lockRecording(long applicationId, String clientId, UUID expectedVersion) {
        var rows = jdbc.sql("""
                SELECT recording_file_id FROM interview_questions
                WHERE application_id = :app AND client_id = :cid FOR UPDATE
                """).param("app", applicationId).param("cid", clientId)
                .query((row, index) -> Optional.ofNullable(row.getObject("recording_file_id", UUID.class))).list();
        if (rows.isEmpty()) {
            throw new CustomException(InterviewErrorCode.INTERVIEW_QUESTION_NOT_FOUND);
        }
        var current = rows.get(0);
        if (!current.equals(Optional.ofNullable(expectedVersion))) {
            throw new CustomException(InterviewErrorCode.RECORDING_CONFLICT);
        }
        return current;
    }

    private void requestDeleteQuietly(UUID id) {
        try {
            storedFiles.requestDelete(List.of(id));
        } catch (RuntimeException e) {
            log.warn("녹음 삭제 요청 실패 fileId={}; 정리 작업이 오래된 uploading 행으로 거둔다", id, e);
        }
    }

    private void requireQuestion(long userId, long applicationId, String clientId) {
        long apps = jdbc.sql("SELECT count(*) FROM applications WHERE id = :id AND user_id = :userId")
                .param("id", applicationId).param("userId", userId).query(Long.class).single();
        if (apps == 0) {
            throw new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND);
        }
        long questions = jdbc.sql("SELECT count(*) FROM interview_questions WHERE application_id = :id AND client_id = :cid")
                .param("id", applicationId).param("cid", clientId).query(Long.class).single();
        if (questions == 0) {
            throw new CustomException(InterviewErrorCode.INTERVIEW_QUESTION_NOT_FOUND);
        }
    }
}
