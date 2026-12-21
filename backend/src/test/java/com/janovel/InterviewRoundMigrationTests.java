package com.janovel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

class InterviewRoundMigrationTests {

    @Test
    @DisplayName("V7의 기존 질문은 처음 등록한 면접에 고정하고 일정이 없는 지원 건에는 회차를 만들지 않는다")
    void pinsLegacyQuestions() {
        try (var postgres = new PostgreSQLContainer("postgres:latest")) {
            postgres.start();
            var db = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
            var jdbc = new JdbcTemplate(db);
            Flyway.configure().dataSource(db).target("7").load().migrate();
            jdbc.update("INSERT INTO users (id, email, name) VALUES (1, 'owner@example.com', '지원자')");
            jdbc.update("""
                    INSERT INTO application_statuses (id, user_id, name, color, "group", position)
                    VALUES (1, 1, '관심', 'gray', 'not_started', 1)
                    """);
            jdbc.update("""
                    INSERT INTO applications (id, user_id, company, role, status_id)
                    VALUES (1, 1, '가', '개발', 1), (2, 1, '나', '개발', 1)
                    """);
            jdbc.update("INSERT INTO interview_preparations(application_id) VALUES (1),(2)");
            jdbc.update("""
                    INSERT INTO interview_questions(application_id, client_id, position, prompt, answer)
                    VALUES (1, 'q', 0, '질문', '원본'), (2, 'q', 0, '질문', '다른 답변')
                    """);
            jdbc.update("""
                    INSERT INTO schedule_items(user_id,application_id,client_id,kind,type,title)
                    VALUES (1,1,'task','event','과제','과제'), (1,1,'z','event','면접','첫 면접'),
                           (1,1,'a','event','면접','다음 면접')
                    """);
            Flyway.configure().dataSource(db).target("9").load().migrate();
            jdbc.update("DELETE FROM schedule_items WHERE client_id='z'");
            assertEquals("z", jdbc.queryForObject("SELECT round_id FROM interview_questions WHERE application_id=1", String.class));
            assertNull(jdbc.queryForObject("SELECT round_id FROM interview_questions WHERE application_id=2", String.class));
        }
    }
}
