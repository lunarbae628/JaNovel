package com.janovel.domain.chat.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.app.AiSlots;
import com.janovel.domain.chat.client.ChatModel;
import com.janovel.domain.chat.client.ModelReply;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.global.jobs.OperationLeases;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/** 마감 피크를 실제 시간의 1/10로 줄여 재현한다. 고른 피크는 응답 10초를 1초로, 1분을 6초로, 대기 15초를 1.5초로 본다. */
@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestPropertySource(properties = "janovel.ai.concurrency.wait=PT1.5S")
class ChatConcurrencyTests {

    private static final int USERS = 100;
    private static final String BODY = "{\"clientId\":\"peak\",\"text\":\"경험을 정리해 주세요\"}";

    @LocalServerPort
    int port;

    @Autowired
    TestUsers users;

    @Autowired
    JdbcClient jdbc;

    @MockitoBean
    ChatModel model;

    final List<Long> userIds = new ArrayList<>();
    final AtomicInteger calling = new AtomicInteger();
    final AtomicInteger mostCalling = new AtomicInteger();
    final HttpClient http = HttpClient.newBuilder().executor(Executors.newVirtualThreadPerTaskExecutor()).build();

    record Result(long userId, int status, String body, long millis) {}

    @BeforeEach
    void slowModel() {
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(invocation -> {
            mostCalling.accumulateAndGet(calling.incrementAndGet(), Math::max);
            try {
                Thread.sleep(1_000);
                return new ModelReply("정리했어요.", "", List.of());
            } finally {
                calling.decrementAndGet();
            }
        });
    }

    @AfterEach
    void removeUsers() {
        userIds.forEach(id -> jdbc.sql("DELETE FROM users WHERE id = ?").param(id).update());
        jdbc.sql("DELETE FROM operation_leases").update();
    }

    @Test
    @DisplayName("고른 피크에서 모든 자리가 차면 실제 대기도 15초의 1/10으로 줄어든다")
    void steadyPeakScalesSlotWait(@Autowired AiSlots slots) {
        var held = new ArrayList<OperationLeases.Lease>();
        try {
            for (int i = 0; i < 16; i++) held.add(slots.acquire());
            long start = System.nanoTime();
            assertThatThrownBy(slots::acquire).isInstanceOfSatisfying(CustomException.class,
                    error -> assertThat(error.getErrorCode()).isEqualTo(ChatErrorCode.AI_BUSY));
            assertThat(Duration.ofNanos(System.nanoTime() - start))
                    .isBetween(Duration.ofMillis(1500), Duration.ofSeconds(3));
        } finally {
            held.forEach(OperationLeases.Lease::close);
        }
    }

    @Test
    @DisplayName("1분에 100건이 고르게 오는 마감 피크를 1/10 시간으로 재현하면 실패가 없다")
    void steadyPeakHasNoFailures() throws Exception {
        var results = sendAll(60);
        report("고른 피크", results);
        assertThat(results).allSatisfy(result -> assertThat(result.status()).isEqualTo(200));
        assertThat(mostCalling.get()).isLessThanOrEqualTo(16);
    }

    @Nested
    @TestPropertySource(properties = "janovel.ai.concurrency.wait=PT1S")
    class Burst {

        @Test
        @DisplayName("100건이 한꺼번에 오면 일부는 AI_BUSY로 실패하되 다른 오류는 없고 실패한 사용자의 횟수는 그대로다")
        void burstFailsOnlyAsBusy() throws Exception {
            var results = sendAll(0);
            report("한꺼번에", results);
            assertThat(results).allSatisfy(result -> assertThat(result.status()).isIn(200, 503));
            assertThat(results.stream().filter(result -> result.status() == 503))
                    .isNotEmpty()
                    .allSatisfy(result -> {
                        assertThat(result.body()).contains("\"AI_BUSY\"");
                        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id = ?")
                                .param(result.userId()).query(Long.class).single()).isZero();
                    });
            assertThat(mostCalling.get()).isLessThanOrEqualTo(16);
        }
    }

    private List<Result> sendAll(long gapMillis) throws Exception {
        for (int i = 0; i < USERS; i++) {
            userIds.add(users.create());
        }
        var requests = new ArrayList<CompletableFuture<Result>>();
        for (long userId : userIds) {
            var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/experience-chat"))
                    .timeout(Duration.ofSeconds(80)).header("Authorization", users.bearerFor(userId))
                    .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(BODY)).build();
            long start = System.nanoTime();
            requests.add(http.sendAsync(request, HttpResponse.BodyHandlers.ofString()).thenApply(response ->
                    new Result(userId, response.statusCode(), response.body(), (System.nanoTime() - start) / 1_000_000)));
            if (gapMillis > 0) Thread.sleep(gapMillis);
        }
        CompletableFuture.allOf(requests.toArray(CompletableFuture[]::new)).get();
        return requests.stream().map(CompletableFuture::join).toList();
    }

    private void report(String name, List<Result> results) {
        var millis = results.stream().mapToLong(Result::millis).sorted().toArray();
        long ok = results.stream().filter(result -> result.status() == 200).count();
        System.out.printf("[부하 시험] %s: 성공 %d, 실패 %d, 응답 중앙값 %dms, 최대 %dms, 동시 모델 호출 최대 %d%n",
                name, ok, results.size() - ok, millis[millis.length / 2], millis[millis.length - 1], mostCalling.get());
    }
}
