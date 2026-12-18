package com.janovel.global.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

@ActiveProfiles("local")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "OPENAI_API_KEY=fake-key", "OPENAI_WRITING_MODEL=", "OPENAI_POSTING_MODEL=",
        "server.address=127.0.0.1"})
@Import({TestcontainersConfiguration.class, TestUsers.class})
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
class AiModelSelectionTests {
    private static final String CHAT = """
            {"status":"completed","usage":{"input_tokens":100,"output_tokens":30},
             "output":[{"type":"message","content":[{"type":"output_text",
             "text":"{\\"reply\\":\\"답변\\",\\"candidate\\":\\"\\",\\"experienceCandidates\\":[]}"}]}]}
            """;
    private static final AtomicInteger calls = new AtomicInteger();
    private static HttpServer server;
    private static volatile int code;
    private static volatile String body;
    private static volatile String sent;

    @DynamicPropertySource
    static void endpoint(DynamicPropertyRegistry properties) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/responses", exchange -> {
            try (exchange) {
                calls.incrementAndGet();
                sent = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(code, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/responses";
        properties.add("janovel.writing.model-endpoint", () -> url);
    }

    @AfterAll
    static void stop() {
        server.stop(0);
    }

    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @LocalServerPort int port;
    private long owner;

    @BeforeEach
    void prepare() {
        owner = users.create();
        calls.set(0);
        code = 200;
        body = CHAT;
    }

    @Test
    @DisplayName("허용하지 않은 모델은 사용 횟수를 차감하지 않고 거절한다")
    void unknownModel() throws Exception {
        mvc.perform(post("/api/experience-chat").header("Authorization", users.bearerFor(owner))
                        .contentType("application/json").content("""
                                {"clientId":"bad","text":"요청","model":"unlisted"}
                                """))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        assertThat(calls.get()).isZero();
        assertThat(quota()).isZero();
    }

    @ParameterizedTest
    @CsvSource({"experience,gpt-6-luna,25", "draft,gpt-6-luna,25", "chat,gpt-6.1-terra,250",
            "draft,gpt-6.2-sol,500", "chat,gpt-6.3-astra,2000"})
    @DisplayName("로컬에서 선택한 모델로 호출하고 그 단가로 정산하며 재전송과 대화 조회에도 처음 답한 모델을 표시한다")
    void modelChoice(String kind, String model, long cost) throws Exception {
        String path = "/api/experience-chat";
        if (!kind.equals("experience")) {
            long id = jdbc.sql("""
                    WITH s AS (INSERT INTO question_sets (user_id, kind) VALUES (?, 'template') RETURNING id)
                    INSERT INTO essay_questions (set_id, prompt, position) SELECT id, '문항', 1 FROM s RETURNING id
                    """).param(owner).query(Long.class).single();
            path = "/api/questions/" + id + "/chat";
        }
        if (kind.equals("draft")) {
            jdbc.sql("INSERT INTO experiences (user_id, client_id, category, title) VALUES (?, 'e', 'skill', '경험')")
                    .param(owner).update();
            body = CHAT.replace("\\\"candidate\\\":\\\"\\\"", "\\\"candidate\\\":\\\"초안\\\"");
        } else if (kind.equals("chat")) {
            body = CHAT.replace("\\\"candidate\\\":\\\"\\\"", "\\\"changes\\\":[]");
        }
        String request = """
                {"clientId":"one","kind":"%s","text":"요청","model":"%s","experienceIds":%s}
                """.formatted(kind, model, kind.equals("draft") ? "[\"e\"]" : "[]");
        String token = users.bearerFor(owner);
        for (String input : new String[]{request, request.replace(model, "gpt-6.2-sol")}) {
            mvc.perform(post(path).header("Authorization", token).contentType("application/json").content(input))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.assistant.model").value(model));
        }
        mvc.perform(get(path).header("Authorization", token)).andExpect(status().isOk())
                .andExpect(jsonPath("$[1].model").value(model));
        assertThat(calls.get()).isOne();
        assertThat(json.readTree(sent).path("model").asString()).isEqualTo(model);
        awaitUsage();
        assertThat(jdbc.sql("SELECT cost_microusd FROM ai_usage WHERE user_id = ? AND model = ? AND feature = ?")
                .params(owner, model, kind).query(Long.class).single()).isEqualTo(cost);
        assertThat(quota()).isOne();
    }

    @Test
    @DisplayName("답변을 저장하지 못해도 확인한 원가는 정산하고 사용자의 횟수는 돌려준다")
    void invalidReply() throws Exception {
        body = """
                {"status":"incomplete","usage":{"input_tokens":100,"output_tokens":10}}
                """;
        chat(owner, "a").andExpect(status().isBadGateway());
        awaitUsage();
        assertThat(quota()).isZero();
        assertThat(jdbc.sql("SELECT cost_microusd FROM ai_usage WHERE user_id = ?")
                .param(owner).query(Long.class).single()).isEqualTo(300);
    }

    @Test
    @DisplayName("거절과 시간 초과는 개인 횟수를 돌려주고 사용량 없는 답변도 자동 재호출하지 않는다")
    void unknownCost() throws Exception {
        code = 429;
        body = "{}";
        chat(owner, "a").andExpect(status().isServiceUnavailable());
        code = 504;
        chat(owner, "a").andExpect(status().isGatewayTimeout());
        assertThat(quota()).isZero();
        body = CHAT.replace("\"usage\"", "\"missing\"");
        code = 200;
        chat(owner, "b").andExpect(status().isOk());
        assertThat(quota()).isOne();
        assertThat(calls.get()).isEqualTo(3);
        await().untilAsserted(() -> assertThat(jdbc.sql(
                "SELECT count(*) FROM ai_usage WHERE user_id = ? AND cost_microusd IS NULL")
                .param(owner).query(Integer.class).single()).isEqualTo(3));
    }

    @Test
    @DisplayName("실제 Swagger에 개인 한도와 모델 오류, 채팅·면접의 대기 설정에 따른 거절 사유를 표시한다")
    void swagger() throws Exception {
        String base = "http://127.0.0.1:" + port;
        try (var client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).build()) {
            var ui = client.send(HttpRequest.newBuilder(URI.create(base + "/swagger-ui.html")).build(),
                    HttpResponse.BodyHandlers.ofString());
            assertThat(ui.statusCode()).isEqualTo(200);
            assertThat(ui.body()).contains("Swagger UI");
            var doc = client.send(HttpRequest.newBuilder(URI.create(base + "/v3/api-docs")).build(),
                    HttpResponse.BodyHandlers.ofString());
            var paths = json.readTree(doc.body()).path("paths");
            var schemas = json.readTree(doc.body()).path("components").path("schemas");
            assertThat(schemas.path("ChatSend").path("properties").path("model").toString())
                    .contains("local 프로필에서만", "gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra");
            var question = paths.path("/api/questions/{questionId}/chat").path("post").path("responses");
            assertThat(question.path("429").toString()).contains("AI_MONTHLY_LIMIT_EXCEEDED",
                    "AI_DRAFT_LIMIT_EXCEEDED", "AI_DAILY_LIMIT_EXCEEDED");
            for (String path : List.of("/api/questions/{questionId}/chat", "/api/experience-chat",
                    "/api/applications/{id}/interview/answer-flow")) {
                assertThat(paths.path(path).path("post").path("responses").path("503").path("description").asString())
                        .contains("WRITING_CHAT_UNAVAILABLE", "AI_BUSY", "설정").doesNotContain("15초");
            }
            assertThat(paths.path("/api/postings/import").path("post").path("responses").path("503").toString())
                    .contains("POSTING_MODEL_UNAVAILABLE");
            assertThat(paths.toString()).doesNotContain("AI_BUDGET_EXCEEDED");
        }
    }

    private ResultActions chat(long user, String key) throws Exception {
        return mvc.perform(post("/api/experience-chat").header("Authorization", users.bearerFor(user))
                .contentType("application/json").content("{\"clientId\":\"" + key + "\",\"text\":\"요청\"}"));
    }

    private void awaitUsage() {
        await().pollInterval(20, TimeUnit.MILLISECONDS).atMost(3, TimeUnit.SECONDS)
                .until(() -> jdbc.sql("SELECT count(*) FROM ai_usage WHERE user_id = ?")
                        .param(owner).query(Integer.class).single() == 1);
    }

    private int quota() {
        return jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id = ?").param(owner).query(Integer.class).single();
    }
}
