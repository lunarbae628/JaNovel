package com.janovel.domain.device;

import com.janovel.TestUsers;
import com.janovel.global.jobs.OperationLeases;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.device.relay.DeviceRelay;
import java.time.Duration;
import java.util.concurrent.Executors;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import static org.assertj.core.api.Assertions.*;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
@TestPropertySource(properties = {"janovel.device.max-polls=1", "janovel.device.max-waiting=1",
        "janovel.device.poll-wait=PT2S", "janovel.device.reply-wait=PT2S",
        "spring.datasource.hikari.maximum-pool-size=3", "spring.datasource.hikari.connection-timeout=1500"})
class DeviceCapacityTests extends DeviceFlowSupport {
    @Autowired DeviceRelay relay;
    @Autowired OperationLeases leases;
    @Autowired DataSource database;

    @Test
    @DisplayName("DB 연결이 하나만 남아도 기기 토큰과 클라이언트를 검증하고 요청을 가져온다")
    void authenticatesWithOneFreeConnection() throws Exception {
        long user = users.create();
        var device = connected(user);
        var id = relay.enqueue(user, "codex", "{}");
        try (var first = database.getConnection(); var second = database.getConnection()) {
            poll(device).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id.toString()));
        }
    }

    @Test
    @DisplayName("폴링 자리가 없으면 즉시 재시도 시간을 알리되 대기 중인 요청은 가져간다")
    void fallbackPoll() throws Exception {
        long a = users.create(), b = users.create();
        var first = connect(a);
        var second = connect(b);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var waiting = pool.submit(() -> poll(first));
            waitOnline(a);
            long start = System.nanoTime();
            poll(second).andExpect(status().isNoContent()).andExpect(header().string("Retry-After", "5"));
            assertThat(System.nanoTime() - start).isLessThan(500_000_000);
            var id = relay.enqueue(b, "codex", "{}");
            poll(second).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id.toString()));
            waiting.get().andExpect(status().isNoContent());
        }
    }

    @Test
    @DisplayName("원 요청이 자료를 준비할 때 같은 키 재전송이 마지막 답 대기 자리를 빼앗지 않는다")
    void reservedBeforePreparingMaterials() throws Exception {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor();
             var first = relay.acquireRequest(leases, "same")) {
            var duplicate = pool.submit(() -> assertError(() -> {
                try (var ignored = relay.acquireRequest(leases, "same")) {
                    // 마지막 한 자리는 자료를 준비 중인 첫 요청이 갖고 있어야 한다.
                }
            }, "AI_BUSY"));
            duplicate.get(1, java.util.concurrent.TimeUnit.SECONDS);
        }
    }

    private void ask(long user) {
        try (var request = relay.acquireRequest(leases, "test:" + user)) {
            relay.ask(user, "codex", "{}");
        }
    }

    @Test
    @DisplayName("답 대기 자리가 없으면 행을 만들지 않고 앞 요청의 종료 뒤에만 받는다")
    void waitingLimit() throws Exception {
        long a = users.create(), b = users.create();
        connected(a);
        connected(b);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> assertError(() -> ask(a), "DEVICE_TIMEOUT"));
            await().atMost(Duration.ofSeconds(1)).until(() -> pending(a) == 1);
            assertError(() -> ask(b), "AI_BUSY");
            assertThat(pending(b)).isZero();
            first.get();
            assertError(() -> ask(b), "DEVICE_TIMEOUT");
        }
    }

    @Test
    @DisplayName("폴링과 답 대기 한도 합이 100을 넘거나 음수면 시작하지 않는다")
    void validatesLimits(@Autowired PlatformTransactionManager manager) {
        for (int limit : new int[]{61, -1, Integer.MAX_VALUE}) {
            assertThatIllegalArgumentException().isThrownBy(() ->
                    new DeviceRelay(jdbc, manager, json, Duration.ofSeconds(25), Duration.ofSeconds(80), limit, 40));
        }
    }

    @Test
    @DisplayName("같은 요청 키의 재전송도 서버의 기기 답 대기 한도를 넘지 않는다")
    void duplicateLimit() throws Exception {
        long user = users.create();
        connected(user);
        var request = post("/api/experience-chat")
                .header("Authorization", users.bearerFor(user)).contentType("application/json")
                .content("""
                        {"clientId":"retry","text":"경험","responder":"codex"}
                        """);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> mvc.perform(request));
            await().atMost(Duration.ofSeconds(1)).until(() -> pending(user) == 1);
            mvc.perform(request).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.error").value("AI_BUSY"));
            first.get().andExpect(status().isGatewayTimeout());
        }
    }
}
