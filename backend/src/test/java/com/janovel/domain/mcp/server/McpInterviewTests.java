package com.janovel.domain.mcp.server;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.app.ApplicationService;
import com.janovel.domain.application.dto.ApplicationDetail;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.interview.app.InterviewPreparations;
import com.janovel.domain.interview.dto.InterviewPreparationWrite;
import com.janovel.domain.interview.dto.InterviewPreparationWrite.Question;
import com.janovel.domain.writing.app.WritingHistory;
import com.janovel.domain.writing.dto.SubmissionChange;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpInterviewTests extends McpEssaySupport {
    @Autowired InterviewPreparations interviews;
    @Autowired JdbcClient jdbc;

    @Test
    @DisplayName("같은 앱에서 새 작업을 허용한 뒤에도 이전 연결은 갱신해도 제출본을 읽지 못한다")
    void previousApprovalKeepsItsScopes() throws Exception {
        long user = users.create();
        var args = Map.of("applicationId", application(user).id());
        String client = register();
        var old = connectClient(client, user, "postings.add", "schedule.add", SCOPE);
        var current = connectClient(client, user, "submissions.read");
        read(current.access(), "list_submissions", args);
        denied(old.access(), "list_submissions", args);
        var renewed = body(refresh(client, old.refresh())).get("access_token").asString();
        assertEquals(1, read(renewed, "list_applications", Map.of()).size());
        denied(renewed, "list_submissions", args);
    }

    @Test
    @DisplayName("앞 문항 삭제 후 제출본이 없는 문항도 순번에 포함해 웹과 같은 문항 번호를 보여 준다")
    void renumbersAfterDeletion() throws Exception {
        long user = users.create();
        var questions = List.of("삭제", "미지정", "제출").stream()
                .map(prompt -> new ApplicationRegistration.Question(prompt, 500, "작성 중인 글")).toList();
        var app = applications.register(user, new ApplicationRegistration("소담", "개발", null, null, null, null,
                null, questions));
        jdbc.sql("DELETE FROM essay_questions WHERE id=?").param(app.questions().getFirst().id()).update();
        long id = app.questions().getLast().id();
        writing.changeSubmission(user, id, new SubmissionChange(null, writing.find(user, id).activeVersionId(), null, null), "none");
        var result = read(connect(user, "submissions.read").access(), "list_submissions", Map.of("applicationId", app.id()));
        assertEquals(1, result.get("submissions").size());
        assertEquals(id, result.at("/submissions/0/questionId").asLong());
        assertEquals(2, result.at("/submissions/0/position").asInt());
    }

    @Test
    @DisplayName("지정된 제출본 전문만 읽고 없으면 설정 링크를 안내하며 기존 권한과 타 계정에는 공개하지 않는다")
    void submissions() throws Exception {
        long user = users.create();
        var app = application(user);
        var args = Map.of("applicationId", app.id());
        String token = connect(user, "submissions.read").access();
        assertEquals(app.id(), read(token, "list_applications", Map.of()).get(0).get("id").asLong());
        var empty = read(token, "list_submissions", args);
        assertTrue(empty.get("submissions").isEmpty());
        assertTrue(empty.get("url").asString().endsWith("/application/" + app.id() + "?submissions=open"));
        long question = app.questions().getFirst().id();
        long version = writing.find(user, question).activeVersionId();
        writing.changeSubmission(user, question, new SubmissionChange(null, version, null, "제출한 글 전체"), "none");
        var result = read(token, "list_submissions", args);
        assertEquals("제출한 글 전체", result.at("/submissions/0/body").asString());
        assertFalse(result.toString().contains("미제출 본문"));
        denied(connect(user, "schedule.add", "postings.add", SCOPE).access(), "list_submissions", args);
        denied(connect(user, "interview.questions").access(), "list_submissions", args);
        denied(connect(users.create(), "submissions.read").access(), "list_submissions", args);
    }

    @Test
    @DisplayName("질문은 기존 답변과 답변 흐름, 녹음, 출처와 연습 기록을 보존하고 추가하며 재전송해도 수정한 질문을 유지한다")
    void preservesWebWork() throws Exception {
        long user = users.create();
        long app = application(user).id();
        var prior = new Question("web", "질문", "나의 답변", List.of("원인", "해결"));
        var record = new InterviewPreparationWrite.Record("first", java.time.Instant.EPOCH, 30,
                "expected", "메모", List.of(new InterviewPreparationWrite.RecordQuestion("web", "질문")));
        interviews.save(user, app, 0L, new InterviewPreparationWrite("근거", List.of(prior), List.of(record)));
        var file = UUID.randomUUID();
        jdbc.sql("INSERT INTO stored_files(id,user_id,purpose,status,object_key,content_type,size_bytes) VALUES (?,?,'audio','ready',?,'audio/webm',2)")
                .params(file, user, file.toString()).update();
        jdbc.sql("UPDATE interview_questions SET recording_file_id=? WHERE application_id=?").params(file, app).update();
        var token = connect(user, "interview.questions").access();
        var args = Map.of("applicationId", app, "questions", List.of(" 질문 ", "추가", " 추가 ", "셋째"));
        var result = read(token, "add_interview_questions", args);
        assertEquals(2, result.get("added").asInt());
        assertEquals(2, result.get("skipped").asInt());
        var current = interviews.get(user, app);
        assertEquals(2, current.version());
        assertTrue(current.questions().getFirst().hasRecording());
        assertEquals("나의 답변", current.questions().getFirst().answer());
        assertEquals(prior.answerFlow(), current.questions().getFirst().answerFlow());
        assertEquals("근거", current.source());
        assertEquals(List.of(record), current.records());
        assertEquals("셋째", current.questions().getLast().prompt());
        assertThrows(com.janovel.global.exception.CustomException.class, () ->
                interviews.save(user, app, 1L, new InterviewPreparationWrite("", List.of(), List.of())));
        jdbc.sql("UPDATE interview_questions SET prompt='직접 고침' WHERE application_id=? AND position=1").param(app).update();
        assertEquals(0, read(token, "add_interview_questions", args).get("added").asInt());
        var list = read(token, "list_interview_questions", Map.of("applicationId", app));
        assertEquals("직접 고침", list.at("/questions/1/prompt").asString());
        assertEquals(2, list.get("version").asLong());
        assertFalse(list.toString().contains("메모"));
    }

    @Test
    @DisplayName("MCP 질문은 가까운 면접 또는 직접 고른 회차에 넣고 그 회차로 연결하며 타 지원 건은 차단한다")
    void addsToSelectedRound() throws Exception {
        long user = users.create();
        long app = application(user).id();
        var token = connect(user, "interview.questions").access();
        jdbc.sql("""
                INSERT INTO schedule_items (user_id,application_id,client_id,kind,type,title,start_date,end_date)
                VALUES (?,?,'first','event','면접','1차',CURRENT_DATE-5,CURRENT_DATE-5),
                       (?,?,'second','event','면접','2차',CURRENT_DATE+3,CURRENT_DATE+3),
                       (?,?,'third','event','면접','3차',NULL,NULL),
                       (?,?,'other','event','면접','다른 지원 건',NULL,NULL)
                """).params(user, app, user, app, user, app, user, application(user).id()).update();
        var added = read(token, "add_interview_questions", Map.of("applicationId", app, "questions", List.of("질문")));
        assertTrue(added.get("url").asString().endsWith("/interviews/" + app + "?round=second"));
        var explicit = read(token, "add_interview_questions",
                Map.of("applicationId", app, "questions", List.of("첫 질문"), "roundId", "first"));
        assertTrue(explicit.get("url").asString().endsWith("?round=first"));
        denied(token, "add_interview_questions", Map.of("applicationId", app, "questions", List.of("금지"), "roundId", "other"));
        jdbc.sql("DELETE FROM schedule_items WHERE application_id=? AND client_id='second'").param(app).update();
        var undated = read(token, "add_interview_questions", Map.of("applicationId", app, "questions", List.of("후속")));
        assertTrue(undated.get("url").asString().endsWith("?round=third"));
        assertEquals(List.of("second", "first", "third"), interviews.get(user, app).questions().stream()
                .map(q -> q.roundId()).toList());
    }

    @Test
    @DisplayName("질문 하나라도 잘못되거나 전체 200개를 넘으면 추가하지 않고 다른 사용자와 미승인 연결을 차단한다")
    void limitsAndOwnership() throws Exception {
        long user = users.create();
        long app = application(user).id();
        var args = Map.of("applicationId", app, "questions", List.of("질문"));
        var token = connect(user, "interview.questions").access();
        var other = connect(users.create(), "interview.questions").access();
        denied(other, "add_interview_questions", args);
        denied(other, "list_interview_questions", Map.of("applicationId", app));
        denied(connect(user, "submissions.read").access(), "add_interview_questions", args);
        for (String bad : List.of(" ", "가".repeat(1001))) {
            denied(token, "add_interview_questions", Map.of("applicationId", app, "questions", List.of("유효", bad)));
        }
        assertEquals(0, interviews.get(user, app).version());
        var questions = IntStream.range(0, 200).mapToObj(i -> "면접" + i).toList();
        read(token, "add_interview_questions", Map.of("applicationId", app, "questions", questions));
        denied(token, "add_interview_questions", args);
        assertEquals(200, interviews.get(user, app).questions().size());
        assertEquals(1, interviews.get(user, app).version());
    }

    @Test
    @DisplayName("질문과 답변을 함께 고치되 읽은 뒤 웹에서 편집했거나 다른 계정이면 수정하지 않는다")
    void updateAnswer() throws Exception {
        long user = users.create();
        long app = application(user).id();
        String token = connect(user, "interview.questions").access();
        read(token, "add_interview_questions", Map.of("applicationId", app, "questions", List.of("가", "나")));
        var list = read(token, "list_interview_questions", Map.of("applicationId", app));
        var id = list.at("/questions/0/id").asString();
        var args = Map.of("applicationId", app, "version", 1, "questionId", id, "prompt", "가?", "answer", "답변");
        denied(connect(users.create(), "interview.questions").access(), "update_interview_question", args);
        denied(connect(user, "schedule.add").access(), "update_interview_question", args);
        assertEquals(2, read(token, "update_interview_question", args).get("version").asLong());
        var edit = new InterviewPreparationWrite("", List.of(new Question(id, "가?", "웹에서 수정", List.of("선택 이유"))), List.of());
        interviews.save(user, app, 2L, edit);
        denied(token, "update_interview_question", args);
        assertEquals("웹에서 수정", interviews.get(user, app).questions().getFirst().answer());
        var result = read(token, "update_interview_question",
                Map.of("applicationId", app, "version", 3, "questionId", id, "prompt", "질문만 수정"));
        assertEquals(4, result.get("version").asLong());
        assertEquals(List.of("선택 이유"), interviews.get(user, app).questions().getFirst().answerFlow());
        assertEquals("웹에서 수정", read(token, "list_interview_questions", Map.of("applicationId", app))
                .at("/questions/0/answer").asString());
    }

    @Test
    @DisplayName("두 연결이 첫 면접 질문을 동시에 보내도 한 묶음만 저장한다")
    void concurrentAdds() throws Exception {
        long user = users.create();
        long app = application(user).id();
        String first = connect(user, "interview.questions").access();
        String second = connect(user, "interview.questions").access();
        var args = Map.of("applicationId", app, "questions", List.of("가", "나"));
        try (var pool = Executors.newFixedThreadPool(2)) {
            var gate = new CyclicBarrier(2);
            var a = pool.submit(() -> { gate.await(); return read(first, "add_interview_questions", args); });
            var b = pool.submit(() -> { gate.await(); return read(second, "add_interview_questions", args); });
            assertEquals(2, a.get().get("added").asInt() + b.get().get("added").asInt());
        }
        assertEquals(2, interviews.get(user, app).questions().size());
    }
}

abstract class McpEssaySupport extends McpRpcSupport {
    @Autowired ApplicationService applications;
    @Autowired WritingHistory writing;

    ApplicationDetail application(long user) {
        return applications.register(user, new ApplicationRegistration("소담", "개발", null, null, null, null,
                null, List.of(new ApplicationRegistration.Question("지원 동기", 500, "미제출 본문"))));
    }

    JsonNode read(String token, String name, Map<String, ?> args) throws Exception {
        var result = call(token, name, args);
        assertFalse(result.path("isError").asBoolean(false), result::toString);
        return json.readTree(result.at("/content/0/text").asString());
    }

    void denied(String token, String name, Map<String, ?> args) throws Exception {
        var result = call(token, name, args);
        assertTrue(result.path("isError").asBoolean(false), result::toString);
    }
}
