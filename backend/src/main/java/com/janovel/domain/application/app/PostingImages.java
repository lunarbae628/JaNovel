package com.janovel.domain.application.app;

import com.janovel.domain.application.dto.PostingImageLink;
import com.janovel.domain.application.exception.ApplicationErrorCode;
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

@Service
public class PostingImages {

    private static final Duration LINK_TTL = Duration.ofMinutes(5);
    private static final Logger log = LoggerFactory.getLogger(PostingImages.class);

    private final JdbcClient jdbc;
    private final StoredFiles files;
    private final ObjectStorage storage;
    private final TransactionTemplate tx;

    public PostingImages(JdbcClient jdbc, StoredFiles files, ObjectStorage storage,
                         PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.files = files;
        this.storage = storage;
        this.tx = new TransactionTemplate(transactionManager);
    }

    public void upload(long userId, long applicationId, String contentType, long size, InputStream body) {
        boolean belongsToUser = jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM applications WHERE id = :id AND user_id = :userId)
                """).param("id", applicationId).param("userId", userId).query(Boolean.class).single();
        if (!belongsToUser) {
            throw new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND);
        }

        var pending = files.reserve(userId, FilePurpose.POSTING_IMAGE, contentType, size);
        try {
            storage.put(pending.objectKey(), contentType, size, body);
            tx.executeWithoutResult(status -> {
                var previous = lockFile(userId, applicationId);
                files.markReady(pending.id());
                jdbc.sql("UPDATE applications SET source_image_file_id = :file WHERE id = :id")
                        .param("file", pending.id()).param("id", applicationId).update();
                previous.ifPresent(id -> files.requestDelete(List.of(id)));
            });
        } catch (RuntimeException error) {
            try {
                files.requestDelete(List.of(pending.id()));
            } catch (RuntimeException cleanupError) {
                log.warn("공고 이미지 삭제 요청 실패 fileId={}", pending.id(), cleanupError);
            }
            if (error instanceof CustomException custom) {
                throw custom;
            }
            log.warn("공고 이미지 저장 실패 applicationId={}", applicationId, error);
            throw new CustomException(ApplicationErrorCode.IMAGE_STORAGE_UNAVAILABLE, error);
        }
    }

    public PostingImageLink link(long userId, long applicationId) {
        var key = jdbc.sql("""
                SELECT f.object_key
                FROM applications a LEFT JOIN stored_files f
                    ON a.source_image_file_id = f.id AND f.status = 'ready' AND f.delete_requested_at IS NULL
                WHERE a.id = :id AND a.user_id = :userId
                """).param("id", applicationId).param("userId", userId)
                .query((row, index) -> Optional.ofNullable(row.getString("object_key"))).optional()
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND))
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.IMAGE_NOT_FOUND));
        return new PostingImageLink(storage.presignGet(key, LINK_TTL), Instant.now().plus(LINK_TTL));
    }

    public void delete(long userId, long applicationId) {
        tx.executeWithoutResult(status -> lockFile(userId, applicationId).ifPresent(file -> {
            jdbc.sql("UPDATE applications SET source_image_file_id = NULL WHERE id = :id")
                    .param("id", applicationId).update();
            files.requestDelete(List.of(file));
        }));
    }

    private Optional<UUID> lockFile(long userId, long applicationId) {
        return jdbc.sql("""
                SELECT source_image_file_id FROM applications WHERE id = :id AND user_id = :userId FOR UPDATE
                """).param("id", applicationId).param("userId", userId)
                .query((row, index) -> Optional.ofNullable(row.getObject("source_image_file_id", UUID.class))).optional()
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND));
    }
}
