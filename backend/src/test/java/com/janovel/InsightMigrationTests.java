package com.janovel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

class InsightMigrationTests {

    private static final String HASH = "a".repeat(64);

    @Test
    @DisplayName("운영 V4에 V5만 적용하면 공유·전용 인사이트와 내 AI 인사이트를 저장할 수 있다")
    void upgradeFromV4() {
        try (var postgres = new PostgreSQLContainer("postgres:latest")) {
            postgres.start();
            var db = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
            var jdbc = new JdbcTemplate(db);
            Flyway.configure().dataSource(db).target("4").load().migrate();
            jdbc.update("INSERT INTO users (id, email, name) VALUES (1, 'owner@example.com', '지원자')");
            jdbc.update("""
                    INSERT INTO application_statuses (id, user_id, name, color, "group", position)
                    VALUES (1, 1, '관심', 'gray', 'not_started', 1)
                    """);
            jdbc.update("INSERT INTO applications (id, user_id, company, role, status_id) VALUES (1, 1, '회사', '개발', 1)");

            var upgrade = Flyway.configure().dataSource(db).target("5").load();
            assertEquals(1, upgrade.migrate().migrationsExecuted);

            String shared = "INSERT INTO posting_insights (posting_key, role_key) VALUES (?, ?)";
            jdbc.update(shared, HASH, "backend");
            jdbc.update("INSERT INTO posting_insights (application_id) VALUES (1)");
            assertEquals("idle", jdbc.queryForObject(
                    "SELECT job_state FROM posting_insights WHERE application_id = 1", String.class));

            assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("""
                    INSERT INTO posting_insights (posting_key, role_key, application_id) VALUES (?, 'x', 1)
                    """, "b".repeat(64)));
            assertThrows(DataIntegrityViolationException.class,
                    () -> jdbc.update("INSERT INTO posting_insights (job_state) VALUES ('idle')"));
            assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(shared, HASH, "backend"));
            assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("""
                    INSERT INTO posting_insights (posting_key, role_key, job_state) VALUES (?, 'y', 'done')
                    """, HASH));

            String mine = "INSERT INTO user_posting_insights (application_id, user_id, markdown) VALUES (1, 1, ?)";
            assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(mine, "   "));
            assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(mine, "가".repeat(30001)));
            jdbc.update(mine, "가".repeat(30000));

            jdbc.update("INSERT INTO insight_starts (user_id) VALUES (1)");
            assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM insight_starts WHERE started_at IS NOT NULL", Integer.class));
            jdbc.update("""
                    INSERT INTO ai_usage (feature, model, effort, status, called_at, duration_ms)
                    VALUES ('insight', 'gpt-6.2-sol', 'medium', 'completed', now(), 10)
                    """);

            jdbc.update("DELETE FROM applications WHERE id = 1");
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM posting_insights WHERE application_id IS NOT NULL", Integer.class));
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM user_posting_insights", Integer.class));
            assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM posting_insights WHERE posting_key IS NOT NULL", Integer.class));
            assertEquals(0, upgrade.migrate().migrationsExecuted);
        }
    }
}
