package com.janovel.global.storage;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 저장소 객체와 짝을 이루는 {@code stored_files} 행을 다룬다. */
@Service
public class StoredFiles {

    private static final String COLUMNS = "id, user_id, object_key, content_type, size_bytes, status";

    private final JdbcClient jdbc;

    public StoredFiles(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 올리기 전에 {@code uploading} 행을 남긴다. 업로드가 실패하거나 요청 트랜잭션이 되돌려져도
     * 행이 남아 있어야 정리 작업이 객체를 지울 수 있으므로 따로 커밋한다.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public StoredFile reserve(long userId, FilePurpose purpose, String contentType, long size) {
        var id = UUID.randomUUID();
        var key = "users/" + userId + "/" + purpose.value() + "/" + id;
        return jdbc.sql("""
                INSERT INTO stored_files (id, user_id, purpose, status, object_key, content_type, size_bytes)
                VALUES (:id, :userId, :purpose, 'uploading', :key, :contentType, :size)
                RETURNING
                """ + COLUMNS)
                .param("id", id).param("userId", userId).param("purpose", purpose.value())
                .param("key", key).param("contentType", contentType).param("size", size)
                .query((row, index) -> file(row)).single();
    }

    @Transactional
    public void markReady(UUID id) {
        jdbc.sql("UPDATE stored_files SET status = 'ready' WHERE id = :id").param("id", id).update();
    }

    /** 객체는 정리 작업이 지운다. 이미 요청된 행의 요청 시각은 그대로 둔다. */
    @Transactional
    public void requestDelete(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return;
        }
        jdbc.sql("""
                UPDATE stored_files SET delete_requested_at = now()
                WHERE id IN (:ids) AND delete_requested_at IS NULL
                """).param("ids", ids).update();
    }

    /** 삭제 요청된 행과 {@code uploadingBefore}보다 오래된 {@code uploading} 행을 오래된 순으로 준다. */
    @Transactional(readOnly = true)
    public List<StoredFile> dueForCleanup(Instant uploadingBefore, int limit) {
        return jdbc.sql("""
                SELECT %s FROM stored_files
                WHERE delete_requested_at IS NOT NULL OR (status = 'uploading' AND created_at < :before)
                   OR (purpose = 'portfolio' AND status = 'ready'
                       AND NOT EXISTS (SELECT 1 FROM application_portfolios WHERE file_id = stored_files.id))
                   OR (purpose = 'resume' AND status = 'ready'
                       AND NOT EXISTS (SELECT 1 FROM default_resumes WHERE file_id = stored_files.id)
                       AND NOT EXISTS (SELECT 1 FROM interview_resumes WHERE file_id = stored_files.id))
                ORDER BY COALESCE(delete_requested_at, created_at), id
                LIMIT :limit
                """.formatted(COLUMNS))
                .param("before", Timestamp.from(uploadingBefore)).param("limit", limit)
                .query((row, index) -> file(row)).list();
    }

    @Transactional
    public void remove(UUID id) {
        jdbc.sql("DELETE FROM stored_files WHERE id = :id").param("id", id).update();
    }

    private static StoredFile file(ResultSet row) throws SQLException {
        return new StoredFile(row.getObject("id", UUID.class), row.getLong("user_id"), row.getString("object_key"),
                row.getString("content_type"), row.getLong("size_bytes"), row.getString("status"));
    }
}
