package com.janovel.domain.context.app;

import com.janovel.domain.context.dto.ContextItemView;
import com.janovel.domain.context.dto.ContextItemWrite;
import com.janovel.domain.context.exception.ContextErrorCode;
import com.janovel.global.exception.CustomException;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ContextItems {

    private static final String COLUMNS = """
            client_id, category, title, organization, period, role, content, result, source, version, created_at, updated_at
            """;
    private final JdbcClient jdbc;

    public ContextItems(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public List<ContextItemView> list(long userId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM context_items WHERE user_id = ? ORDER BY id")
                .param(userId).query(ContextItemView.class).list();
    }

    private void lockAccount(long userId) {
        jdbc.sql("SELECT id FROM users WHERE id = ? FOR UPDATE").param(userId).query(Long.class).single();
    }

    private int count(long userId) {
        return jdbc.sql("SELECT count(*) FROM context_items WHERE user_id = ?").param(userId).query(Integer.class).single();
    }

    @Transactional
    public ContextItemView save(long userId, String clientId, long expected, ContextItemWrite write) {
        lockAccount(userId);
        if (expected == 0) {
            if (exists(userId, clientId)) throw new CustomException(ContextErrorCode.CONTEXT_CONFLICT);
            if (count(userId) >= 500) throw new CustomException(ContextErrorCode.CONTEXT_LIMIT_EXCEEDED);
            return insert(userId, clientId, write);
        }
        return bind(jdbc.sql("""
                UPDATE context_items SET category = :category, title = :title, organization = :organization,
                    period = :period, role = :role, content = :content, result = :result,
                    version = version + 1, updated_at = now()
                WHERE user_id = :userId AND client_id = :clientId AND version = :version
                RETURNING
                """ + COLUMNS), userId, clientId, write)
                .param("version", expected).query(ContextItemView.class).optional()
                .orElseThrow(() -> missingOrConflict(userId, clientId));
    }

    private ContextItemView insert(long userId, String clientId, ContextItemWrite write) {
        return bind(jdbc.sql("""
                INSERT INTO context_items (user_id, client_id, category, title, organization, period, role,
                    content, result, source, version)
                VALUES (:userId, :clientId, :category, :title, :organization, :period, :role, :content,
                    :result, :source, 1) RETURNING
                """ + COLUMNS), userId, clientId, write)
                .query(ContextItemView.class).single();
    }

    private JdbcClient.StatementSpec bind(JdbcClient.StatementSpec sql, long userId, String clientId, ContextItemWrite write) {
        return sql.param("userId", userId).param("clientId", clientId).param("category", write.category())
                .param("title", write.title()).param("organization", write.organization()).param("period", write.period())
                .param("role", write.role()).param("content", write.content()).param("result", write.result())
                .param("source", write.source());
    }

    @Transactional
    public void delete(long userId, String clientId, long expected) {
        lockAccount(userId);
        int deleted = jdbc.sql("DELETE FROM context_items WHERE user_id = ? AND client_id = ? AND version = ?")
                .param(userId).param(clientId).param(expected).update();
        if (deleted == 0) throw missingOrConflict(userId, clientId);
    }

    private boolean exists(long userId, String clientId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM context_items WHERE user_id = ? AND client_id = ?)")
                .param(userId).param(clientId).query(Boolean.class).single();
    }

    private CustomException missingOrConflict(long userId, String clientId) {
        return new CustomException(exists(userId, clientId) ? ContextErrorCode.CONTEXT_CONFLICT : ContextErrorCode.CONTEXT_NOT_FOUND);
    }
}
