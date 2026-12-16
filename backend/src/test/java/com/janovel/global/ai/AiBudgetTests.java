package com.janovel.global.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.client.PostingModelClient;
import com.janovel.domain.application.client.PostingPageClient;
import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.global.exception.CommonErrorCode;
import com.janovel.global.exception.CustomException;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import org.jsoup.Jsoup;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@ActiveProfiles("local")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "OPENAI_API_KEY=fake-key", "OPENAI_WRITING_MODEL=", "OPENAI_POSTING_MODEL=",
        "janovel.ai.prices[partial].input=1",
        "janovel.ai.daily-budget-usd=1", "server.address=127.0.0.1"})
@Import({TestcontainersConfiguration.class, TestUsers.class})
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
class AiBudgetTests {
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
    private static volatile CountDownLatch started;
    private static volatile CountDownLatch release;

    @DynamicPropertySource
    static void endpoint(DynamicPropertyRegistry properties) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/responses", exchange -> {
            try (exchange) {
                calls.incrementAndGet();
                sent = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                started.countDown();
                release.await(5, TimeUnit.SECONDS);
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(code, bytes.length);
                exchange.getResponseBody().write(bytes);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
            }
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/responses";
        properties.add("janovel.writing.model-endpoint", () -> url);
        properties.add("janovel.postings.model-endpoint", () -> url);
    }

    @AfterAll
    static void stop() {
        server.stop(0);
    }

    @Autowired MockMvc mvc;
    @Autowired OpenAiUsageRecorder recorder;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @MockitoBean PostingPageClient pages;
    @LocalServerPort int port;
    private long owner;

    @BeforeEach
    void prepare() {
        owner = users.create();
        calls.set(0);
        code = 200;
        body = CHAT;
        started = new CountDownLatch(1);
        release = new CountDownLatch(0);
        jdbc.sql("DELETE FROM ai_cost_reservations").update();
        jdbc.sql("DELETE FROM ai_events").update();
        jdbc.sql("DELETE FROM ai_usage").update();
    }

    @Test
    @DisplayName("허용하지 않은 모델은 사용 횟수나 비용을 예약하지 않고 거절한다")
    void unknownModel() throws Exception {
        mvc.perform(post("/api/experience-chat").header("Authorization", users.bearerFor(owner))
                        .contentType("application/json").content("""
                                {"clientId":"bad","text":"요청","model":"unlisted"}
                                """))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        assertThat(calls.get()).isZero();
        assertThat(quota()).isZero();
        assertThat(held()).isZero();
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
        awaitSettlement();
        assertThat(jdbc.sql("SELECT cost_microusd FROM ai_usage WHERE model = ? AND feature = ?")
                .params(model, kind).query(Long.class).single()).isEqualTo(cost);
        assertThat(quota()).isOne();
    }

    @Test
    @DisplayName("남은 예산이 적으면 비싼 모델을 차단하고 같은 한도에서 루나를 쓸 수 있다")
    void reservesSelectedModel() throws Exception {
        charge(990_000);
        String token = users.bearerFor(owner);
        String request = """
                {"clientId":"choice","text":"요청","model":"gpt-6.3-astra"}
                """;
        mvc.perform(post("/api/experience-chat").header("Authorization", token)
                        .contentType("application/json").content(request))
                .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.error").value("AI_BUDGET_EXCEEDED"));
        mvc.perform(post("/api/experience-chat").header("Authorization", token)
                        .contentType("application/json").content(request.replace("gpt-6.3-astra", "gpt-6-luna")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.assistant.model").value("gpt-6-luna"));
        assertThat(calls.get()).isOne();
        assertThat(quota()).isOne();
        awaitSettlement();
    }

    @Test
    @DisplayName("운영자와 무제한 이벤트도 일 예산이 다 차면 채팅과 링크 및 이미지 추출을 호출하지 않는다")
    void blocksAll() throws Exception {
        charge(1_000_000);
        jdbc.sql("INSERT INTO user_ai_plans(user_id,plan) VALUES (?,'operator')").param(owner).update();
        jdbc.sql("INSERT INTO ai_events(name,starts_at,ends_at) VALUES ('무료',now(),now()+interval '1 hour')").update();
        chat(owner, "a").andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("AI_BUDGET_EXCEEDED"));
        chat(users.create(), "b").andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("AI_BUDGET_EXCEEDED"));
        String url = "https://careers.example.com/jobs/budget";
        when(pages.fetch(url)).thenReturn(Jsoup.parse("<main><h2>주요 업무</h2><p>백엔드 서비스 개발과 유지보수</p></main>", url));
        mvc.perform(post("/api/postings/import").header("Authorization", users.bearerFor(owner))
                .contentType("application/json").content("{\"url\":\"" + url + "\"}"))
                .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.error").value("AI_BUDGET_EXCEEDED"));
        String location = mvc.perform(multipart("/api/postings/import-image").header("Authorization", users.bearerFor(owner))
                .file(new MockMultipartFile("image", "posting.png", "image/png", new byte[]{1, 2})))
                .andExpect(status().isAccepted()).andReturn().getResponse().getHeader("Location");
        await().untilAsserted(() -> mvc.perform(get(location).header("Authorization", users.bearerFor(owner)))
                .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.error").value("AI_BUDGET_EXCEEDED")));
        assertThat(calls.get()).isZero();
        assertThat(quota()).isZero();
    }

    @Test
    @DisplayName("예약액이 마지막 예산을 차지하면 다른 사용자 호출을 막고 실제 원가 정산 뒤 잔액을 다시 쓴다")
    void concurrent() throws Exception {
        release = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> chat(owner, "a"));
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                long held = held();
                assertThat(held).isGreaterThan(80_000).isLessThan(500_000);
                charge(1_000_000 - held);
                chat(users.create(), "b").andExpect(status().isServiceUnavailable())
                        .andExpect(jsonPath("$.error").value("AI_BUDGET_EXCEEDED"));
                assertThat(calls.get()).isOne();
            } finally {
                release.countDown();
            }
            first.get().andExpect(status().isOk());
        }
        awaitSettlement();
        assertThat(jdbc.sql("SELECT cost_microusd FROM ai_usage WHERE user_id = ?").param(owner)
                .query(Long.class).single()).isEqualTo(500);
        jdbc.sql("UPDATE ai_usage SET cost_microusd = cost_microusd - 500 WHERE feature = 'posting'").update();
        chat(users.create(), "c").andExpect(status().isOk());
        awaitSettlement();
    }

    @Test
    @DisplayName("답변을 저장하지 못해도 확인한 원가는 정산하고 사용자의 횟수는 돌려준다")
    void invalidReply() throws Exception {
        body = """
                {"status":"incomplete","usage":{"input_tokens":100,"output_tokens":10}}
                """;
        chat(owner, "a").andExpect(status().isBadGateway());
        awaitSettlement();
        assertThat(quota()).isZero();
        assertThat(jdbc.sql("SELECT cost_microusd FROM ai_usage").query(Long.class).single()).isEqualTo(300);
    }

    @Test
    @DisplayName("명확한 거절은 예약을 해제하고 응답 유실과 사용량 누락은 자동 재호출 없이 비용만 남긴다")
    void unknownCost() throws Exception {
        code = 429;
        body = "{}";
        chat(owner, "a").andExpect(status().isServiceUnavailable());
        awaitSettlement();
        code = 504;
        chat(owner, "a").andExpect(status().isGatewayTimeout());
        long held = held();
        assertThat(held).isPositive();
        assertThat(quota()).isZero();
        body = CHAT.replace("\"usage\"", "\"missing\"");
        code = 200;
        chat(owner, "b").andExpect(status().isOk());
        await().until(() -> jdbc.sql("SELECT count(usage_id) FROM ai_cost_reservations")
                .query(Integer.class).single() == 2);
        assertThat(held()).isGreaterThan(held);
        assertThat(quota()).isOne();
        assertThat(calls.get()).isEqualTo(3);
    }

    @Test
    @DisplayName("실제 서버의 Swagger UI와 문항·경험·공고 응답 명세에 개인 한도와 비용 상한이 표시된다")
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
            assertThat(question.path("503").toString()).contains("AI_BUDGET_EXCEEDED");
            assertThat(paths.path("/api/experience-chat").path("post").path("responses").path("503").toString())
                    .contains("AI_BUDGET_EXCEEDED");
            assertThat(paths.path("/api/postings/import").path("post").path("responses").path("503").toString())
                    .contains("AI_BUDGET_EXCEEDED");
            assertThat(paths.path("/api/postings/import-jobs/{jobId}").path("get").path("responses").path("503").toString())
                    .contains("AI_BUDGET_EXCEEDED");
        }
    }

    @Test
    @DisplayName("한국 자정 전 사용액은 빼고 모델별 최대 입력 단가와 출력 상한을 올림해 예약한다")
    void reservesMaximum() throws TimeoutException {
        charge(1_000_000);
        jdbc.sql("""
                UPDATE ai_usage SET called_at =
                    (date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul') - interval '1 second'
                """).update();
        recorder.reserve(owner, "draft", "gpt-6.3-astra", 100, 8_000, deadline());
        assertThat(held()).isEqualTo(321_000);
        recorder.reserve(owner, "chat", "gpt-6.2-sol", 101, 8_000, deadline());
        assertThat(held()).isEqualTo(401_253);
        assertThatThrownBy(() -> recorder.reserve(owner, "chat", "미등록", 100, 8_000, deadline()))
                .isInstanceOfSatisfying(CustomException.class,
                        failure -> assertThat(failure.getErrorCode()).isEqualTo(CommonErrorCode.AI_BUDGET_EXCEEDED));
    }

    @ParameterizedTest
    @CsvSource({"272000,38000,272000,27216", "272001,74001,272001,54422", "272001,74001,272000,27216"})
    @DisplayName("장문 여부는 예약 때 추정 입력으로, 정산 때 실제 입력으로 판단해 캐시와 출력에도 적용한다")
    void longContext(int estimate, long amount, int actual, long expectedCost) throws TimeoutException {
        var reservation = recorder.reserve(owner, "chat", "gpt-6-luna", estimate, 8_000, deadline());
        assertThat(held()).isEqualTo(amount);
        var usage = json.readTree("""
                {"input_tokens":%d,"input_tokens_details":{"cached_tokens":100,"cache_write_tokens":200},"output_tokens":40}
                """.formatted(actual));
        recorder.record(owner, "chat", "gpt-6-luna", "medium", "completed",
                reservation.calledAt(), 20, usage, reservation, false);
        awaitSettlement();
        assertThat(jdbc.sql("SELECT cost_microusd FROM ai_usage").query(Long.class).single()).isEqualTo(expectedCost);
    }

    @Test
    @DisplayName("단가 일부가 빠진 모델은 비용을 확보할 수 없으므로 호출을 차단한다")
    void incompleteRate() {
        assertThatThrownBy(() -> recorder.reserve(owner, "chat", "partial", 100, 8000, deadline()))
                .isInstanceOfSatisfying(CustomException.class,
                        failure -> assertThat(failure.getErrorCode()).isEqualTo(CommonErrorCode.AI_BUDGET_EXCEEDED));
        assertThat(held()).isZero();
    }

    @Test
    @DisplayName("예약한 계정을 응답 전에 삭제해도 전체 비용을 익명으로 정산하고 예약을 해제한다")
    void deletedAccount() throws TimeoutException {
        var reservation = recorder.reserve(owner, "chat", "gpt-6-luna", 100, 8000, deadline());
        jdbc.sql("DELETE FROM users WHERE id = ?").param(owner).update();
        recorder.record(owner, "chat", "gpt-6-luna", "medium", "completed", reservation.calledAt(),
                20, json.readTree(CHAT).path("usage"), reservation, false);
        awaitSettlement();
        assertThat(jdbc.sql("SELECT cost_microusd FROM ai_usage WHERE user_id IS NULL")
                .query(Long.class).single()).isEqualTo(25);
    }

    @Test
    @DisplayName("정산이 예약 삭제에서 대기해도 답변은 먼저 저장하고 원가 반영과 예약 해제는 함께 끝낸다")
    void settlementDoesNotBlockReply(@Autowired TransactionTemplate transactions) throws Exception {
        release = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var reply = pool.submit(() -> chat(owner, "delayed").andExpect(status().isOk()));
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                long reserved = held();
                assertThat(reserved).isPositive();
                transactions.executeWithoutResult(tx -> {
                    jdbc.sql("LOCK TABLE ai_cost_reservations IN SHARE MODE").update();
                    release.countDown();
                    awaitBlockedRequest();
                    await().pollInSameThread().atMost(1, TimeUnit.SECONDS).until(reply::isDone);
                    reply.resultNow();
                    assertThat(quota()).isOne();
                    assertThat(held()).isEqualTo(reserved);
                    assertThat(jdbc.sql("SELECT count(*) FROM ai_usage").query(Integer.class).single()).isZero();
                });
            } finally {
                release.countDown();
            }
        }
        awaitSettlement();
        assertThat(jdbc.sql("SELECT cost_microusd FROM ai_usage").query(Long.class).single()).isEqualTo(500);
        assertThat(calls.get()).isOne();
    }

    @Test
    @DisplayName("정산 기록이 실패해도 답변은 한 번만 저장하고 미확정 비용을 대조할 수 있게 남긴다")
    @ExtendWith(OutputCaptureExtension.class)
    void settlementFailure(CapturedOutput log) throws Exception {
        jdbc.sql("ALTER TABLE ai_usage ADD CONSTRAINT reject_usage CHECK (user_id <> " + owner + ")").update();
        try {
            chat(owner, "saved").andExpect(status().isOk());
            chat(owner, "saved").andExpect(status().isOk());
            await().until(() -> log.getAll().contains("사용량을 기록하지 못했습니다"));
            assertThat(jdbc.sql("SELECT count(*) FROM ai_usage").query(Integer.class).single()).isZero();
            assertThat(held()).isPositive();
            assertThat(quota()).isOne();
            assertThat(calls.get()).isOne();
        } finally {
            jdbc.sql("ALTER TABLE ai_usage DROP CONSTRAINT reject_usage").update();
        }
    }

    @Test
    @DisplayName("독립된 DB 트랜잭션들이 동시에 한 자리를 요청해도 예산을 초과하지 않는다")
    void racesForLastReservation() throws Exception {
        charge(600_000);
        var start = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var attempts = java.util.stream.IntStream.range(0, 4).mapToObj(i -> pool.submit(() -> {
                start.await();
                try {
                    recorder.reserve(owner, "draft", "gpt-6.3-astra", 100, 8_000, deadline());
                    return true;
                } catch (CustomException ex) {
                    assertThat(ex.getErrorCode()).isEqualTo(CommonErrorCode.AI_BUDGET_EXCEEDED);
                    return false;
                }
            })).toList();
            start.countDown();
            int accepted = 0;
            for (var result : attempts) if (result.get(5, TimeUnit.SECONDS)) accepted++;
            assertThat(accepted).isOne();
            assertThat(held()).isEqualTo(321_000);
        }
    }

    @Test
    @DisplayName("한 사용자의 경험 저장이 예산 예약을 막아도 다른 사용자의 공고 추출은 먼저 끝난다")
    void independentUsers(@Autowired PostingModelClient posting, @Autowired TransactionTemplate transactions) throws Exception {
        long other = users.create();
        body = """
                {"status":"completed","usage":{"input_tokens":100,"output_tokens":30},
                 "output":[{"type":"message","content":[{"type":"output_text",
                 "text":"{\\"company\\":\\"예시\\",\\"sections\\":[],\\"stages\\":[],\\"questions\\":[],\\"positions\\":[]}"}]}]}
                """;
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = transactions.execute(tx -> {
                lockOwner();
                var waiting = pool.submit(() -> posting.classifyText(owner, "개발자 채용",
                        System.nanoTime() + TimeUnit.SECONDS.toNanos(6)));
                awaitBlockedRequest();
                var second = pool.submit(() -> posting.classifyText(other, "개발자 채용",
                        System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(800)));
                await().atMost(2, TimeUnit.SECONDS).until(second::isDone);
                assertThat(second.resultNow().company()).isEqualTo("예시");
                assertThat(waiting.isDone()).isFalse();
                return waiting;
            });
            assertThat(first.get(3, TimeUnit.SECONDS).company()).isEqualTo("예시");
            assertThat(calls.get()).isEqualTo(2);
            awaitSettlement();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"사용자", "전체 예산"})
    @DisplayName("사용자나 전체 예산의 잠금이 풀리기 전에도 공고 기한이 지나면 전송과 예약 없이 끝난다")
    void deadlineWhileReserving(String lock, @Autowired PostingModelClient posting,
                                @Autowired TransactionTemplate transactions) {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            transactions.executeWithoutResult(tx -> {
                if (lock.equals("사용자")) lockOwner();
                else jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended('ai:daily-budget', 17))")
                        .query((rs, i) -> 1).single();
                var task = pool.submit(() -> posting.classifyText(owner, "개발자 채용",
                        System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(800)));
                awaitBlockedRequest();
                assertThatThrownBy(() -> task.get(2, TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class).cause()
                        .isInstanceOfSatisfying(CustomException.class,
                                e -> assertThat(e.getErrorCode()).isEqualTo(PostingErrorCode.POSTING_TIMEOUT));
            });
            assertThat(calls.get()).isZero();
            assertThat(held()).isZero();
            assertThat(jdbc.sql("SELECT count(*) FROM ai_usage").query(Integer.class).single()).isZero();
        }
    }

    private long deadline() {
        return System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
    }

    private void lockOwner() {
        jdbc.sql("SELECT id FROM users WHERE id = ? FOR UPDATE").param(owner).query(Long.class).single();
    }

    private void awaitBlockedRequest() {
        await().pollInSameThread().atMost(2, TimeUnit.SECONDS).until(() -> jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM pg_locks
                    WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))
                """).query(Boolean.class).single());
    }

    private ResultActions chat(long user, String key) throws Exception {
        return mvc.perform(post("/api/experience-chat").header("Authorization", users.bearerFor(user))
                .contentType("application/json").content("{\"clientId\":\"" + key + "\",\"text\":\"요청\"}"));
    }

    private void charge(long cost) {
        jdbc.sql("""
                INSERT INTO ai_usage(feature,model,effort,status,called_at,duration_ms,cost_microusd)
                VALUES ('posting','test','none','completed',now(),10,?)
                """).param(cost).update();
    }

    private void awaitSettlement() {
        await().pollInterval(20, TimeUnit.MILLISECONDS).atMost(3, TimeUnit.SECONDS)
                .untilAsserted(() -> assertThat(held()).isZero());
    }

    private long held() {
        return jdbc.sql("SELECT coalesce(sum(amount_microusd),0) FROM ai_cost_reservations").query(Long.class).single();
    }

    private int quota() {
        return jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id = ?").param(owner).query(Integer.class).single();
    }
}
