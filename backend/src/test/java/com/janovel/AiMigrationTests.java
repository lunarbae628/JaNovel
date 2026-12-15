package com.janovel;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

class AiMigrationTests {

    @Test
    @DisplayName("운영 V1에 V2만 적용해도 기존 대화와 면접 답변을 보존하고 요금제와 추출 비용을 사용할 수 있다")
    void upgradeFromV1() {
        try (var postgres = new PostgreSQLContainer("postgres:latest")) {
            postgres.start();
            var db = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
            var jdbc = new JdbcTemplate(db);
            Flyway.configure().dataSource(db).target("1").load().migrate();
            jdbc.update("INSERT INTO users (id, email, name) VALUES (1, 'owner@example.com', '지원자')");
            jdbc.update("""
                    INSERT INTO chat_messages (user_id, client_id, role, kind, text, responder)
                    VALUES (1, 'msg', 'assistant', 'experience', '이전 대화', 'janovel')
                    """);
            jdbc.update("""
                    INSERT INTO application_statuses (id, user_id, name, color, "group", position)
                    VALUES (1, 1, '관심', 'gray', 'not_started', 1)
                    """);
            jdbc.update("INSERT INTO applications (id, user_id, company, role, status_id) VALUES (1, 1, '회사', '개발', 1)");
            jdbc.update("INSERT INTO interview_preparations (application_id) VALUES (1)");
            String insert = "INSERT INTO interview_questions (application_id, client_id, position, prompt, answer) VALUES (1, ?, ?, '질문', ?)";
            jdbc.update(insert, "q1", 0, "이전 답변");

            var upgrade = Flyway.configure().dataSource(db).target("2").load();
            assertEquals(1, upgrade.migrate().migrationsExecuted);
            jdbc.update(insert, "q2", 1, "구버전에서 추가한 답변");
            assertEquals(List.of("이전 답변", "구버전에서 추가한 답변"), jdbc.queryForList("""
                    SELECT answer FROM interview_questions WHERE answer_flow = '[]'::jsonb ORDER BY position
                    """, String.class));
            assertEquals("이전 대화", jdbc.queryForObject("""
                    SELECT text FROM chat_messages WHERE model IS NULL AND writing_action IS NULL AND feedback IS NULL
                    """, String.class));
            assertEquals(10, jdbc.queryForObject("SELECT daily_chat_limit FROM ai_plans WHERE name = 'free'", Integer.class));
            jdbc.update("""
                    INSERT INTO ai_usage (feature, model, effort, status, called_at, duration_ms)
                    VALUES ('answerflow', 'gpt-6-luna', 'low', 'completed', now(), 10)
                    """);
            assertEquals(0, upgrade.migrate().migrationsExecuted);
        }
    }
}
