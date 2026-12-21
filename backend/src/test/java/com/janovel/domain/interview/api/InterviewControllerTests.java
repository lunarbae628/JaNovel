package com.janovel.domain.interview.api;

import static org.hamcrest.Matchers.hasSize;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.ETAG;
import static org.springframework.http.HttpHeaders.IF_MATCH;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.StringJoiner;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class InterviewControllerTests {

    private static final String BODY = """
            {"source":"공고 요약",
             "questions":[
               {"id":"q-1","prompt":"자기소개를 해 주세요.","basis":"공통","answer":"안녕하세요."},
               {"id":"q-2","prompt":"가장 어려웠던 프로젝트는?","basis":"","answer":""}],
             "records":[
               {"id":"r-1","createdAt":"2026-12-03T01:02:03Z","duration":95,"mode":"expected","note":"긴장함",
                "questions":[{"id":"q-1","prompt":"자기소개를 해 주세요."},{"id":"q-2","prompt":"가장 어려웠던 프로젝트는?"}]}]}
            """;

    private static final String ONLY_FIRST = """
            {"source":"","questions":[{"id":"q-1","prompt":"자기소개를 해 주세요."}],"records":[]}
            """;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    private long register(String key) throws Exception {
        var result = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"company\":\"예시 회사\",\"role\":\"백엔드\"}"))
                .andExpect(status().isCreated()).andReturn();
        return ((Number) JsonPath.read(result.getResponse().getContentAsString(StandardCharsets.UTF_8), "$.id")).longValue();
    }

    private ResultActions putInterview(String key, long applicationId, String body, String ifMatch) throws Exception {
        var request = put("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, key)
                .contentType(MediaType.APPLICATION_JSON).content(body);
        request.header(IF_MATCH, ifMatch == null ? "0" : ifMatch);
        return mvc.perform(request);
    }

    @Test
    @DisplayName("버전 없이 면접을 저장하면 400이고 원본은 그대로다")
    void rejectsMissingVersion() throws Exception {
        var key=testUsers.bearer();
        var id=register(key);
        putInterview(key,id,BODY,"0").andExpect(status().isOk());
        mvc.perform(put("/api/applications/"+id+"/interview").header(AUTHORIZATION,key)
                .contentType(MediaType.APPLICATION_JSON).content(ONLY_FIRST))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        mvc.perform(get("/api/applications/"+id+"/interview").header(AUTHORIZATION,key))
                .andExpect(jsonPath("$.questions",hasSize(2))).andExpect(jsonPath("$.version").value(1));
    }

    private UUID attachRecording(long userId, long applicationId, String clientId) {
        var fileId = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO stored_files (id, user_id, purpose, status, object_key, content_type, size_bytes)
                VALUES (:id, :userId, 'interview-recording', 'ready', :key, 'audio/webm', 10)
                """).param("id", fileId).param("userId", userId).param("key", "test/" + fileId).update();
        jdbc.sql("UPDATE interview_questions SET recording_file_id = :file WHERE application_id = :app AND client_id = :cid")
                .param("file", fileId).param("app", applicationId).param("cid", clientId).update();
        return fileId;
    }

    private boolean deleteRequested(UUID fileId) {
        return jdbc.sql("SELECT delete_requested_at IS NOT NULL FROM stored_files WHERE id = :id")
                .param("id", fileId).query(Boolean.class).single();
    }

    @Test
    @DisplayName("일정 전에 만든 질문과 회차 없이 추가한 질문은 첫 면접을 지운 뒤에도 다음 회차와 섞이지 않는다")
    void pinsQuestionsWhenFirstInterviewIsAdded() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);
        putInterview(key, id, ONLY_FIRST, "0").andExpect(status().isOk());
        for (String round : List.of("first", "second")) {
            mvc.perform(put("/api/schedule-items/" + round).header(AUTHORIZATION, key).header(IF_MATCH, "0")
                    .contentType(MediaType.APPLICATION_JSON).content("""
                            {"applicationId":%d,"kind":"event","type":"면접","title":"면접"}
                            """.formatted(id))).andExpect(status().isOk());
        }
        mvc.perform(get("/api/applications/" + id + "/interview").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.questions[0].roundId").value("first"))
                .andExpect(jsonPath("$.version").value(2));
        putInterview(key, id, BODY, "2").andExpect(status().isOk());
        mvc.perform(delete("/api/schedule-items/first").header(AUTHORIZATION, key).header(IF_MATCH, "1"))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/applications/" + id + "/interview").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.questions[0].roundId").value("first"))
                .andExpect(jsonPath("$.questions[1].roundId").value("first"));
    }

    @Test
    @DisplayName("회차별 답변을 저장하고 회차를 생략한 재저장과 일정 삭제 뒤에도 원본 녹음을 보존한다")
    void keepsSeparateRounds() throws Exception {
        var user = testUsers.create();
        var key = testUsers.bearerFor(user);
        var id = register(key);
        for (String round : List.of("first", "second")) {
            jdbc.sql("INSERT INTO schedule_items(user_id, application_id, client_id, kind, type, title) VALUES (?,?,?,'event','면접',?)")
                    .params(user, id, round, round).update();
        }
        String body = """
                {"questions":[{"id":"q","roundId":"first","prompt":"자기소개","answer":"실무"},
                              {"id":"copy","roundId":"second","prompt":"자기소개","answer":"인성"}]}
                """;
        putInterview(key, id, body, "0").andExpect(status().isOk())
                .andExpect(jsonPath("$.questions[1].roundId").value("second"));
        var file = attachRecording(user, id, "q");
        jdbc.sql("DELETE FROM schedule_items WHERE application_id=? AND client_id='first'").param(id).update();
        putInterview(key, id, body.replace("\"roundId\":\"second\",", ""), "1").andExpect(status().isOk());
        mvc.perform(get("/api/applications/"+id+"/interview").header(AUTHORIZATION,key))
                .andExpect(jsonPath("$.questions[0].roundId").value("first"))
                .andExpect(jsonPath("$.questions[0].hasRecording").value(true))
                .andExpect(jsonPath("$.questions[0].answer").value("실무"))
                .andExpect(jsonPath("$.questions[1].roundId").value("second"))
                .andExpect(jsonPath("$.questions[1].answer").value("인성"))
                .andExpect(jsonPath("$.questions[1].hasRecording").value(false));
        assertFalse(deleteRequested(file));
    }

    @Test
    @DisplayName("다른 탭이 질문과 일정을 함께 지웠다면 회차 변경을 제안하기 전에 버전 충돌을 알린다")
    void staleVersionTakesPrecedenceOverMissingRound() throws Exception {
        var user = testUsers.create();
        var key = testUsers.bearerFor(user);
        var id = register(key);
        jdbc.sql("INSERT INTO schedule_items(user_id,application_id,client_id,kind,type,title) VALUES (?,?,'first','event','면접','면접')")
                .params(user, id).update();
        var body = """
                {"questions":[{"id":"q","roundId":"first","prompt":"질문"}]}
                """;
        putInterview(key, id, body, "0").andExpect(status().isOk());
        putInterview(key, id, "{}", "1").andExpect(status().isOk());
        jdbc.sql("DELETE FROM schedule_items WHERE application_id=?").param(id).update();
        putInterview(key, id, body, "1").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("INTERVIEW_CONFLICT"));
    }

    @Test
    @DisplayName("다른 지원 건이나 다른 사용자의 면접과 과제 일정에는 질문을 연결할 수 없다")
    void rejectsUnrelatedRounds() throws Exception {
        var user = testUsers.create();
        var key = testUsers.bearerFor(user);
        var id = register(key);
        var other = testUsers.create();
        jdbc.sql("""
                INSERT INTO schedule_items(user_id, application_id, client_id, kind, type, title)
                VALUES (?,?,'another','event','면접','실무'), (?,?,'other','event','면접','인성'), (?,?,'task','event','과제','과제')
                """).params(user, register(key), other, register(testUsers.bearerFor(other)), user, id).update();
        putInterview(key, id, ONLY_FIRST, "0").andExpect(status().isOk());
        for (var round : List.of("another", "other", "task")) {
            putInterview(key, id, """
                    {"questions":[{"id":"copy","roundId":"%s","prompt":"이전 면접"}]}
                    """.formatted(round), "1").andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("INVALID_INTERVIEW_ROUND"));
        }
        mvc.perform(get("/api/applications/"+id+"/interview").header(AUTHORIZATION,key))
                .andExpect(jsonPath("$.version").value(1)).andExpect(jsonPath("$.questions[0].id").value("q-1"));
    }

    @Test
    @DisplayName("처음 받으면 빈 면접 준비와 버전 0")
    void returnsEmptyAtVersionZero() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);

        mvc.perform(get("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, key))
                .andExpect(status().isOk()).andExpect(header().string(ETAG, "\"0\""))
                .andExpect(jsonPath("$.version").value(0)).andExpect(jsonPath("$.source").value(""))
                .andExpect(jsonPath("$.questions", hasSize(0))).andExpect(jsonPath("$.records", hasSize(0)));
    }

    @Test
    @DisplayName("질문·답변·연습 기록을 저장하고 다시 받으며, 예전 참고 내용(basis)은 무시하고 돌려주지 않는다")
    void savesAndLoads() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);

        putInterview(key, applicationId, BODY, "\"0\"").andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"1\""));

        mvc.perform(get("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, key))
                .andExpect(status().isOk()).andExpect(header().string(ETAG, "\"1\""))
                .andExpect(jsonPath("$.source").value("공고 요약"))
                .andExpect(jsonPath("$.questions[0].id").value("q-1"))
                .andExpect(jsonPath("$.questions[0].answer").value("안녕하세요."))
                .andExpect(jsonPath("$.questions[0].hasRecording").value(false))
                .andExpect(jsonPath("$.questions[0].basis").doesNotExist())
                .andExpect(jsonPath("$.questions[1].id").value("q-2"))
                .andExpect(jsonPath("$.records[0].id").value("r-1"))
                .andExpect(jsonPath("$.records[0].createdAt").value("2026-12-03T01:02:03Z"))
                .andExpect(jsonPath("$.records[0].duration").value(95))
                .andExpect(jsonPath("$.records[0].mode").value("expected"))
                .andExpect(jsonPath("$.records[0].questions", hasSize(2)))
                .andExpect(jsonPath("$.records[0].questions[1].id").value("q-2"));
    }

    @Test
    @DisplayName("질문마다 답변 흐름의 순서를 저장하고 생략한 흐름은 유지하며 빈 배열로만 지운다")
    void savesAnswerFlow() throws Exception {
        var key = testUsers.bearer();
        var id = register(key);
        var body = BODY.replace("\"answer\":\"안녕하세요.\"", """
                "answer":"안녕하세요.","answerFlow":["부분 실패","보상 처리"]""");
        putInterview(key, id, body, "0").andExpect(status().isOk())
                .andExpect(jsonPath("$.questions[0].answerFlow[0]").value("부분 실패"))
                .andExpect(jsonPath("$.questions[1].answerFlow", hasSize(0)));
        putInterview(key, id, body.replace("\"부분 실패\",\"보상 처리\"", "\"보상 처리\",\"재시도\""), "1")
                .andExpect(status().isOk());
        putInterview(key, id, BODY, "2").andExpect(status().isOk());
        mvc.perform(get("/api/applications/" + id + "/interview").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.questions[0].answerFlow[0]").value("보상 처리"))
                .andExpect(jsonPath("$.questions[0].answerFlow[1]").value("재시도"));
        putInterview(key, id, body.replace("[\"부분 실패\",\"보상 처리\"]", "[]"), "3")
                .andExpect(status().isOk()).andExpect(jsonPath("$.questions[0].answerFlow", hasSize(0)))
                .andExpect(jsonPath("$.questions[0].answer").value("안녕하세요."));
    }

    @Test
    @DisplayName("답변 흐름은 빈 항목과 줄바꿈을 거부하며 한 항목 40자, 질문당 10개까지 저장한다")
    void validatesAnswerFlow() throws Exception {
        var key = testUsers.bearer();
        var id = register(key);
        for (String values : new String[]{"null", "\" \"", "\"줄\\n바꿈\"", "\"\\u0000\"",
                "\"\\uD800\"", "\"줄\\u2028바꿈\"", "\"\\u00A0\"",
                "\"" + "가".repeat(41) + "\"", "\"말\",".repeat(10) + "\"끝\""}) {
            putInterview(key, id, ONLY_FIRST.replace("\"prompt\":", "\"answerFlow\":[" + values + "],\"prompt\":"), "0")
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        putInterview(key, id, ONLY_FIRST.replace("\"prompt\":", "\"answerFlow\":[\"완료 ✅🚀\"],\"prompt\":"), "0")
                .andExpect(status().isOk()).andExpect(jsonPath("$.questions[0].answerFlow[0]").value("완료 ✅🚀"));
    }

    @Test
    @DisplayName("버전이 다르면 409 INTERVIEW_CONFLICT")
    void rejectsStaleVersion() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        putInterview(key, applicationId, BODY, null).andExpect(status().isOk());

        putInterview(key, applicationId, BODY, "\"0\"").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("INTERVIEW_CONFLICT"));
        putInterview(key, applicationId, BODY, "\"1\"").andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"2\""));
        putInterview(key, applicationId, BODY, "abc").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
    }

    @Test
    @DisplayName("행이 없는데 0이 아닌 버전을 보내면 409")
    void rejectsNonZeroVersionWhenMissing() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);

        putInterview(key, applicationId, BODY, "\"3\"").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("INTERVIEW_CONFLICT"));
    }

    @Test
    @DisplayName("지원 건 정보를 고쳐도 면접 준비 저장은 충돌하지 않는다")
    void applicationUpdateDoesNotConflict() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        putInterview(key, applicationId, BODY, "\"0\"").andExpect(status().isOk());

        mvc.perform(put("/api/applications/" + applicationId).header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"company\":\"바뀐 회사\",\"role\":\"백엔드\"}"))
                .andExpect(status().isOk());

        putInterview(key, applicationId, BODY, "\"1\"").andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"2\""));
    }

    @Test
    @DisplayName("질문을 빼면 그 녹음 파일에 삭제 요청이 찍힌다")
    void removedQuestionRequestsRecordingDelete() throws Exception {
        var userId = testUsers.create();
        var key = testUsers.bearerFor(userId);
        var applicationId = register(key);
        putInterview(key, applicationId, BODY, null).andExpect(status().isOk());
        var kept = attachRecording(userId, applicationId, "q-1");
        var removed = attachRecording(userId, applicationId, "q-2");

        putInterview(key, applicationId, ONLY_FIRST, "\"1\"").andExpect(status().isOk())
                .andExpect(jsonPath("$.questions", hasSize(1)))
                .andExpect(jsonPath("$.questions[0].hasRecording").value(true));

        org.assertj.core.api.Assertions.assertThat(deleteRequested(removed)).isTrue();
        org.assertj.core.api.Assertions.assertThat(deleteRequested(kept)).isFalse();
    }

    @Test
    @DisplayName("지원 건을 지우면 녹음 파일에 삭제 요청이 찍힌다")
    void deletingApplicationRequestsRecordingDelete() throws Exception {
        var userId = testUsers.create();
        var key = testUsers.bearerFor(userId);
        var applicationId = register(key);
        putInterview(key, applicationId, BODY, null).andExpect(status().isOk());
        var file = attachRecording(userId, applicationId, "q-1");

        mvc.perform(delete("/api/applications/" + applicationId).header(AUTHORIZATION, key))
                .andExpect(status().isNoContent());

        org.assertj.core.api.Assertions.assertThat(deleteRequested(file)).isTrue();
    }

    @Test
    @DisplayName("같은 질문 id가 두 번이면 400")
    void rejectsDuplicateIds() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);

        putInterview(key, applicationId, BODY.replace("\"q-2\",\"prompt\"", "\"q-1\",\"prompt\""), null)
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }

    @Test
    @DisplayName("값 규칙을 어기면 400")
    void rejectsInvalidValues() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);

        putInterview(key, applicationId, BODY.replace("expected", "other"), null).andExpect(status().isBadRequest());
        putInterview(key, applicationId, BODY.replace("\"duration\":95", "\"duration\":-1"), null)
                .andExpect(status().isBadRequest());
        putInterview(key, applicationId, BODY.replace("\"id\":\"q-1\",\"prompt\":\"자기소개를 해 주세요.\",\"basis\"",
                "\"id\":\"q 1\",\"prompt\":\"자기소개를 해 주세요.\",\"basis\""), null).andExpect(status().isBadRequest());
        putInterview(key, applicationId, ONLY_FIRST.replace("자기소개를 해 주세요.", " "), null)
                .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("화면에서 쓸 수 있는 12,000자 답변과 연습 메모를 저장한다")
    void savesAnswerAndNoteUpToScreenLimit() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        var text = "가".repeat(12000);

        putInterview(key, applicationId, BODY.replace("안녕하세요.", text).replace("긴장함", text), "\"0\"")
                .andExpect(status().isOk());

        mvc.perform(get("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.questions[0].answer").value(text))
                .andExpect(jsonPath("$.records[0].note").value(text));
    }

    @Test
    @DisplayName("답변이나 연습 메모가 12,000자를 넘으면 400")
    void rejectsAnswerOrNoteOverScreenLimit() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        var text = "가".repeat(12001);

        putInterview(key, applicationId, BODY.replace("안녕하세요.", text), null).andExpect(status().isBadRequest());
        putInterview(key, applicationId, BODY.replace("긴장함", text), null).andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("질문 51개와 연습 기록 101개를 한 번에 저장한다")
    void savesManyQuestionsAndRecords() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        var questions = new StringJoiner(",");
        var recordQuestions = new StringJoiner(",");
        for (var i = 0; i < 51; i++) {
            questions.add("{\"id\":\"q-" + i + "\",\"prompt\":\"질문 " + i + "\"}");
            recordQuestions.add("{\"id\":\"q-" + i + "\",\"prompt\":\"질문 " + i + "\"}");
        }
        var records = new StringJoiner(",");
        for (var i = 0; i < 101; i++) {
            records.add("{\"id\":\"r-" + i + "\",\"createdAt\":\"2026-12-03T01:02:03Z\",\"duration\":1,"
                    + "\"questions\":[" + recordQuestions + "]}");
        }
        var body = "{\"source\":\"\",\"questions\":[" + questions + "],\"records\":[" + records + "]}";

        putInterview(key, applicationId, body, "\"0\"").andExpect(status().isOk());

        mvc.perform(get("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.questions", hasSize(51))).andExpect(jsonPath("$.records", hasSize(101)))
                .andExpect(jsonPath("$.records[100].questions", hasSize(51)));
    }

    @Test
    @DisplayName("연습 기록은 보낸 순서 그대로 돌려준다")
    void keepsRecordOrderAsSent() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        var body = """
                {"source":"","questions":[],"records":[
                  {"id":"r-b","createdAt":"2026-12-03T02:00:00Z","duration":1,"note":"",
                   "questions":[{"id":"q-1","prompt":"질문"}]},
                  {"id":"r-a","createdAt":"2026-12-03T01:00:00Z","duration":2,"note":"",
                   "questions":[{"id":"q-1","prompt":"질문"}]},
                  {"id":"r-c","createdAt":"2026-12-03T03:00:00Z","duration":3,"note":"",
                   "questions":[{"id":"q-1","prompt":"질문"}]}]}
                """;
        putInterview(key, applicationId, body, null).andExpect(status().isOk());

        mvc.perform(get("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.records[0].id").value("r-b"))
                .andExpect(jsonPath("$.records[1].id").value("r-a"))
                .andExpect(jsonPath("$.records[2].id").value("r-c"));
    }

    @Test
    @DisplayName("다른 사용자의 지원 건은 404")
    void hidesOthersApplication() throws Exception {
        var applicationId = register(testUsers.bearer());
        var other = testUsers.bearer();

        mvc.perform(get("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, other))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        putInterview(other, applicationId, BODY, null).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("비로그인은 401")
    void requiresLogin() throws Exception {
        mvc.perform(get("/api/applications/1/interview")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
        mvc.perform(put("/api/applications/1/interview").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isUnauthorized());
    }
}
