package com.janovel.load;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.client.ChatModel;
import com.janovel.domain.chat.client.ModelReply;
import com.janovel.domain.device.DeviceFlowSupport;
import com.zaxxer.hikari.HikariDataSource;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.tomcat.TomcatWebServer;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Tag("device-load")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "spring.datasource.hikari.maximum-pool-size=12")
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class DeviceLoadTests extends DeviceFlowSupport {
    @MockitoBean ChatModel model;
    @Autowired WebServerApplicationContext context;
    @Autowired HikariDataSource database;
    private HttpClient http;
    private String base;
    private record Writer(String bearer, String chat, String draft) {}
    private record Sample(long micros, int status) {}

    @Test
    @DisplayName("기기 수와 답 대기 수에 따른 자동 저장과 JaNovel AI 응답 시간을 측정한다")
    void load() throws Exception {
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(call -> {
            Thread.sleep(1000);
            return new ModelReply("답변", "", List.of());
        });
        base = "http://127.0.0.1:" + context.getWebServer().getPort();
        try (var workers = Executors.newVirtualThreadPerTaskExecutor();
             var client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build()) {
            http = client;
            var devices = new ArrayList<String>();
            var senders = new ArrayList<Writer>();
            for (int i = 0; i < 600; i++) {
                long user = users.create();
                devices.add("Bearer " + connect(user).access());
                if (i < 41) senders.add(writer(user));
            }
            long baseline = measure(workers, "A0", 0);
            try {
                var polls = new ArrayList<Future<?>>();
                for (int count : new int[]{50, 100, 150, 300, 600}) {
                    for (String token : devices.subList(polls.size(), count)) {
                        polls.add(workers.submit(() -> pollLoop(token)));
                    }
                    waitForDevices(count);
                    measure(workers, "A" + count, baseline);
                    for (var poll : polls) if (poll.isDone()) poll.get();
                }
                // HTTP 연결을 끊어도 서버에서 대기 중인 폴링은 25초 뒤에야 끝난다.
                polls.forEach(p -> p.cancel(true));
                Thread.sleep(26000);
                polls.clear();
                for (String token : devices.subList(0, 150)) {
                    polls.add(workers.submit(() -> pollLoop(token)));
                }
                waitForDevices(150);
                var replies = new ArrayList<Future<?>>();
                for (Writer w : senders.subList(0, 40)) {
                    replies.add(workers.submit(() -> {
                        for (int i = 0; i < 2; i++) assertThat(chat(w, "codex").statusCode()).isEqualTo(200);
                        return null;
                    }));
                }
                await().atMost(Duration.ofSeconds(15)).until(() ->
                        jdbc.sql("SELECT count(*) FROM device_requests").query(Integer.class).single() == 40);
                var busy = chat(senders.get(40), "codex");
                assertThat(busy.statusCode()).isEqualTo(503);
                assertThat(json.readTree(busy.body()).get("error").asString()).isEqualTo("AI_BUSY");
                System.out.println("DEVICE_LOAD 41번째 요청 HTTP 503 AI_BUSY");
                measure(workers, "B150", baseline);
                for (var reply : replies) reply.get();
                for (var poll : polls) if (poll.isDone()) poll.get();
            } finally {
                workers.shutdownNow();
            }
        }
    }

    private void waitForDevices(int count) {
        await().atMost(Duration.ofSeconds(15)).until(() -> jdbc.sql("""
                SELECT count(*) FROM device_connections WHERE last_polled_at > now() - interval '26 seconds'
                """).query(Integer.class).single() == count);
    }

    private Void pollLoop(String token) throws Exception {
        while (!Thread.currentThread().isInterrupted()) {
            var response = request(token, REQUESTS, "GET", null);
            if (response.statusCode() == 204) {
                Thread.sleep(response.headers().firstValueAsLong("Retry-After").orElse(0) * 1000);
            } else {
                assertThat(response.statusCode()).isEqualTo(200);
                String id = json.readTree(response.body()).get("id").asString();
                Thread.sleep(30000);
                var reply = request(token, REQUESTS + "/" + id + "/reply", "POST",
                        Map.of("reply", "답변", "changes", List.of(), "experienceCandidates", List.of()));
                assertThat(reply.statusCode()).isEqualTo(204);
            }
        }
        return null;
    }

    private Writer writer(long user) throws Exception {
        String bearer = users.bearerFor(user);
        var app = body(mvc.perform(post("/api/applications").header("Authorization", bearer)
                .contentType("application/json").content("""
                        {"company":"시험 기업","role":"개발","questions":[{"prompt":"지원 동기","limit":700}]}
                        """)).andExpect(status().isCreated()).andReturn());
        long question = app.at("/questions/0/id").asLong();
        long version = jdbc.sql("INSERT INTO writing_versions(question_id, name, position) VALUES (?, '버전', 14) RETURNING id")
                .param(question).query(Long.class).single();
        return new Writer(bearer, "/api/questions/" + question + "/chat", "/api/versions/" + version + "/draft");
    }

    private HttpResponse<String> chat(Writer w, String responder) throws Exception {
        return request(w.bearer, w.chat, "POST", Map.of("clientId", UUID.randomUUID().toString(),
                "kind", "chat", "text", "검토해 줘", "baseText", "작성 중인 글", "responder", responder));
    }

    private HttpResponse<String> request(String token, String path, String method, Object body) throws Exception {
        var req = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(88))
                .header("Authorization", token).header("Content-Type", "application/json")
                .method(method, body == null ? HttpRequest.BodyPublishers.noBody() :
                        HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body))).build();
        return http.send(req, HttpResponse.BodyHandlers.ofString());
    }

    private long measure(ExecutorService pool, String phase, long baseline) throws Exception {
        var writers = new ArrayList<Writer>();
        for (int i = 0; i < 12; i++) writers.add(writer(users.create()));
        var drafts = new ArrayList<Future<Sample>>();
        var chats = new ArrayList<Future<Sample>>();
        var tomcat = (TomcatWebServer) context.getWebServer();
        var endpoint = (org.apache.tomcat.util.threads.ThreadPoolExecutor) tomcat.getTomcat().getConnector()
                .getProtocolHandler().getExecutor();
        int busy = 0, active = 0, queued = 0;
        long transactions = transactions();
        System.out.println("DEVICE_LOAD 시작 " + phase);
        long start = System.nanoTime();
        for (int n = 0; n < 300; n++) {
            TimeUnit.NANOSECONDS.sleep(start + n * 200_000_000L - System.nanoTime());
            var w = writers.get(n % writers.size());
            int revision = n / writers.size();
            drafts.add(pool.submit(() -> time(() -> request(w.bearer, w.draft, "PUT",
                    Map.of("body", "작성 중인 글 " + revision, "revision", revision)))));
            if (n % 5 == 0) chats.add(pool.submit(() -> time(() -> chat(w, "janovel"))));
            busy = Math.max(busy, endpoint.getActiveCount());
            active = Math.max(active, database.getHikariPoolMXBean().getActiveConnections());
            queued = Math.max(queued, database.getHikariPoolMXBean().getThreadsAwaitingConnection());
        }
        long save = report(phase, "자동 저장", drafts);
        long chat = report(phase, "일반 채팅", chats);
        System.out.printf("DEVICE_LOAD %s Tomcat=%d Hikari=%d 대기=%d DB트랜잭션/초=%.1f%n",
                phase, busy, active, queued, (transactions() - transactions) / 60.0);
        if (!phase.equals("A300") && !phase.equals("A600")) {
            assertThat(save).isLessThanOrEqualTo(500000L);
            if (baseline > 0) assertThat(chat).isLessThanOrEqualTo(baseline + 1000000L);
        }
        return chat;
    }

    private long transactions() {
        return jdbc.sql("SELECT xact_commit + xact_rollback FROM pg_stat_database WHERE datname = current_database()")
                .query(Long.class).single();
    }

    private Sample time(Callable<HttpResponse<String>> action) {
        long start = System.nanoTime();
        int status;
        try {
            status = action.call().statusCode();
        } catch (Exception error) {
            status = -1;
        }
        return new Sample((System.nanoTime() - start) / 1000, status);
    }

    private long report(String phase, String name, List<Future<Sample>> requests) throws Exception {
        var samples = new ArrayList<Sample>();
        for (var result : requests) samples.add(result.get());
        long[] times = samples.stream().mapToLong(Sample::micros).sorted().toArray();
        var errors = samples.stream().filter(s -> s.status != 200).map(Sample::status).toList();
        long p95 = times[(int) Math.ceil(times.length * 0.95) - 1];
        System.out.printf("DEVICE_LOAD %s %s n=%d p50=%.2f p95=%.2f 최대=%.2f ms 오류=%d%n",
                phase, name, times.length, times[times.length / 2 - 1] / 1000.0, p95 / 1000.0,
                times[times.length - 1] / 1000.0, errors.size());
        assertThat(errors).isEmpty();
        return p95;
    }
}
