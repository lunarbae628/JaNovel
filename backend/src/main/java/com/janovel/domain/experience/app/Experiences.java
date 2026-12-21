package com.janovel.domain.experience.app;

import com.janovel.domain.experience.dto.ExperienceImportWrite;
import com.janovel.domain.experience.dto.ExperienceFields;
import com.janovel.domain.experience.dto.ExperienceView;
import com.janovel.domain.experience.dto.ExperienceWrite;
import com.janovel.domain.experience.exception.ExperienceErrorCode;
import com.janovel.global.exception.CustomException;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Experiences {

    private static final String COLUMNS = """
            client_id, category, title, organization, period, situation, task, action, result, content, version, created_at, updated_at
            """;
    private static final int LIMIT = 1000;
    private final JdbcClient jdbc;

    public Experiences(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public List<ExperienceView> list(long userId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM experiences WHERE user_id = ? ORDER BY id")
                .param(userId).query(ExperienceView.class).list();
    }

    private void lockAccount(long userId) {
        jdbc.sql("SELECT id FROM users WHERE id = ? FOR UPDATE").param(userId).query(Long.class).single();
    }

    private int count(long userId) {
        return jdbc.sql("SELECT count(*) FROM experiences WHERE user_id = ?").param(userId).query(Integer.class).single();
    }

    @Transactional
    public ExperienceView save(long userId, String clientId, long expected, ExperienceWrite write) {
        lockAccount(userId);
        if (expected == 0) {
            if (exists(userId, clientId)) throw new CustomException(ExperienceErrorCode.EXPERIENCE_CONFLICT);
            if (count(userId) >= LIMIT) throw new CustomException(ExperienceErrorCode.EXPERIENCE_LIMIT_EXCEEDED);
            return insert(userId, clientId, write.fields());
        }
        return bind(jdbc.sql("""
                UPDATE experiences SET category = :category, title = :title, organization = :organization,
                    period = :period, situation = :situation, task = :task, action = :action,
                    result = :result, content = :content,
                    version = version + 1, updated_at = now()
                WHERE user_id = :userId AND client_id = :clientId AND version = :version
                RETURNING
                """ + COLUMNS), userId, clientId, write.fields())
                .param("version", expected).query(ExperienceView.class).optional()
                .orElseThrow(() -> missingOrConflict(userId, clientId));
    }

    private ExperienceView insert(long userId, String clientId, ExperienceFields fields) {
        return bind(jdbc.sql("""
                INSERT INTO experiences (user_id, client_id, category, title, organization, period,
                    situation, task, action, result, content, version)
                VALUES (:userId, :clientId, :category, :title, :organization, :period,
                    :situation, :task, :action, :result, :content, 1) ON CONFLICT (user_id, client_id) DO NOTHING RETURNING
                """ + COLUMNS), userId, clientId, fields)
                .query(ExperienceView.class).single();
    }

    private JdbcClient.StatementSpec bind(JdbcClient.StatementSpec sql, long userId, String clientId, ExperienceFields write) {
        return sql.param("userId", userId).param("clientId", clientId).param("category", write.category())
                .param("title", write.title()).param("organization", write.organization()).param("period", write.period())
                .param("situation", write.situation()).param("task", write.task()).param("action", write.action())
                .param("result", write.result()).param("content", write.content());
    }

    @Transactional
    public ExperienceImportWrite.Result importItems(long userId, ExperienceImportWrite request) {
        lockAccount(userId);
        var ids = request.items().stream().map(ExperienceImportWrite.Item::clientId).toList();
        var existing = jdbc.sql("SELECT " + COLUMNS + " FROM experiences WHERE user_id = :userId AND client_id IN (:ids)")
                .param("userId", userId).param("ids", ids).query(ExperienceView.class).list().stream()
                .collect(Collectors.toMap(ExperienceView::clientId, Function.identity()));
        int created = ids.size() - existing.size();
        if (count(userId) + created > LIMIT) throw new CustomException(ExperienceErrorCode.EXPERIENCE_LIMIT_EXCEEDED);

        var result = new ArrayList<ExperienceView>();
        for (var item : request.items()) {
            var current = existing.get(item.clientId());
            result.add(current == null ? insert(userId, item.clientId(), item.fields()) : current);
        }
        return new ExperienceImportWrite.Result(created, existing.size(), result);
    }

    @Transactional
    public void delete(long userId, String clientId, long expected) {
        lockAccount(userId);
        // 삭제 후 같은 clientId로 다시 가져와도 옛 화면의 전체 저장으로 재연결되지 않게 한다.
        jdbc.sql("""
                UPDATE experience_plans SET version=version+1 WHERE set_id IN (
                    SELECT q.set_id FROM experience_placements p JOIN essay_questions q ON q.id=p.question_id
                    JOIN experiences e ON e.id=p.experience_id WHERE e.user_id=? AND e.client_id=?)
                """).params(userId, clientId).update();
        int deleted = jdbc.sql("DELETE FROM experiences WHERE user_id = ? AND client_id = ? AND version = ?")
                .param(userId).param(clientId).param(expected).update();
        if (deleted == 0) throw missingOrConflict(userId, clientId);
    }

    private boolean exists(long userId, String clientId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM experiences WHERE user_id = ? AND client_id = ?)")
                .param(userId).param(clientId).query(Boolean.class).single();
    }

    private CustomException missingOrConflict(long userId, String clientId) {
        return new CustomException(exists(userId, clientId) ? ExperienceErrorCode.EXPERIENCE_CONFLICT : ExperienceErrorCode.EXPERIENCE_NOT_FOUND);
    }
}
