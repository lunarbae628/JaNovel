package com.janovel.domain.interview.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.app.AiSlots;
import com.janovel.global.jobs.OperationLeases;
import com.janovel.global.security.RequestRateLimiter;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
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

@SpringBootTest(properties = {"OPENAI_API_KEY=test",
        "OPENAI_WRITING_MODEL=gpt-6.1-terra", "OPENAI_ANSWER_FLOW_MODEL=", "janovel.ai.concurrency.wait=PT1S"})
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestUsers.class})
class AnswerFlowTests {
    private static HttpServer model;
    private static volatile String input;
    private static volatile String output;
    private static volatile int responseStatus = 200;
    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    private long user;
    private String key;
    private String path;

    @DynamicPropertySource
    static void modelEndpoint(DynamicPropertyRegistry properties) throws IOException {
        model = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        model.createContext("/", exchange -> {
            try (exchange) {
                input = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                var body = output.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(responseStatus, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        model.start();
        properties.add("janovel.writing.model-endpoint", () -> "http://127.0.0.1:" + model.getAddress().getPort());
    }

    @AfterAll
    static void stop() {
        model.stop(0);
    }

    @BeforeEach
    void prepare() throws Exception {
        user = users.create();
        key = users.bearerFor(user);
        var response = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType("application/json").content("""
                                {"company":"보내지 않을 회사","role":"백엔드"}"""))
                .andExpect(status().isCreated()).andReturn().getResponse();
        path = "/api/applications/" + json.readTree(response.getContentAsByteArray()).path("id").asLong() + "/interview";
        input = null;
        respond("{\"answerFlow\":[\"부분 실패\",\"보상 처리\"]}");
    }

    private void respond(String text) {
        output = json.writeValueAsString(Map.of("status", "completed",
                "usage", Map.of("input_tokens", 200, "output_tokens", 40), "output",
                List.of(Map.of("content", List.of(Map.of("type", "output_text", "text", text))))));
    }

    private ResultActions extract(String token, String answer) throws Exception {
        return mvc.perform(post(path + "/answer-flow").header(AUTHORIZATION, token)
                .contentType("application/json").content(json.writeValueAsString(Map.of("answer", answer))));
    }

    @Test
    @DisplayName("현재 답변만 Luna에 보내며 면접 준비와 개인 한도를 바꾸지 않고 답변 흐름 비용만 정산한다")
    void suggestsWithoutSaving() throws Exception {
        extract(key, "부분 실패에는 보상 처리를 합니다.").andExpect(status().isOk())
                .andExpect(jsonPath("$.answerFlow[0]").value("부분 실패"))
                .andExpect(jsonPath("$.answerFlow[1]").value("보상 처리"));
        assertThat(input).contains("부분 실패에는 보상 처리를 합니다.").doesNotContain("보내지 않을 회사");
        assertThat(json.readTree(input).path("model").asString()).isEqualTo("gpt-6-luna");
        assertThat(json.readTree(input).path("store").asBoolean()).isFalse();
        mvc.perform(get(path).header(AUTHORIZATION, key)).andExpect(jsonPath("$.version").value(0));
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id = ?")
                .param(user).query(Long.class).single()).isZero();
        await().untilAsserted(() -> assertThat(jdbc.sql(
                "SELECT cost_microusd FROM ai_usage WHERE user_id = ? AND feature = 'answerflow'")
                .param(user).query(Long.class).list()).containsExactly(40L));
    }

    @Test
    @DisplayName("비로그인과 타인 지원 건, 비었거나 깨졌거나 12,000자를 넘는 답변은 모델을 부르지 않는다")
    void checksAccessAndAnswer() throws Exception {
        mvc.perform(post(path + "/answer-flow").contentType("application/json").content("{}"))
                .andExpect(status().isUnauthorized());
        extract(users.bearer(), "답변").andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        extract(key, " ").andExpect(status().isBadRequest());
        mvc.perform(post(path + "/answer-flow").header(AUTHORIZATION, key)
                        .contentType("application/json").content("{\"answer\":\"\\uD800\"}"))
                .andExpect(status().isBadRequest());
        extract(key, "가".repeat(12001)).andExpect(status().isBadRequest());
        assertThat(input).isNull();
    }

    @Test
    @DisplayName("모델이 보낸 빈 흐름, 잘못된 항목과 깨진 JSON은 거절하고 개인 한도를 쓰지 않는다")
    void rejectsBadOutput() throws Exception {
        for (String text : List.of("{}", "not-json", "{\"answerFlow\":[]}", "{\"answerFlow\":[42]}",
                "{\"answerFlow\":[\"\\uD800\"]}", "{\"answerFlow\":[\"순서\\u2028변경\"]}", "{\"answerFlow\":[\"\\u00A0\"]}",
                "{\"answerFlow\":[\" \"]}", "{\"answerFlow\":[\"" + "가".repeat(41) + "\"]}")) {
            respond(text);
            extract(key, "답변").andExpect(status().isBadGateway());
        }
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id = ?")
                .param(user).query(Long.class).single()).isZero();
    }

    @Test
    @DisplayName("문항 대화의 하루 한도와 분당 한도를 모두 소진해도 답변 흐름을 추출할 수 있다")
    void independentOfChatLimit(@Autowired RequestRateLimiter limiter) throws Exception {
        jdbc.sql("""
                INSERT INTO ai_quota_requests(user_id, client_id, feature, usage_day)
                SELECT ?, 'used-' || n, 'chat', (now() AT TIME ZONE 'Asia/Seoul')::date FROM generate_series(1,10) n
                """).param(user).update();
        extract(key, "답변").andExpect(status().isOk());
        for (int i = 0; i < 10; i++) {
            assertThat(limiter.recordRequest(user, RequestRateLimiter.Target.CHAT)).isZero();
        }
        extract(key, "답변").andExpect(status().isOk());
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id = ?")
                .param(user).query(Long.class).single()).isEqualTo(10);
    }

    @Test
    @DisplayName("답변 흐름은 최근 60초 동안 10회까지 허용하고 채팅 요청 횟수를 남겨 둔다")
    void separateRateLimit(@Autowired RequestRateLimiter limiter) throws Exception {
        for (int i = 0; i < 10; i++) extract(key, " ").andExpect(status().isBadRequest());
        extract(key, "답변").andExpect(status().isTooManyRequests()).andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.error").value("TOO_MANY_REQUESTS"));
        assertThat(limiter.recordRequest(user, RequestRateLimiter.Target.CHAT)).isZero();
        assertThat(input).isNull();
    }

    @Test
    @DisplayName("다른 AI 기능의 당일 누적 비용과 관계없이 답변 흐름을 추출한다")
    void ignoresAccumulatedCost() throws Exception {
        long id = jdbc.sql("""
                INSERT INTO ai_usage(user_id,feature,model,effort,status,called_at,duration_ms,cost_microusd)
                VALUES (?, 'chat', 'gpt-6-luna', 'low', 'completed', now(), 100, 1000000) RETURNING id
                """).param(user).query(Long.class).single();
        try {
            extract(key, "답변").andExpect(status().isOk());
        } finally {
            jdbc.sql("DELETE FROM ai_usage WHERE id = ?").param(id).update();
        }
        assertThat(input).contains("답변");
    }

    @Test
    @DisplayName("키워드 추출에서 OpenAI가 429를 주면 503 AI_BUSY이고 면접 준비를 바꾸지 않는다")
    void reportsBusyFromModel() throws Exception {
        responseStatus = 429;
        try {
            extract(key, "답변").andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.error").value("AI_BUSY"));
        } finally {
            responseStatus = 200;
        }
        mvc.perform(get(path).header(AUTHORIZATION, key)).andExpect(jsonPath("$.version").value(0));
    }

    @Test
    @DisplayName("키워드 추출에서 OpenAI 크레딧이 소진된 429는 AI_BUSY가 아니라 연결 불가로 돌려준다")
    void reportsExhaustedQuota() throws Exception {
        responseStatus = 429;
        output = "{\"error\":{\"code\":\"insufficient_quota\",\"type\":\"insufficient_quota\"}}";
        try {
            extract(key, "답변").andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.error").value("WRITING_CHAT_UNAVAILABLE"));
        } finally {
            responseStatus = 200;
        }
    }

    @Test
    @DisplayName("면접 키워드 추출도 같은 AI 자리를 쓰고 자리가 없으면 AI_BUSY를 준다")
    void answerFlowSharesSlots(@Autowired AiSlots slots) throws Exception {
        var held = new ArrayList<OperationLeases.Lease>();
        for (int i = 0; i < 16; i++) held.add(slots.acquire());
        try {
            extract(key, "답변").andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.error").value("AI_BUSY"));
            assertThat(input).isNull();
        } finally {
            held.forEach(OperationLeases.Lease::close);
        }
    }
}
