package com.janovel.domain.application.app;

import com.janovel.domain.application.dto.ApplicationOutcome;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class OutcomeOptions {

    private final JdbcClient jdbc;

    public OutcomeOptions(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public List<ApplicationOutcome> list(long userId) {
        // 선택지가 아직 없어도 계정 행은 잠글 수 있다.
        jdbc.sql("SELECT id FROM users WHERE id = :userId FOR UPDATE")
                .param("userId", userId).query(Long.class).single();
        jdbc.sql("""
                INSERT INTO application_outcome_options (user_id, name, position)
                SELECT :userId, defaults.name, defaults.position
                FROM (VALUES ('최종 합격', 1), ('불합격', 2), ('지원 취소', 3)) AS defaults(name, position)
                WHERE NOT EXISTS (SELECT 1 FROM application_outcome_options WHERE user_id = :userId)
                """).param("userId", userId).update();
        return jdbc.sql("""
                SELECT id, name FROM application_outcome_options
                WHERE user_id = :userId AND archived_at IS NULL
                ORDER BY position, id
                """).param("userId", userId).query(ApplicationOutcome.class).list();
    }

    boolean isActive(long userId, long optionId) {
        return jdbc.sql("""
                SELECT EXISTS (
                    SELECT 1 FROM application_outcome_options
                    WHERE user_id = :userId AND id = :optionId AND archived_at IS NULL
                )
                """).param("userId", userId).param("optionId", optionId).query(Boolean.class).single();
    }
}
