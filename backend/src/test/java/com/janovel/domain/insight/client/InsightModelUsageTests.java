package com.janovel.domain.insight.client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.insight.app.StrategyInput;
import com.janovel.global.ai.OpenAiResponses;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;

@ActiveProfiles("prod")
@SpringBootTest(properties = {"OPENAI_API_KEY=fake-key", "spring.flyway.enabled=true",
        "FRONTEND_ORIGIN=https://example.test", "API_ORIGIN=https://api.example.test", "JANOVEL_STORAGE_BUCKET=janovel"})
@Import({TestcontainersConfiguration.class, TestUsers.class})
class InsightModelUsageTests {

    private static HttpServer server;

    @Autowired JsonMapper json;
    @Autowired OpenAiResponses responses;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;

    @AfterAll
    static void stop() {
        if (server != null) server.stop(0);
    }

    @Test
    @DisplayName("같은 사용자의 공고 조사와 내 지원 전략 사용량을 각각 Sol high와 Astra high로 기록한다")
    void recordsUsageAsInsight() throws Exception {
        long owner = users.create();
        var model = model();
        var analysis = model.analyze(owner, OpenAiInsightModelTests.INPUT);
        model.advise(owner, new StrategyInput("회사", "직무", analysis.insight(),
                List.of(new StrategyInput.Experience("제 경험", List.of("직접 확인")))));
        await().untilAsserted(() -> assertThat(jdbc.sql("""
                SELECT model FROM ai_usage WHERE feature = 'insight' AND user_id = ? AND status = 'completed'
                AND effort = 'high' ORDER BY called_at
                """).param(owner).query(String.class).list()).containsExactly("gpt-6.2-sol", "gpt-6.3-astra"));
    }

    @Test
    @DisplayName("사용자 번호가 없는 분석도 user_id를 비워 ai_usage에 기록한다")
    void recordsUsageWithoutUser() throws Exception {
        long before = jdbc.sql("SELECT count(*) FROM ai_usage WHERE feature = 'insight' AND user_id IS NULL")
                .query(Long.class).single();
        model().analyze(null, OpenAiInsightModelTests.INPUT);
        await().untilAsserted(() -> assertThat(jdbc.sql(
                "SELECT count(*) FROM ai_usage WHERE feature = 'insight' AND user_id IS NULL")
                .query(Long.class).single()).isEqualTo(before + 1));
    }

    private OpenAiInsightModel model() throws Exception {
        if (server == null) {
            String research = OpenAiInsightModelTests.completed(json, """
                    {"summary":"요약","company":{"overview":{"point":"개요","sourceIds":[]},"recent":[]},
                     "roleReality":[],"hiringSignals":[],"essayAngles":[],"voices":[],"caveats":[],"sources":[]}
                    """, List.of(), List.of());
            String strategy = OpenAiInsightModelTests.completed(json, OpenAiInsightModelTests.STRATEGY, List.of(), List.of());
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/responses", exchange -> {
                try (exchange) {
                    var request = json.readTree(exchange.getRequestBody().readAllBytes());
                    String body = request.has("tools") ? research : strategy;
                    var response = body.getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(200, response.length);
                    exchange.getResponseBody().write(response);
                }
            });
            server.start();
        }
        return new OpenAiInsightModel(json,
                URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/responses"), "k", "", "", responses);
    }
}
