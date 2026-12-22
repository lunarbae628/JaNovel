package com.janovel.global.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.app.PostingImportJobs;
import com.janovel.domain.application.client.PostingModelClient;
import com.janovel.domain.application.client.PostingPageClient;
import com.janovel.domain.application.dto.PostingImportJobStatus.Status;
import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.domain.chat.app.ChatSender;
import com.janovel.domain.chat.client.ChatPrompt;
import com.janovel.domain.chat.client.OpenAiChatModel;
import com.janovel.domain.chat.dto.ChatSend;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.jsoup.Jsoup;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.json.JsonMapper;

@ActiveProfiles("prod")
@SpringBootTest(properties = {"OPENAI_API_KEY=fake-key", "OPENAI_WRITING_MODEL=", "OPENAI_DRAFT_MODEL=", "OPENAI_POSTING_MODEL=",
        "spring.flyway.enabled=true", "FRONTEND_ORIGIN=https://example.test", "API_ORIGIN=https://api.example.test",
        "JANOVEL_STORAGE_BUCKET=janovel",
        "janovel.ai.prices[partial].input=2", "janovel.ai.prices[partial].cached=0.1", "janovel.ai.prices[partial].output=10"})
@Import({TestcontainersConfiguration.class, TestUsers.class})
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@ExtendWith(OutputCaptureExtension.class)
class OpenAiUsageTests {

    private static final String CHAT = """
            {"status":"completed","usage":{"input_tokens":1000,
            "input_tokens_details":{"cached_tokens":200,"cache_write_tokens":100},
            "output_tokens":50,"output_tokens_details":{"reasoning_tokens":40}},
            "output":[{"type":"message","content":[{"type":"output_text",
            "text":"{\\"reply\\":\\"비공개답변\\",\\"candidate\\":\\"비공개초안\\",\\"experienceCandidates\\":[]}"}]}]}
            """;
    private static final String POSTING = """
            {"status":"completed","usage":{"input_tokens":1000,"input_tokens_details":{"cached_tokens":200},
            "output_tokens":51},"output":[{"type":"message","content":[{"type":"output_text",
            "text":"{\\"company\\":\\"비공개회사\\",\\"sections\\":[],\\"stages\\":[],\\"questions\\":[],\\"positions\\":[]}"}]}]}
            """;
    private static final ChatSend EXPERIENCE = new ChatSend("one", null, "비공개경험", null, null, List.of(), null);
    private static HttpServer server;
    private static final CountDownLatch RELEASE = new CountDownLatch(1);
    private static volatile String body;
    private static volatile int code;
    private static volatile Runnable beforeResponse;

    @DynamicPropertySource
    static void fakeOpenAi(DynamicPropertyRegistry properties) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/responses", exchange -> {
            try (exchange) {
                exchange.getRequestBody().readAllBytes();
                beforeResponse.run();
                byte[] response = body.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(code, response.length);
                exchange.getResponseBody().write(response);
            }
        });
        server.createContext("/delayed", exchange -> {
            try (exchange) {
                exchange.getRequestBody().readAllBytes();
                exchange.sendResponseHeaders(200, 10);
                RELEASE.await(3, TimeUnit.SECONDS);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
            }
        });
        server.createContext("/disconnect", exchange -> exchange.close());
        server.start();
        String endpoint = "http://127.0.0.1:" + server.getAddress().getPort() + "/responses";
        properties.add("janovel.writing.model-endpoint", () -> endpoint);
        properties.add("janovel.postings.model-endpoint", () -> endpoint);
    }

    @AfterAll
    static void stop() {
        server.stop(0);
    }

    @Autowired JsonMapper json;
    @Autowired OpenAiResponses responses;
    @Autowired OpenAiUsageRecorder recorder;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    @Autowired DataSource dataSource;
    @Autowired ChatSender sender;
    @Autowired PostingImportJobs jobs;
    @Autowired MockMvc mvc;
    @MockitoBean PostingPageClient pages;
    private long owner;

    @BeforeEach
    void prepare() {
        owner = users.create();
        code = 200;
        body = CHAT;
        beforeResponse = () -> {};
    }

    @ParameterizedTest
    @CsvSource({"experience,gpt-6.2-sol,2170", "chat,gpt-6.2-sol,2170", "draft,gpt-6.3-astra,8680"})
    @DisplayName("운영에서 비용 한도 설정 없이 기본 모델을 호출해 원가를 기록하고 전송·재전송·조회 응답에서 모델 ID를 제외한다")
    void ignoresModelOutsideLocal(String kind, String expected, long cost) throws Exception {
        if (kind.equals("chat")) body = CHAT.replace("\\\"candidate\\\":\\\"비공개초안\\\"", "\\\"changes\\\":[]");
        String path = "/api/experience-chat";
        if (!kind.equals("experience")) {
            long question = jdbc.sql("""
                    WITH s AS (INSERT INTO question_sets (user_id, kind) VALUES (?, 'template') RETURNING id)
                    INSERT INTO essay_questions (set_id, prompt, position) SELECT id, '문항', 1 FROM s RETURNING id
                    """).param(owner).query(Long.class).single();
            path = "/api/questions/" + question + "/chat";
        }
        if (kind.equals("draft")) {
            jdbc.sql("INSERT INTO experiences (user_id, client_id, category, title) VALUES (?, 'e', 'skill', '경험')")
                    .param(owner).update();
        }
        String request = """
                {"clientId":"choice","kind":"%s","text":"요청","model":"gpt-6-luna","experienceIds":%s}
                """.formatted(kind, kind.equals("draft") ? "[\"e\"]" : "[]");
        String token = users.bearerFor(owner);
        for (int attempt = 0; attempt < 2; attempt++) {
            mvc.perform(post(path).header("Authorization", token).contentType("application/json").content(request))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.assistant.text").value("비공개답변"))
                    .andExpect(jsonPath("$.assistant.model").doesNotHaveJsonPath());
        }
        mvc.perform(get(path).header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$[1].text").value("비공개답변"))
                .andExpect(jsonPath("$[1].model").doesNotHaveJsonPath());
        assertThat(jdbc.sql("SELECT model FROM chat_messages WHERE user_id = ? AND role = 'assistant'")
                .param(owner).query(String.class).single()).isEqualTo(expected);
        assertThat(onlyCall()).containsEntry("model", expected).containsEntry("cost_microusd", cost);
    }

    @ParameterizedTest
    @CsvSource({"chat,gpt-6.2-sol,medium,2170", "draft,gpt-6.3-astra,high,8680"})
    @DisplayName("문항 대화와 초안은 다른 단가로 한 번만 계산하고 재전송과 추론 토큰을 중복 과금하지 않는다")
    void recordsOnce(String kind, String model, String effort, long cost, CapturedOutput log) {
        long question = jdbc.sql("""
                WITH s AS (INSERT INTO question_sets (user_id, kind) VALUES (?, 'template') RETURNING id)
                INSERT INTO essay_questions (set_id, prompt, position) SELECT id, '비공개문항', 1 FROM s RETURNING id
                """).param(owner).query(Long.class).single();
        jdbc.sql("INSERT INTO experiences (user_id, client_id, category, title) VALUES (?, 'e', 'skill', '비공개경험')")
                .param(owner).update();
        var request = new ChatSend("one", kind, "비공개요청", "비공개본문", null,
                kind.equals("draft") ? List.of("e") : List.of(), null);
        if (kind.equals("chat")) {
            body = CHAT.replace("\\\"candidate\\\":\\\"비공개초안\\\"",
                    "\\\"changes\\\":[{\\\"original\\\":\\\"본문\\\",\\\"replacement\\\":\\\"수정안\\\"}]");
        }
        var first = sender.send(owner, question, request);
        var retry = sender.send(owner, question, request);
        assertThat(first.assistant().candidate()).isEqualTo(kind.equals("chat") ? "비공개수정안" : "비공개초안");
        assertThat(retry.assistant().candidate()).isEqualTo(first.assistant().candidate());

        var row = onlyCall();
        assertThat(row).containsEntry("feature", kind).containsEntry("model", model).containsEntry("effort", effort)
                .containsEntry("status", "completed").containsEntry("input_tokens", 1000)
                .containsEntry("cached_tokens", 200).containsEntry("cache_write_tokens", 100)
                .containsEntry("output_tokens", 50).containsEntry("reasoning_tokens", 40)
                .containsEntry("cost_microusd", cost);
        assertThat(row.get("called_at")).isNotNull();
        assertThat((Long) row.get("duration_ms")).isNotNegative();
        assertThat(log.getAll()).doesNotContain("비공개", "fake-key");
    }

    @Test
    @DisplayName("수정안 형식 오류는 저장 없이 502로 재시도할 수 있고 모호한 구절은 설명만 저장하며 둘 다 미차감이다")
    void retriesInvalidRevision() throws Exception {
        long question = jdbc.sql("""
                WITH s AS (INSERT INTO question_sets (user_id, kind) VALUES (?, 'template') RETURNING id)
                INSERT INTO essay_questions (set_id, prompt, position) SELECT id, '문항', 1 FROM s RETURNING id
                """).param(owner).query(Long.class).single();
        String path = "/api/questions/" + question + "/chat";
        String token = users.bearerFor(owner);
        String request = """
                {"clientId":"retry","kind":"chat","text":"첫 문장만 고쳐 줘","baseText":"첫 글. 다음 글."}
                """;
        body = CHAT.replace("\\\"candidate\\\":\\\"비공개초안\\\"", "\\\"changes\\\":{}");
        mvc.perform(post(path).header("Authorization", token).contentType("application/json").content(request))
                .andExpect(status().isBadGateway()).andExpect(jsonPath("$.error").value("WRITING_CHAT_FAILED"));
        assertThat(jdbc.sql("SELECT count(*) FROM chat_messages WHERE user_id=?")
                .param(owner).query(Long.class).single()).isZero();
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=?")
                .param(owner).query(Long.class).single()).isZero();

        body = CHAT.replace("\\\"candidate\\\":\\\"비공개초안\\\"",
                "\\\"changes\\\":[{\\\"original\\\":\\\"글\\\",\\\"replacement\\\":\\\"내용\\\"}]");
        mvc.perform(post(path).header("Authorization", token).contentType("application/json").content(request))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.text").value(org.hamcrest.Matchers.endsWith("본문에 표시할 수 없는 제안은 뺐어요.")));
        assertThat(jdbc.sql("SELECT coalesce(candidate, '') FROM chat_messages WHERE user_id=? AND role='assistant'")
                .param(owner).query(String.class).single()).isEmpty();
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=?")
                .param(owner).query(Long.class).single()).isZero();
        body = body.replace("글", "첫 글").replace("내용", "첫 문장");
        mvc.perform(post(path).header("Authorization", token).contentType("application/json")
                        .content(request.replace("\"retry\"", "\"again\"")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.assistant.candidate").value("첫 문장. 다음 글."));
    }

    @Test
    @DisplayName("경험 정리의 미완료 응답도 사용량과 원가를 남기고 기존 오류를 반환한다")
    void incomplete() {
        body = """
                {"status":"incomplete","usage":{"input_tokens":90,"output_tokens":10},
                 "incomplete_details":{"reason":"max_output_tokens"},"output":[]}
                """;
        assertChatError(ChatErrorCode.WRITING_CHAT_FAILED);
        assertThat(onlyCall()).containsEntry("feature", "experience").containsEntry("status", "incomplete")
                .containsEntry("cost_microusd", 280L).containsEntry("cached_tokens", null)
                .containsEntry("cache_write_tokens", null).containsEntry("reasoning_tokens", null);
    }

    @ParameterizedTest
    @CsvSource({"504,timeout,WRITING_CHAT_TIMEOUT", "503,failed,WRITING_CHAT_UNAVAILABLE"})
    @DisplayName("사용량이 없는 시간 초과와 서버 오류는 토큰과 원가를 비우고 본문을 남기지 않는다")
    void errors(int httpStatus, String state, ChatErrorCode error, CapturedOutput log) {
        code = httpStatus;
        body = "비공개오류";
        assertChatError(error);
        assertThat(onlyCall()).containsEntry("status", state).containsEntry("cost_microusd", null)
                .containsEntry("input_tokens", null).containsEntry("output_tokens", null)
                .containsEntry("cached_tokens", null).containsEntry("cache_write_tokens", null)
                .containsEntry("reasoning_tokens", null);
        assertThat(log.getAll()).doesNotContain("비공개", "fake-key");
    }

    @Test
    @DisplayName("링크 추출은 실제 호출한 사용자에게만 기록하고 저장본 재사용은 제외한다")
    void link(CapturedOutput log) throws Exception {
        body = POSTING;
        String url = "https://careers.example.com/jobs/usage";
        when(pages.fetch(url)).thenReturn(Jsoup.parse("<main><h2>주요 업무</h2><p>비공개공고 개발</p></main>", url));
        long other = users.create();
        for (long id : List.of(owner, other)) {
            mvc.perform(post("/api/postings/import").header("Authorization", users.bearerFor(id))
                    .contentType("application/json").content("{\"url\":\"" + url + "\"}")).andExpect(status().isOk());
        }
        assertThat(onlyCall()).containsEntry("model", "gpt-5.4-mini-2026-03-17").containsEntry("effort", "none")
                .containsEntry("feature", "posting").containsEntry("status", "completed")
                .containsEntry("cost_microusd", 845L);
        assertThat(jdbc.sql("SELECT count(*) FROM ai_usage WHERE user_id = ?").param(other).query(Long.class).single()).isZero();
        assertThat(log.getAll()).doesNotContain("비공개", "fake-key");
    }

    @Test
    @DisplayName("백그라운드 공고 이미지 추출에서 미완료 응답의 원가를 제출한 계정에 남긴다")
    void image() {
        body = """
                {"status":"incomplete","usage":{"input_tokens":100,"output_tokens":10}}
                """;
        var job = jobs.submitImage(owner, new byte[]{1, 2}, "image/png");
        await().until(() -> jobs.find(owner, job.jobId()).status() == Status.FAILED);
        assertThat(onlyCall()).containsEntry("feature", "posting").containsEntry("status", "incomplete")
                .containsEntry("cost_microusd", 120L);
    }

    @ParameterizedTest
    @CsvSource({"delayed,timeout,POSTING_TIMEOUT", "disconnect,failed,POSTING_MODEL_UNAVAILABLE"})
    @DisplayName("공고 모델 호출 중 본문 수신 시간 초과와 연결 종료를 구분한다")
    void networkFailure(String path, String state, PostingErrorCode error) {
        var endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/" + path);
        var client = new PostingModelClient(json, endpoint, "fake-key", "", 8, responses);
        try {
            long deadline = System.nanoTime() + Duration.ofMillis(500).toNanos();
            assertThatThrownBy(() -> client.classifyText(owner, "비공개공고", deadline))
                    .isInstanceOfSatisfying(CustomException.class, ex -> assertThat(ex.getErrorCode()).isEqualTo(error));
            assertThat(onlyCall()).containsEntry("status", state).containsEntry("feature", "posting")
                    .containsEntry("input_tokens", null).containsEntry("output_tokens", null)
                    .containsEntry("cost_microusd", null);
        } finally {
            if (path.equals("delayed")) RELEASE.countDown();
        }
    }

    @ParameterizedTest
    @CsvSource({"gpt-6.1-terra,1085", "unpriced,"})
    @DisplayName("지정한 모델의 단가를 적용하고 미등록 모델이면 토큰을 보존하고 원가만 비운다")
    void configuredModel(String model, Long cost) {
        configuredReply(model);
        assertThat(onlyCall()).containsEntry("model", model).containsEntry("feature", "experience")
                .containsEntry("input_tokens", 1000).containsEntry("cost_microusd", cost);
    }

    private void configuredReply(String model) {
        var endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/responses");
        var client = new OpenAiChatModel(json, endpoint, "fake-key", model, "", responses);
        var reply = client.reply(new ChatPrompt(owner, "experience", "{}", "비공개질문", List.of()));
        assertThat(reply.reply()).isEqualTo("비공개답변");
    }

    @ParameterizedTest
    @CsvSource({
            "gpt-6.3-astra,272000,2176680", "gpt-6.3-astra,272001,4352376",
            "gpt-6.2-sol,272000,544170", "gpt-6.2-sol,272001,1088094",
            "gpt-6.1-terra,272000,272085", "gpt-6.1-terra,272001,544047",
            "gpt-5.4-mini-2026-03-17,272001,204091"
    })
    @DisplayName("GPT-6만 입력 27만 2천 토큰 초과 시 캐시 읽기와 쓰기를 포함한 전체 요청에 장문 단가를 적용한다")
    void longContext(String model, int input, long expected) {
        body = CHAT.replace("1000", Integer.toString(input));
        configuredReply(model);
        assertThat(onlyCall()).containsEntry("cost_microusd", expected);
    }

    @Test
    @DisplayName("캐시 정보가 없는 Sol의 입력 30만 토큰과 출력 50토큰에도 장문 단가를 적용한다")
    void longContextWithoutCache() {
        body = """
                {"status":"incomplete","usage":{"input_tokens":300000,"output_tokens":50}}
                """;
        assertChatError(ChatErrorCode.WRITING_CHAT_FAILED);
        assertThat(onlyCall()).containsEntry("cost_microusd", 1200750L);
    }

    @Test
    @DisplayName("캐시 쓰기 단가가 빠진 모델은 쓰기 토큰이 없어도 사용량을 남기고 원가만 비운다")
    void missingWritePrice() {
        body = CHAT.replace(",\"cache_write_tokens\":100", "");
        configuredReply("partial");
        assertThat(onlyCall()).containsEntry("input_tokens", 1000).containsEntry("cached_tokens", 200)
                .containsEntry("output_tokens", 50).containsEntry("cache_write_tokens", null)
                .containsEntry("cost_microusd", null);
    }

    @Test
    @DisplayName("사용량 테이블이 잠긴 동안에도 공고 이미지 추출은 완료되고 잠금 해제 후 사용량이 저장된다")
    void postingDoesNotWaitForUsage() throws Exception {
        body = POSTING;
        try (var lock = dataSource.getConnection(); var sql = lock.createStatement()) {
            lock.setAutoCommit(false);
            sql.execute("LOCK TABLE ai_usage IN SHARE MODE");
            var job = jobs.submitImage(owner, new byte[]{1, 2}, "image/png");
            await().atMost(Duration.ofSeconds(4)).until(() ->
                    jobs.find(owner, job.jobId()).status() == Status.COMPLETED
                    && usageInsertWaiting());
            assertThat(jobs.find(owner, job.jobId()).result().company()).isEqualTo("비공개회사");
            lock.rollback();
        }
        assertThat(onlyCall()).containsEntry("status", "completed").containsEntry("cost_microusd", 845L);
    }

    private boolean usageInsertWaiting() {
        return jdbc.sql("SELECT EXISTS (SELECT FROM pg_locks WHERE relation = 'ai_usage'::regclass AND NOT granted)")
                .query(Boolean.class).single();
    }

    @Test
    @DisplayName("사용량 대기열이 가득 차도 응답을 반환하고 이미 접수한 기록은 처리한다")
    void queueFull(CapturedOutput log) throws Exception {
        try (var lock = dataSource.getConnection(); var sql = lock.createStatement()) {
            lock.setAutoCommit(false);
            sql.execute("LOCK TABLE ai_usage IN SHARE MODE");
            var usage = json.readTree(CHAT).path("usage");
            Runnable record = () -> recorder.record(owner, "chat", "gpt-6.2-sol", "medium", "completed",
                    OffsetDateTime.now(), 1L, usage);
            record.run();
            await().atMost(Duration.ofSeconds(3)).until(this::usageInsertWaiting);
            for (int i = 0; i < OpenAiUsageRecorder.QUEUE_CAPACITY; i++) {
                record.run();
            }
            configuredReply("gpt-6.2-sol");
            assertThat(log.getAll()).contains("WARN", "RejectedExecutionException").doesNotContain("비공개", "fake-key");
            lock.rollback();
        }
        await().until(() -> jdbc.sql("SELECT count(*) FROM ai_usage WHERE user_id = ?")
                .param(owner).query(Integer.class).single() == OpenAiUsageRecorder.QUEUE_CAPACITY + 1);
    }

    @Test
    @DisplayName("저장 잠금이 계속되면 경고 후 다음 사용량을 처리한다")
    void lockTimeout(CapturedOutput log) throws Exception {
        try (var lock = dataSource.getConnection(); var sql = lock.createStatement()) {
            lock.setAutoCommit(false);
            sql.execute("LOCK TABLE ai_usage IN SHARE MODE");
            var reply = new FutureTask<>(() -> sender.send(owner, null, EXPERIENCE));
            Thread.ofPlatform().start(reply);
            assertThat(reply.get(4, TimeUnit.SECONDS).assistant().text()).isEqualTo("비공개답변");
            await().atMost(Duration.ofSeconds(5)).until(() -> log.getAll().contains("사용량을 기록하지 못했습니다"));
            lock.rollback();
        }
        configuredReply("gpt-6.1-terra");
        assertThat(onlyCall()).containsEntry("model", "gpt-6.1-terra");
    }

    @Test
    @DisplayName("모델 응답 전에 계정을 삭제해도 사용자 번호를 비워 사용량과 원가를 보존한다")
    void accountDeletedDuringRequest() {
        beforeResponse = () -> jdbc.sql("DELETE FROM users WHERE id = ?").param(owner).update();
        assertChatError(ChatErrorCode.CHAT_NOT_FOUND);
        await().atMost(Duration.ofSeconds(3)).untilAsserted(() ->
                assertThat(jdbc.sql("SELECT * FROM ai_usage WHERE user_id IS NULL").query().listOfRows())
                        .singleElement().satisfies(row -> assertThat(row).containsEntry("feature", "experience")
                                .containsEntry("status", "completed").containsEntry("cost_microusd", 2170L)));
    }

    @Test
    @DisplayName("외부에서 응답 대기 스레드를 중단하면 인터럽트를 복원하고 시간 초과와 구분해 실패로 기록한다")
    void interruptedCall() throws Exception {
        var received = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        beforeResponse = () -> {
            received.countDown();
            try {
                release.await(10, TimeUnit.SECONDS);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
            }
        };
        var task = new FutureTask<>(() -> {
            assertThatThrownBy(() -> configuredReply("gpt-6.2-sol"))
                    .isInstanceOfSatisfying(CustomException.class,
                            ex -> assertThat(ex.getErrorCode()).isEqualTo(ChatErrorCode.WRITING_CHAT_UNAVAILABLE));
            return Thread.currentThread().isInterrupted();
        });
        var waiting = Thread.ofPlatform().start(task);
        try {
            assertThat(received.await(3, TimeUnit.SECONDS)).isTrue();
            waiting.interrupt();
            assertThat(task.get(3, TimeUnit.SECONDS)).isTrue();
        } finally {
            release.countDown();
        }
        assertThat(onlyCall()).containsEntry("status", "failed").containsEntry("cost_microusd", null);
    }

    @Test
    @DisplayName("사용량 저장이 실패해도 답변은 그대로 보내고 본문과 예외 메시지 없이 경고한다")
    void storageFailure(CapturedOutput log) {
        jdbc.sql("ALTER TABLE ai_usage ADD CONSTRAINT reject_test_call CHECK (user_id <> " + owner + ")").update();
        try {
            assertThat(sender.send(owner, null, EXPERIENCE).assistant().text()).isEqualTo("비공개답변");
            await().untilAsserted(() -> assertThat(log.getAll()).contains("WARN", "사용량을 기록하지 못했습니다"));
            assertThat(log.getAll()).doesNotContain("비공개", "fake-key", "reject_test_call");
        } finally {
            jdbc.sql("ALTER TABLE ai_usage DROP CONSTRAINT reject_test_call").update();
        }
    }

    private void assertChatError(ChatErrorCode error) {
        assertThatThrownBy(() -> sender.send(owner, null, EXPERIENCE))
                .isInstanceOfSatisfying(CustomException.class, ex -> assertThat(ex.getErrorCode()).isEqualTo(error));
    }

    private Map<String, Object> onlyCall() {
        var rows = await().pollInterval(Duration.ofMillis(20)).atMost(Duration.ofSeconds(3)).until(
                () -> jdbc.sql("SELECT * FROM ai_usage WHERE user_id = ?").param(owner).query().listOfRows(),
                result -> !result.isEmpty());
        assertThat(rows).hasSize(1);
        assertThat(rows.toString()).doesNotContain("비공개", "fake-key");
        return rows.getFirst();
    }
}
