package com.janovel.domain.interview.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.janovel.TestUsers;
import com.janovel.domain.insight.app.PostingInsights;
import com.janovel.domain.insight.dto.PostingInsight;
import com.janovel.domain.insight.dto.InsightView;
import com.janovel.domain.insight.dto.ApplicationStrategy;
import com.janovel.TestcontainersConfiguration;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(properties = {"OPENAI_API_KEY=test", "OPENAI_INTERVIEW_MODEL="})
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestUsers.class})
class QuestionSuggestionTests {
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean PostingInsights insights;
    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    private static HttpServer server;
    private static volatile String input;
    private static volatile byte[] response;
    private static volatile java.util.concurrent.CountDownLatch block;
    private String token;
    private String path;
    private long user;
    private long app;

    @DynamicPropertySource
    static void endpoint(DynamicPropertyRegistry properties) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            try (exchange) {
                input = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                var gate = block;
                if (gate != null) try {gate.await(8, java.util.concurrent.TimeUnit.SECONDS);}
                catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                exchange.sendResponseHeaders(200, response.length);
                exchange.getResponseBody().write(response);
            }
        });
        server.start();
        properties.add("janovel.writing.model-endpoint", () -> "http://127.0.0.1:" + server.getAddress().getPort());
    }

    @AfterAll
    static void stop() {
        server.stop(0);
    }

    @BeforeEach
    void prepare() throws Exception {
        input = null;
        user = users.create();
        token = users.bearerFor(user);
        var result = mvc.perform(post("/api/applications").header(AUTHORIZATION, token)
                        .contentType("application/json").content("""
                            {"company":"소담식품","role":"마케팅"}"""))
                .andExpect(status().isCreated()).andReturn().getResponse();
        app = json.readTree(result.getContentAsByteArray()).path("id").asLong();
        path = "/api/applications/" + app + "/interview";
        jdbc.sql("INSERT INTO schedule_items(user_id,application_id,client_id,kind,type,title) VALUES (?,?,'first','event','면접','1차 실무')")
                .params(user, app).update();
        respond("""
                {"questions":[{"prompt":"마케팅 성과를 어떻게 측정하나요?","intent":"지표 선정 기준","source":"posting","quote":"마케팅"},
                {"prompt":"마케팅 성과를 어떻게 측정하나요 ?","intent":"중복","source":"posting","quote":"마케팅"},
                {"prompt":"없는 내용인가요?","intent":"확인","source":"resume","quote":"없는 인용"}]}""");
    }

    private void respond(String text) {
        response = json.writeValueAsBytes(Map.of("status", "completed", "usage", Map.of("input_tokens", 200, "output_tokens", 40),
                "output", List.of(Map.of("content", List.of(Map.of("type", "output_text", "text", text))))));
    }

    private ResultActions suggest(String key, String body) throws Exception {
        return mvc.perform(post(path + "/suggestions").header(AUTHORIZATION, key).contentType("application/json").content(body));
    }

    private ResultActions resume(String key, int version, String body) throws Exception {
        return mvc.perform(put(path + "/resume").header(AUTHORIZATION, key).header("If-Match", version)
                .contentType("application/json").content(json.writeValueAsBytes(Map.of("body", body))));
    }

    @Test
    @DisplayName("포트폴리오는 링크 등록을 거부하고 소유자만 최신 버전의 PDF를 등록·교체·삭제할 수 있다")
    void portfolio() throws Exception {
        String route = "/api/applications/" + app + "/portfolio";
        String other = users.bearer();
        mvc.perform(get(route)).andExpect(status().isUnauthorized());
        mvc.perform(get(route).header(AUTHORIZATION, other)).andExpect(status().isNotFound());
        mvc.perform(get(route).header(AUTHORIZATION, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0));
        mvc.perform(put(route).header(AUTHORIZATION, token).header("If-Match", 0)
                .contentType("application/json").content("{\"url\":\"https://example.org/portfolio\"}"))
                .andExpect(status().isUnsupportedMediaType());
        var pdf = new org.springframework.mock.web.MockMultipartFile("file", "작업물.pdf", "application/pdf",
                "%PDF-1.7".getBytes(StandardCharsets.US_ASCII));
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, route).file(pdf)
                .header(AUTHORIZATION, other).header("If-Match", 0)).andExpect(status().isNotFound());
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, route).file("file", new byte[]{1})
                .header(AUTHORIZATION, token).header("If-Match", 0)).andExpect(status().isBadRequest());
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, route).file(pdf)
                .header(AUTHORIZATION, token).header("If-Match", 0)).andExpect(status().isOk())
                .andExpect(header().string("ETag", "\"1\"")).andExpect(jsonPath("$.fileName").value("작업물.pdf"));
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, route).file(pdf)
                .header(AUTHORIZATION, token).header("If-Match", 1)).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2));
        mvc.perform(delete(route).header(AUTHORIZATION, other).header("If-Match", 2)).andExpect(status().isNotFound());
        mvc.perform(delete(route).header(AUTHORIZATION, token)).andExpect(status().isBadRequest());
        mvc.perform(delete(route).header(AUTHORIZATION, token).header("If-Match", 1)).andExpect(status().isConflict());
        mvc.perform(get(route).header(AUTHORIZATION, token)).andExpect(jsonPath("$.fileUrl").isNotEmpty());
        mvc.perform(get(path + "/resume").header(AUTHORIZATION, token)).andExpect(jsonPath("$.version").value(0));
        mvc.perform(delete(route).header(AUTHORIZATION, token).header("If-Match", 2))
                .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(3))
                .andExpect(jsonPath("$.fileName").doesNotExist()).andExpect(jsonPath("$.fileUrl").doesNotExist());
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, route).file(pdf)
                .header(AUTHORIZATION, token).header("If-Match", 2)).andExpect(status().isConflict());
    }

    @Test
    @DisplayName("선택한 포트폴리오의 본문만 연락처 없이 인용하고 교체·삭제한 자료로 질문을 만들지 않는다")
    void selectedPortfolio() throws Exception {
        String route = "/api/applications/" + app + "/portfolio";
        var pdf = new org.springframework.mock.web.MockMultipartFile("file", "작업물.pdf", "application/pdf",
                "%PDF-1.7".getBytes(StandardCharsets.US_ASCII));
        String body = "시식단 전환율을 분석했습니다. 010-1234-5678 test@example.com";
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, route).file(pdf)
                .part(new org.springframework.mock.web.MockPart("body", "가".repeat(40001).getBytes(StandardCharsets.UTF_8)))
                .header(AUTHORIZATION, token).header("If-Match", 0)).andExpect(status().isBadRequest());
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, route).file(pdf)
                .part(new org.springframework.mock.web.MockPart("body", body.getBytes(StandardCharsets.UTF_8)))
                .header(AUTHORIZATION, token).header("If-Match", 0)).andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value(body));
        addSubmission();
        resume(token, 0, "비공개 이력서").andExpect(status().isOk());
        suggest(token, """
                {"roundId":"first","useSubmissions":false}""").andExpect(status().isOk());
        assertThat(input).doesNotContain("시식단 전환율");
        String request = """
                {"roundId":"first","useSubmissions":false,"portfolioVersion":1}""";
        respond("""
                {"questions":[{"prompt":"분석 방법은?","intent":"기여도","source":"portfolio","quote":"시식단 전환율"}]}""");
        suggest(users.bearer(), request).andExpect(status().isNotFound());
        suggest(token, request).andExpect(status().isOk()).andExpect(jsonPath("$.questions[0].source").value("portfolio"));
        assertThat(input).contains("시식단 전환율").doesNotContain("010-1234", "test@example.com", "비공개 이력서", "설문을 줄여");
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, route).file(pdf)
                .header(AUTHORIZATION, token).header("If-Match", 1)).andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value(""));
        suggest(token, request).andExpect(status().isConflict());
        suggest(token, request.replace(":1", ":2")).andExpect(status().isConflict());
        mvc.perform(delete(route).header(AUTHORIZATION, token).header("If-Match", 2))
                .andExpect(status().isOk()).andExpect(jsonPath("$.body").value(""));
        suggest(token, request.replace(":1", ":3")).andExpect(status().isConflict());
    }

    @Test
    @DisplayName("공고와 직무만 요청하면 제출본과 이력서를 제외하고 근거가 확인된 후보만 반환한다")
    void postingOnly() throws Exception {
        resume(token, 0, "기밀 이력서").andExpect(status().isOk());
        addSubmission();
        suggest(token, """
                {"roundId":"first","useSubmissions":false}""")
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.questions.length()").value(1))
                .andExpect(jsonPath("$.questions[0].quote").value("마케팅"));
        assertThat(input).contains("소담식품", "마케팅", "1차 실무", "gpt-6.3-astra", "high")
                .doesNotContain("기밀 이력서", "설문을 줄여");
        mvc.perform(get(path).header(AUTHORIZATION, token)).andExpect(jsonPath("$.version").value(0));
        await().untilAsserted(() -> assertThat(jdbc.sql("SELECT feature FROM ai_usage WHERE user_id=?")
                .param(user).query(String.class).list()).containsExactly("interview"));
    }

    @Test
    @DisplayName("모델이 우선순위순으로 고른 질문 15개는 순서를 유지하고 16개인 응답은 거절한다")
    void rankedQuestions() throws Exception {
        var questions = java.util.stream.IntStream.rangeClosed(1, 16)
                .mapToObj(i -> Map.of("prompt", "채널 " + i + "의 효과를 어떻게 검증하나요?",
                        "source", "posting", "quote", "마케팅", "intent", "지표 선정 기준", "followUp", "그 이유는 무엇인가요?"))
                .toList();
        String request = """
                {"roundId":"first","useSubmissions":false}""";
        respond(json.writeValueAsString(Map.of("questions", questions.subList(0, 15))));
        suggest(token, request).andExpect(status().isOk())
                .andExpect(jsonPath("$.questions.length()").value(15))
                .andExpect(jsonPath("$.questions[0].prompt").value("채널 1의 효과를 어떻게 검증하나요?"))
                .andExpect(jsonPath("$.questions[14].prompt").value("채널 15의 효과를 어떻게 검증하나요?"));
        respond(json.writeValueAsString(Map.of("questions", questions)));
        suggest(token, request).andExpect(status().isBadGateway());
    }

    private void addSubmission() {
        jdbc.sql("INSERT INTO question_sets(user_id,kind,application_id) VALUES (?,'application',?) ON CONFLICT DO NOTHING")
                .params(user, app).update();
        long id = jdbc.sql("INSERT INTO essay_questions(set_id,prompt,position) SELECT id,'경험',17 FROM question_sets WHERE application_id=? RETURNING id")
                .param(app).query(Long.class).single();
        jdbc.sql("INSERT INTO submission_answers(question_id,body) VALUES (?,'설문을 줄여 응답률 개선')").param(id).update();
    }

    @Test
    @DisplayName("저장한 이력서 버전과 제출본이 일치할 때만 선택 자료를 보내며 연락처는 걸러 낸다")
    void selectedMaterials() throws Exception {
        resume(token, 0, "010-1234-5678\n본인@example.com\n시식단 40명을 모집했다.").andExpect(status().isOk());
        String request = """
                {"roundId":"first","useSubmissions":true,"resumeVersion":1}""";
        suggest(token, request).andExpect(status().isConflict());
        assertThat(input).isNull();
        addSubmission();
        request = "{\"resumeVersion\":1," + selected().substring(1);
        respond("""
                {"questions":[{"prompt":"시식단 선정 기준은?","intent":"대표성","source":"resume","quote":"시식단 40명"},
                {"prompt":"어떤 문항을 뺐나요?","intent":"판단","source":"essay","quote":"설문을 줄여"}]}""");
        suggest(token, request).andExpect(status().isOk()).andExpect(jsonPath("$.questions.length()").value(2));
        assertThat(input).contains("설문을 줄여", "시식단 40명").doesNotContain("example.com", "010-1234");
        resume(token, 1, "").andExpect(status().isOk());
        input = null;
        suggest(token, request).andExpect(status().isConflict());
        assertThat(input).isNull();
    }

    @Test
    @DisplayName("다른 지원자의 자료와 삭제한 회차는 요청할 수 없고 잘못된 모델 응답은 저장하지 않는다")
    void boundaries() throws Exception {
        String other = users.bearer();
        String request = """
                {"roundId":"first","useSubmissions":false}""";
        mvc.perform(post(path + "/suggestions").contentType("application/json").content(request)).andExpect(status().isUnauthorized());
        suggest(other, request).andExpect(status().isNotFound());
        suggest(token, "{}").andExpect(status().isBadRequest());
        suggest(token, request.replace("first", "deleted")).andExpect(status().isBadRequest());
        assertThat(input).isNull();
        respond("{}");
        suggest(token, request).andExpect(status().isBadGateway());
    }

    @Test
    @DisplayName("이력서 본문은 지원 건 소유자만 저장하고 삭제하며 오래된 버전으로 덮어쓸 수 없다")
    void storesResumeSeparately() throws Exception {
        String other = users.bearer();
        mvc.perform(get(path + "/resume").header(AUTHORIZATION, other)).andExpect(status().isNotFound());
        resume(other, 0, "타인").andExpect(status().isNotFound());
        resume(token, 0, "가".repeat(40001)).andExpect(status().isBadRequest());
        resume(token, 0, "활동").andExpect(status().isOk()).andExpect(header().string("ETag", "\"1\""));
        resume(token, 0, "덮어쓰기").andExpect(status().isConflict());
        mvc.perform(get(path + "/resume").header(AUTHORIZATION, token)).andExpect(jsonPath("$.body").value("활동"));
        resume(token, 1, "").andExpect(jsonPath("$.version").value(2));
        resume(token, 1, "복원").andExpect(status().isConflict());
        mvc.perform(get(path + "/resume").header(AUTHORIZATION, token)).andExpect(jsonPath("$.body").value(""));
    }

    @Test
    @DisplayName("다른 회차의 질문과 답변을 보내지 않으며 현재 회차에 있는 질문은 제외한다")
    void onlyCurrentRound() throws Exception {
        jdbc.sql("INSERT INTO schedule_items(user_id,application_id,client_id,kind,type,title) VALUES (?,?,'second','event','면접','2차')")
                .params(user, app).update();
        jdbc.sql("INSERT INTO interview_preparations(application_id) VALUES (?)").param(app).update();
        jdbc.sql("""
                INSERT INTO interview_questions(application_id,client_id,position,prompt,answer,round_id) VALUES
                  (?,'qa',1,'마케팅 성과를 어떻게 측정하나요','기존 답변','first'),
                  (?,'qb',2,'다른 회차 질문','별도 답변','second')
                """).params(app, app).update();
        suggest(token, """
                {"roundId":"first","useSubmissions":false}""")
                .andExpect(status().isOk()).andExpect(jsonPath("$.questions.length()").value(0));
        assertThat(input).contains("마케팅 성과를 어떻게 측정하나요").doesNotContain("다른 회차 질문", "기존 답변", "별도 답변");
    }

    @Test
    @DisplayName("일정을 추가하기 전에는 회차 없이 생성할 수 있으며 일정을 추가하면 회차를 지정해야 한다")
    void noScheduledRound() throws Exception {
        String request = """
                {"useSubmissions":false}""";
        suggest(token, request).andExpect(status().isBadRequest());
        jdbc.sql("DELETE FROM schedule_items WHERE application_id=?").param(app).update();
        suggest(token, request).andExpect(status().isOk()).andExpect(jsonPath("$.questions.length()").value(1));
    }

    @Test
    @DisplayName("다른 창에서 제출본을 교체하면 이전 시각으로는 AI를 호출하지 않는다")
    void staleSubmission() throws Exception {
        addSubmission();
        var request = selected();
        jdbc.sql("UPDATE submission_answers SET body='교체',updated_at=updated_at+interval '1 second' WHERE body='설문을 줄여 응답률 개선' AND question_id IN (SELECT q.id FROM essay_questions q JOIN question_sets s ON q.set_id=s.id WHERE s.application_id=?)")
                .param(app).update();
        suggest(token, request).andExpect(status().isConflict());
        assertThat(input).isNull();
    }

    private String selected() throws Exception {
        var row = json.readTree(mvc.perform(get("/api/applications/" + app + "/submissions").header(AUTHORIZATION, token))
                .andReturn().getResponse().getContentAsByteArray()).get(0);
        return json.writeValueAsString(Map.of("roundId","first","useSubmissions",true,
                "submissionVersions", Map.of(row.path("questionId").asString(), row.path("updatedAt").asString())));
    }

    @Test
    @DisplayName("기본 이력서의 원본과 본문을 지원 건에 복사하고 이후 기본 파일 변경과 분리한다")
    void defaultSnapshot() throws Exception {
        var pdf = new org.springframework.mock.web.MockMultipartFile("file", "기본.pdf", "application/pdf",
                "%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF".getBytes(StandardCharsets.US_ASCII));
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, "/api/resume").file(pdf).param("body","기본 본문")
                .header(AUTHORIZATION,token).header("If-Match","0")).andExpect(status().isOk())
                .andExpect(jsonPath("$.fileName").value("기본.pdf"));
        mvc.perform(get("/api/resume").header(AUTHORIZATION,users.bearer())).andExpect(jsonPath("$.body").value(""));
        mvc.perform(put(path+"/resume").contentType("application/json").content("{\"defaultVersion\":1}")
                .header(AUTHORIZATION,token).header("If-Match","0")).andExpect(status().isOk());
        mvc.perform(put("/api/resume").header(AUTHORIZATION,token).header("If-Match","1")
                .contentType("application/json").content("{\"body\":\"교체\"}")).andExpect(status().isOk());
        mvc.perform(put(path+"/resume").contentType("application/json").content("{\"defaultVersion\":1}")
                .header(AUTHORIZATION,token).header("If-Match","1")).andExpect(status().isConflict());
        mvc.perform(get(path+"/resume").header(AUTHORIZATION,token)).andExpect(jsonPath("$.body").value("기본 본문"))
                .andExpect(jsonPath("$.fileName").value("기본.pdf")).andExpect(jsonPath("$.fileUrl").isNotEmpty());
        mvc.perform(get(path+"/resume").header(AUTHORIZATION,users.bearer())).andExpect(status().isNotFound());
        var bad = new org.springframework.mock.web.MockMultipartFile("file","fake.pdf","application/pdf",new byte[]{1,2,3});
        mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, path+"/resume").file(bad).param("body","본문")
                .header(AUTHORIZATION,token).header("If-Match","1")).andExpect(status().isBadRequest());
    }

    private ResultActions saveRound(String id, int version, String kind, String interviewType) throws Exception {
        return mvc.perform(put("/api/schedule-items/" + id).header(AUTHORIZATION, token).header("If-Match", version)
                .contentType("application/json").content(json.writeValueAsBytes(Map.of("applicationId", app,
                        "kind", "event", "type", kind, "title", "면접 일정", "interviewType", interviewType))));
    }

    @Test
    @DisplayName("네 가지 면접 유형을 일정 제목과 따로 저장하고 현재 회차의 유형만 질문 생성에 보낸다")
    void interviewTypes() throws Exception {
        jdbc.sql("UPDATE schedule_items SET version=1 WHERE application_id=?").param(app).update();
        saveRound("first", 1, "면접", "기술").andExpect(status().isBadRequest());
        saveRound("task", 0, "과제", "직무").andExpect(status().isBadRequest());
        int version = 1;
        for (String kind : List.of("직무", "인성", "임원", "직무·인성")) {
            saveRound("first", version++, "면접", kind).andExpect(status().isOk())
                    .andExpect(jsonPath("$.interviewType").value(kind)).andExpect(jsonPath("$.title").value("면접 일정"));
        }
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, token))
                .andExpect(jsonPath("$[0].interviewType").value("직무·인성"));
        suggest(token, """
                {"roundId":"first","useSubmissions":false}""").andExpect(status().isOk());
        var material = json.readTree(json.readTree(input).path("input").get(1).path("content").asString());
        assertThat(material.path("interviewType").asString()).isEqualTo("직무·인성");
        assertThat(material.path("round").asString()).isEqualTo("면접 일정");
    }

    @Test
    @DisplayName("면접 등록은 검색을 기다리지 않고 같은 회사·직무의 진행 중인 조사와 완료 자료를 공유한다")
    void automaticResearch() throws Exception {
        mvc.perform(get(path + "/research")).andExpect(status().isUnauthorized());
        mvc.perform(get(path + "/research").header(AUTHORIZATION, users.bearer())).andExpect(status().isNotFound());
        mvc.perform(get(path + "/research").header(AUTHORIZATION, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("none"));
        String report = """
                {"findings":[{"type":"role","title":"기획자 인터뷰","point":"지역 매장별 수요를 분석한다","url":"https://example.org/job"}]}""";
        response = json.writeValueAsBytes(Map.of("status","completed","output", List.of(
                Map.of("type","web_search_call","status","completed","action",Map.of("sources",List.of(Map.of("url","https://example.org/job")))),
                Map.of("type","message","content",List.of(Map.of("type","output_text","text",report))))));
        var gate = new java.util.concurrent.CountDownLatch(1);
        block = gate;
        try {
            saveRound("second", 0, "면접", "임원").andExpect(status().isOk());
            await().untilAsserted(() -> assertThat(input).contains("web_search","소담식품","마케팅").doesNotContain("면접 일정"));
            mvc.perform(get(path + "/research").header(AUTHORIZATION, token))
                    .andExpect(jsonPath("$.status").value("running"));
            saveRound("third", 0, "면접", "직무").andExpect(status().isOk());
            mvc.perform(post(path + "/research").header(AUTHORIZATION, token))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.running").value(true));
        } finally {
            block = null;
            gate.countDown();
        }
        await().untilAsserted(() -> mvc.perform(get(path + "/research").header(AUTHORIZATION, token))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.findings[0].point").value("지역 매장별 수요를 분석한다")));
        mvc.perform(get(path + "/research").header(AUTHORIZATION, users.bearer())).andExpect(status().isNotFound());
        input = null;
        mvc.perform(post(path + "/research").header(AUTHORIZATION, token)).andExpect(jsonPath("$.count").value(1));
        assertThat(input).isNull();
    }

    @Test
    @DisplayName("자동 조사 실패 뒤에도 면접은 남고 사용자가 재시도할 수 있다")
    void researchFailure() throws Exception {
        respond("{}");
        saveRound("second", 0, "면접", "인성").andExpect(status().isOk());
        await().untilAsserted(() -> mvc.perform(get(path + "/research").header(AUTHORIZATION, token))
                .andExpect(jsonPath("$.status").value("failed")));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, token)).andExpect(jsonPath("$[1].clientId").value("second"));
        mvc.perform(post(path + "/research").header(AUTHORIZATION, token)).andExpect(status().isBadGateway());
    }

    @Test
    @DisplayName("웹 조사에는 개인 자료를 제외하고 실제 검색된 후기를 재사용하며 질문에 출처와 꼬리 질문을 붙인다")
    void research() throws Exception {
        resume(token, 0, "비공개 이력서").andExpect(status().isOk());
        addSubmission();
        String url = "https://example.org/review";
        String report = """
                {"findings":[{"type":"review","title":"마케팅 1차 · 2026","point":"고객 가설 검증 과정","url":"https://example.org/review"},
                {"type":"review","title":"가짜","point":"지어낸 내용","url":"https://example.org/fake"}]}""";
        response = json.writeValueAsBytes(Map.of("status","completed","output", List.of(
                Map.of("type","web_search_call","status","completed","action",Map.of("sources",List.of(Map.of("url",url)))),
                Map.of("type","message","content",List.of(Map.of("type","output_text","text",report))))));
        mvc.perform(post(path+"/research").header(AUTHORIZATION, users.bearer())).andExpect(status().isNotFound());
        mvc.perform(post(path+"/research").header(AUTHORIZATION, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.count").value(1));
        assertThat(input).contains("web_search", "소담식품", "마케팅").doesNotContain("비공개 이력서", "설문을 줄여");
        input = null;
        mvc.perform(post(path+"/research").header(AUTHORIZATION,token)).andExpect(status().isOk());
        assertThat(input).isNull();
        respond("""
                {"questions":[{"prompt":"가설을 검증한 방법은?","intent":"판단","source":"review","quote":"고객 가설 검증 과정","followUp":"지표는요?"}]}""");
        suggest(token, selected()).andExpect(status().isOk()).andExpect(jsonPath("$.questions[0].url").value(url))
                .andExpect(jsonPath("$.questions[0].followUp").value("지표는요?"));
        assertThat(input).contains("고객 가설 검증 과정","설문을 줄여").doesNotContain("지어낸 내용","web_search");
    }

    @Test
    @DisplayName("생성 취소는 다른 회원의 요청에 영향을 주지 않고 진행 중인 모델 응답 대기를 끝낸다")
    void cancelRunning() throws Exception {
        String id = java.util.UUID.randomUUID().toString();
        String uri = path+"/suggestions/"+id;
        var latch = new java.util.concurrent.CountDownLatch(1);
        block = latch;
        try {
            var future = java.util.concurrent.CompletableFuture.supplyAsync(() -> {
                try {
                    return suggest(token,"{\"roundId\":\"first\",\"useSubmissions\":false,\"requestId\":\""+id+"\"}")
                            .andReturn().getResponse().getStatus();
                } catch (Exception e) {throw new RuntimeException(e);}
            });
            await().until(() -> input != null);
            mvc.perform(delete(uri).header(AUTHORIZATION,users.bearer())).andExpect(status().isNotFound());
            assertThat(future.isDone()).isFalse();
            mvc.perform(delete(uri).header(AUTHORIZATION,token)).andExpect(status().isNoContent());
            assertThat(future.get(3, java.util.concurrent.TimeUnit.SECONDS)).isEqualTo(409);
        } finally {
            block = null;
            latch.countDown();
        }
    }

    @Test
    @DisplayName("공고 인사이트와 개인 면접 전략은 현재 공고와 일치하는 경우에만 질문에 반영한다")
    void currentInsights() throws Exception {
        var report = new PostingInsight("신선 제품 출시",new PostingInsight.Company(new PostingInsight.Point("과자",List.of()),List.of()),
                List.of(), List.of(), List.of(), List.of(), List.of(), List.of());
        var strategy = new ApplicationStrategy("done",new ApplicationStrategy.Advice("시장 조사",List.of("강점"),
                "보완","글","시식단 편향 준비",List.of()));
        String req = "{\"roundId\":\"first\",\"useSubmissions\":false}";
        for (boolean stale : List.of(false,true)) {
            var info = new InsightView.Janovel("done",false,stale,false,null,null,report,strategy);
            org.mockito.Mockito.doReturn(new InsightView(info,null)).when(insights).view(user,app);
            suggest(token,req).andExpect(status().isOk());
            if (stale) assertThat(input).doesNotContain("신선 제품 출시","시식단 편향 준비");
            else assertThat(input).contains("신선 제품 출시","시식단 편향 준비");
        }
    }
}
