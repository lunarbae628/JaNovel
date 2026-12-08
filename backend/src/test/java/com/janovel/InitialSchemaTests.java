package com.janovel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

@Import(TestcontainersConfiguration.class)
@SpringBootTest
@Transactional
class InitialSchemaTests {

    private final JdbcTemplate jdbc;

    @Autowired
    InitialSchemaTests(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @BeforeEach
    void createApplication() {
        jdbc.update("INSERT INTO users (id, email, name) VALUES (1, 'owner@example.com', '지원자')");
        jdbc.update("""
                INSERT INTO application_statuses (id, user_id, name, color, "group", position)
                VALUES (31, 1, '관심', 'gray', 'not_started', 1)
                """);
        jdbc.update("INSERT INTO applications (id, user_id, company, role, status_id) VALUES (10, 1, '회사', '백엔드', 31)");
    }

    @Test
    @DisplayName("인가 서버의 JDBC 저장소 테이블을 만든다")
    void createsAuthorizationTables() {
        assertEquals(2, jdbc.queryForObject("""
                SELECT count(*) FROM information_schema.tables WHERE table_schema = current_schema()
                  AND table_name IN ('oauth2_registered_client', 'oauth2_authorization')
                """, Integer.class));
    }

    @Test
    @DisplayName("받은 경험은 분류별 칸을 검증하고 사용자를 지우면 함께 지운다")
    void checksInboxFieldsAndDeletesWithOwner() {
        jdbc.update("""
                INSERT INTO experience_inbox (user_id, category, title)
                VALUES (1, 'experience', 'a'), (1, 'project', 'b'), (1, 'education', 'c')
                """);
        for (String category : List.of("experience", "project")) {
            assertEquals("23514", rejects("UPDATE experience_inbox SET content = 'x' WHERE category = '" + category + "'"));
        }
        assertEquals("23514", rejects("UPDATE experience_inbox SET action = 'x' WHERE category = 'education'"));

        jdbc.update("DELETE FROM users WHERE id = 1");
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM experience_inbox", Integer.class));
    }

    @Test
    @DisplayName("MCP 공고 요청 키는 같은 사용자의 지원 건 사이에서만 고유하다")
    void scopesPostingRequestKeyToOwner() {
        jdbc.update("UPDATE applications SET mcp_request_key = 'k' WHERE id = 10");
        jdbc.update("INSERT INTO users (id, email, name) VALUES (2, 'other@example.com', 'b')");
        jdbc.update("""
                INSERT INTO application_statuses (id, user_id, name, color, "group", position)
                VALUES (32, 2, 'a', 'gray', 'not_started', 1)
                """);
        String insert = "INSERT INTO applications (user_id, company, role, status_id, mcp_request_key) VALUES ";
        jdbc.update(insert + "(2, 'a', 'b', 32, 'k')");
        assertEquals("23505", rejects(insert + "(1, 'a', 'b', 31, 'k')"));
    }

    @ParameterizedTest
    @CsvSource({"project,23505", "hobby,23514"})
    @DisplayName("같은 계정의 중복 경험 식별자와 지원하지 않는 분류를 거절한다")
    void rejectsInvalidExperience(String category, String state) {
        String insert = "INSERT INTO experiences (user_id, client_id, category, title) VALUES (1, ?, ?, '경험')";
        jdbc.update(insert, "c1", "project");
        var error = assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(insert, category.equals("project") ? "c1" : "c2", category));
        assertEquals(state, ((SQLException) error.getMostSpecificCause()).getSQLState());
    }

    @Test
    @DisplayName("경험과 프로젝트에 STAR를 쓰고 나머지 네 분류에 내용을 쓴다")
    void checksFieldsByExperienceCategory() {
        for (String category : List.of("experience", "project", "education", "certificate", "award", "skill")) {
            jdbc.update("INSERT INTO experiences (user_id, client_id, category, title) VALUES (1, ?, ?, '항목')",
                    category, category);
        }
        assertEquals("23514", rejects("UPDATE experiences SET action = '행동' WHERE category = 'education'"));
        assertEquals("23514", rejects("UPDATE experiences SET content = '내용' WHERE category = 'project'"));
    }

    @Test
    @DisplayName("개인 설정은 계정당 한 행만 허용한다")
    void allowsOneSettingsRow() {
        String insert = "INSERT INTO user_settings (user_id) VALUES (1)";
        jdbc.update(insert);
        assertEquals("23505", rejects(insert));
    }

    @Test
    @DisplayName("같은 계정의 메시지 식별자는 고유하고 AI 답에만 응답자가 필요하다")
    void checksMessageIdentityAndResponder() {
        String insert = "INSERT INTO chat_messages (user_id, client_id, role, kind, text, responder) VALUES ";
        jdbc.update(insert + "(1, 'c', 'user', 'chat', '질문', NULL)");
        assertEquals("23505", rejects(insert + "(1, 'c', 'assistant', 'chat', '답', 'preview')"));
        assertEquals("23514", rejects(insert + "(1, 'd', 'user', 'chat', '질문', 'janovel')"));
        assertEquals("23514", rejects(insert + "(1, 'd', 'assistant', 'chat', '답', NULL)"));
    }

    @Test
    @DisplayName("이름이 없는 사용자 행을 저장할 수 없다")
    void rejectsUserWithoutName() {
        var failure = assertThrows(DataIntegrityViolationException.class, () ->
                jdbc.update("INSERT INTO users (id, email, name) VALUES (2, 'unnamed@example.com', NULL)"));
        assertEquals("23502", ((SQLException) failure.getMostSpecificCause()).getSQLState());
    }

    @Test
    @DisplayName("공고 이미지 열이 파일 외래 키를 쓰며 파일을 지우면 연결만 비운다")
    void unlinksApplicationWhenItsImageFileIsDeleted() {
        assertEquals(0, jdbc.queryForObject("""
                SELECT count(*) FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'applications' AND column_name = 'source_image_key'
                """, Integer.class));
        var file = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO stored_files (id, user_id, purpose, status, object_key, content_type, size_bytes)
                VALUES (?, 1, 'posting_image', 'ready', 'test/image', 'image/png', 1)
                """, file);
        jdbc.update("UPDATE applications SET source_image_file_id = ? WHERE id = 10", file);

        jdbc.update("DELETE FROM stored_files WHERE id = ?", file);

        assertNull(jdbc.queryForObject("SELECT source_image_file_id FROM applications WHERE id = 10", UUID.class));
        var failure = assertThrows(DataIntegrityViolationException.class, () ->
                jdbc.update("UPDATE applications SET source_image_file_id = ? WHERE id = 10", file));
        assertEquals("23503", ((SQLException) failure.getMostSpecificCause()).getSQLState());
    }

    @Test
    @DisplayName("같은 지원 건의 전형 순서를 한 트랜잭션에서 교환한다")
    void swapsStagePositions() {
        jdbc.update("""
                INSERT INTO application_stages (id, application_id, name, position)
                VALUES (21, 10, '서류', 1), (22, 10, '면접', 2)
                """);

        jdbc.execute("SET CONSTRAINTS application_stages_application_id_position_key DEFERRED");
        jdbc.update("UPDATE application_stages SET position = 2 WHERE id = 21");
        jdbc.update("UPDATE application_stages SET position = 1 WHERE id = 22");
        jdbc.execute("SET CONSTRAINTS application_stages_application_id_position_key IMMEDIATE");

        List<Long> orderedStageIds = jdbc.queryForList(
                "SELECT id FROM application_stages WHERE application_id = 10 ORDER BY position",
                Long.class
        );
        assertEquals(List.of(22L, 21L), orderedStageIds);
    }

    @Test
    @DisplayName("지원 건에는 같은 계정의 상태만 연결할 수 있다")
    void rejectsForeignStatus() {
        jdbc.update("INSERT INTO users (id, email, name) VALUES (2, 'other@example.com', '다른 사용자')");
        jdbc.update("""
                INSERT INTO application_statuses (id, user_id, name, color, "group", position)
                VALUES (32, 2, '과제 제출', 'blue', 'in_progress', 1)
                """);

        var failure = assertThrows(DataIntegrityViolationException.class, () ->
                jdbc.update("UPDATE applications SET status_id = 32 WHERE id = 10"));
        assertEquals("23503", ((SQLException) failure.getMostSpecificCause()).getSQLState());
    }

    @Test
    @DisplayName("지원 건이 아직 쓰는 상태를 삭제할 수 없다")
    void protectsReferencedStatus() {
        var failure = assertThrows(DataIntegrityViolationException.class, () ->
                jdbc.update("DELETE FROM application_statuses WHERE id = 31"));
        assertEquals("23503", ((SQLException) failure.getMostSpecificCause()).getSQLState());
    }

    @ParameterizedTest
    @CsvSource({"black,done", "blue,closed"})
    @DisplayName("허용 목록에 없는 상태 색이나 묶음을 데이터베이스에 저장할 수 없다")
    void rejectsInvalidStatusColorOrGroup(String color, String group) {
        var failure = assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("""
                INSERT INTO application_statuses (user_id, name, color, "group", position)
                VALUES (1, '과제 제출', ?, ?, 2)
                """, color, group));
        assertEquals("23514", ((SQLException) failure.getMostSpecificCause()).getSQLState());
    }

    @Test
    @DisplayName("지원 건과 주인이 다른 문항 묶음을 저장할 수 없다")
    void rejectsQuestionSetForWrongOwner() {
        jdbc.update("INSERT INTO users (id, email, name) VALUES (2, 'other@example.com', '다른 사용자')");
        assertEquals("23503", rejects("""
                INSERT INTO question_sets (user_id, kind, application_id) VALUES (2, 'application', 10)
                """));
    }

    @Test
    @DisplayName("사용자 한 명에게 두 번째 공통 자소서 묶음을 저장할 수 없다")
    void rejectsSecondTemplateSet() {
        jdbc.update("INSERT INTO question_sets (user_id, kind) VALUES (1, 'template')");
        assertEquals("23505", rejects("INSERT INTO question_sets (user_id, kind) VALUES (1, 'template')"));
    }

    @Test
    @DisplayName("공통 자소서 묶음은 지원 건을 가리킬 수 없다")
    void rejectsTemplateSetWithApplication() {
        assertEquals("23514", rejects("""
                INSERT INTO question_sets (user_id, kind, application_id) VALUES (1, 'template', 10)
                """));
    }

    @Test
    @DisplayName("지원 건을 지우면 문항 묶음과 문항·버전·스냅샷도 함께 지워진다")
    void deletesQuestionSetAndWritingWithApplication() {
        createTwoQuestionsWithHistory();
        jdbc.update("UPDATE question_sets SET last_question_id = 41 WHERE id = 30");

        jdbc.update("DELETE FROM applications WHERE id = 10");

        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM question_sets WHERE id = 30", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM essay_questions WHERE id IN (41, 42)", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM writing_versions WHERE id IN (51, 52)", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM snapshots WHERE id IN (61, 62)", Integer.class));
    }

    @Test
    @DisplayName("문항의 글자 수 제한은 비워 둘 수 있고 값이 있으면 1~100000이어야 한다")
    void allowsUnknownCharLimitAndRejectsOutOfRange() {
        jdbc.update("INSERT INTO question_sets (id, user_id, kind, application_id) VALUES (30, 1, 'application', 10)");
        jdbc.update("""
                INSERT INTO essay_questions (id, set_id, prompt, char_limit, position)
                VALUES (43, 30, '제한 미확인', NULL, 1), (44, 30, '제한 있음', 500, 2)
                """);

        assertNull(jdbc.queryForObject("SELECT char_limit FROM essay_questions WHERE id = 43", Integer.class));
        var zero = assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("""
                INSERT INTO essay_questions (id, set_id, prompt, char_limit, position)
                VALUES (45, 30, '0자 제한', 0, 3)
                """));
        assertEquals("23514", ((SQLException) zero.getMostSpecificCause()).getSQLState());
    }

    @Test
    @DisplayName("다른 문항의 스냅샷을 부모로 연결할 수 없다")
    void rejectsSnapshotParentFromAnotherQuestion() {
        jdbc.update("INSERT INTO question_sets (id, user_id, kind, application_id) VALUES (30, 1, 'application', 10)");
        jdbc.update("""
                INSERT INTO essay_questions (id, set_id, prompt, char_limit, position)
                VALUES (41, 30, '지원 동기', 500, 1), (42, 30, '프로젝트 경험', 500, 2)
                """);
        jdbc.update("INSERT INTO writing_versions (id, question_id, name, position) VALUES (51, 41, '초안', 1), (52, 42, '초안', 1)");
        jdbc.update("""
                INSERT INTO snapshots (id, question_id, version_id, number, body)
                VALUES (61, 41, 51, 1, '동기 답변'), (62, 42, 52, 1, '경험 답변'), (63, 41, 51, 2, '동기 답변 초안')
                """);

        String insertParent = """
                INSERT INTO snapshot_parents (question_id, child_snapshot_id, parent_snapshot_id)
                VALUES (41, 61, ?)
                """;
        assertEquals(1, jdbc.update(insertParent, 63L));
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(insertParent, 62L));
    }

    /** 거절되는 문장을 세이브포인트 안에서 실행해, 실패 뒤에도 같은 트랜잭션에서 다음 문장을 실행한다. */
    private String rejects(String sql) {
        jdbc.execute("SAVEPOINT rejected");
        try {
            var error = assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(sql));
            return ((SQLException) error.getMostSpecificCause()).getSQLState();
        } finally {
            jdbc.execute("ROLLBACK TO SAVEPOINT rejected");
        }
    }

    private void createTwoQuestionsWithHistory() {
        jdbc.update("INSERT INTO question_sets (id, user_id, kind, application_id) VALUES (30, 1, 'application', 10)");
        jdbc.update("""
                INSERT INTO essay_questions (id, set_id, prompt, char_limit, position)
                VALUES (41, 30, '지원 동기', 500, 1), (42, 30, '프로젝트 경험', 500, 2)
                """);
        jdbc.update("INSERT INTO writing_versions (id, question_id, name, position) VALUES (51, 41, '기본', 1), (52, 42, '기본', 1)");
        jdbc.update("""
                INSERT INTO snapshots (id, question_id, version_id, number, body)
                VALUES (61, 41, 51, 1, '동기 답변'), (62, 42, 52, 1, '경험 답변')
                """);
    }

    @Test
    @DisplayName("버전의 시작·기준 스냅샷, 현재 버전, 제출본 출처는 같은 문항의 기록만 가리킨다")
    void keepsWritingReferencesInsideQuestion() {
        createTwoQuestionsWithHistory();

        assertEquals(1, jdbc.update("UPDATE writing_versions SET from_snapshot_id = 61, base_snapshot_id = 61 WHERE id = 51"));
        rejects("UPDATE writing_versions SET from_snapshot_id = 62 WHERE id = 51");
        rejects("UPDATE writing_versions SET base_snapshot_id = 62 WHERE id = 51");
        assertEquals(1, jdbc.update("UPDATE essay_questions SET active_version_id = 51 WHERE id = 41"));
        rejects("UPDATE essay_questions SET active_version_id = 52 WHERE id = 41");
        rejects("""
                INSERT INTO submission_answers (question_id, body, source_version_id, source_snapshot_id)
                VALUES (41, '제출본', 52, 62)
                """);
    }

    @Test
    @DisplayName("스냅샷을 지우면 그 스냅샷을 가리키던 참조만 비우고 버전을 지우면 현재 버전 지정만 비운다")
    void clearsWritingReferencesOnDeletion() {
        createTwoQuestionsWithHistory();
        jdbc.update("INSERT INTO writing_versions (id, question_id, name, position, from_snapshot_id, base_snapshot_id) VALUES (53, 41, '짧은 안', 2, 61, 61)");
        jdbc.update("UPDATE writing_versions SET base_snapshot_id = 61 WHERE id = 51");
        jdbc.update("UPDATE essay_questions SET active_version_id = 53 WHERE id = 41");
        jdbc.update("""
                INSERT INTO submission_answers (question_id, body, source_version_id, source_snapshot_id, label)
                VALUES (41, '동기 답변', 51, 61, 'v1 · 기본')
                """);

        jdbc.update("DELETE FROM snapshots WHERE id = 61");

        assertEquals(2, jdbc.queryForObject("""
                SELECT count(*) FROM writing_versions WHERE question_id = 41 AND from_snapshot_id IS NULL AND base_snapshot_id IS NULL
                """, Integer.class));
        assertEquals(51L, jdbc.queryForObject("SELECT source_version_id FROM submission_answers WHERE question_id = 41", Long.class));
        assertNull(jdbc.queryForObject("SELECT source_snapshot_id FROM submission_answers WHERE question_id = 41", Long.class));
        assertEquals("동기 답변", jdbc.queryForObject("SELECT body FROM submission_answers WHERE question_id = 41", String.class));

        jdbc.update("DELETE FROM writing_versions WHERE id = 53");
        assertNull(jdbc.queryForObject("SELECT active_version_id FROM essay_questions WHERE id = 41", Long.class));
        jdbc.update("DELETE FROM writing_versions WHERE id = 51");
        assertNull(jdbc.queryForObject("SELECT source_version_id FROM submission_answers WHERE question_id = 41", Long.class));
    }

    @Test
    @DisplayName("같은 문항 안에서 스냅샷 번호와 버전 순번은 겹칠 수 없지만 다른 문항과는 같아도 된다")
    void keepsNumbersUniqueInsideQuestion() {
        createTwoQuestionsWithHistory();

        rejects("INSERT INTO snapshots (question_id, version_id, number, body) VALUES (41, 51, 1, '겹침')");
        rejects("INSERT INTO writing_versions (question_id, name, position) VALUES (41, '겹침', 1)");
        assertEquals(0L, jdbc.queryForObject("SELECT draft_revision FROM writing_versions WHERE id = 51", Long.class));
    }

    @Test
    @DisplayName("문항 묶음의 마지막 문항은 그 묶음의 문항만 가리키고 문항을 지우면 비워진다")
    void keepsLastQuestionInsideSet() {
        jdbc.update("INSERT INTO applications (id, user_id, company, role, status_id) VALUES (11, 1, '다른 회사', '백엔드', 31)");
        jdbc.update("""
                INSERT INTO question_sets (id, user_id, kind, application_id)
                VALUES (30, 1, 'application', 10), (31, 1, 'application', 11)
                """);
        jdbc.update("""
                INSERT INTO essay_questions (id, set_id, prompt, position)
                VALUES (41, 30, '지원 동기', 1), (42, 31, '협업 경험', 1)
                """);

        assertEquals(1, jdbc.update("UPDATE question_sets SET last_question_id = 41 WHERE id = 30"));
        rejects("UPDATE question_sets SET last_question_id = 42 WHERE id = 30");
        jdbc.update("DELETE FROM essay_questions WHERE id = 41");
        assertNull(jdbc.queryForObject("SELECT last_question_id FROM question_sets WHERE id = 30", Long.class));
    }

    @Test
    @DisplayName("일정·면접 준비·파일 테이블이 만들어진다")
    void createsScheduleInterviewAndFileTables() {
        List<String> tables = jdbc.queryForList("""
                SELECT table_name FROM information_schema.tables
                WHERE table_schema = current_schema()
                  AND table_name IN ('schedule_items', 'stored_files', 'interview_preparations',
                                     'interview_questions', 'interview_practice_records')
                """, String.class);
        assertEquals(5, tables.size());
        List<String> columns = jdbc.queryForList("""
                SELECT column_name FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'applications'
                  AND column_name IN ('deadline_title', 'deadline_note', 'deadline_color')
                """, String.class);
        assertEquals(3, columns.size());
        assertEquals(List.of("client_id", "prompt", "answer"), jdbc.queryForList("""
                SELECT column_name FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'interview_questions'
                  AND column_name IN ('client_id', 'prompt', 'basis', 'answer')
                ORDER BY ordinal_position
                """, String.class));

        rejects("""
                INSERT INTO schedule_items (user_id, client_id, kind, title)
                VALUES (1, 'c1', 'event', '날짜 없는 개인 일정')
                """);
    }
}
