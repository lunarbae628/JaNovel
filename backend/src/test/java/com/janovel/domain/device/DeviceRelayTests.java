package com.janovel.domain.device;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.device.auth.DeviceCaller;
import com.janovel.domain.device.relay.DeviceRelay;
import com.janovel.global.exception.CustomException;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
@TestPropertySource(properties = {"janovel.device.poll-wait=PT1S", "janovel.device.reply-wait=PT2S"})
class DeviceRelayTests extends DeviceFlowSupport {
    @Autowired DeviceRelay relay;

    @Test
    @DisplayName("요청이 없으면 기다린 뒤 204를 반환하고 기기를 온라인으로 표시한다")
    void emptyPoll() throws Exception {
        long user = users.create();
        var token = connect(user);
        long start = System.nanoTime();
        poll(token).andExpect(status().isNoContent()).andExpect(header().doesNotExist("Retry-After"));
        assertThat(System.nanoTime() - start).isGreaterThanOrEqualTo(1_000_000_000L);
        online(user, true);
    }

    @Test
    @DisplayName("대기하던 두 폴링 중 하나만 새 요청을 받는다")
    void competingPolls() throws Exception {
        long user = users.create();
        var token = connect(user);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = pool.submit(() -> poll(token).andReturn());
            var b = pool.submit(() -> poll(token).andReturn());
            waitOnline(user);
            var id = relay.enqueue(user, "codex", "{\"test\":1}");
            var results = java.util.List.of(a.get(), b.get());
            assertThat(results).extracting(r -> r.getResponse().getStatus()).containsExactlyInAnyOrder(200, 204);
            var result = body(results.stream().filter(r -> r.getResponse().getStatus() == 200).findFirst().orElseThrow());
            assertThat(result.get("id").asString()).isEqualTo(id.toString());
            assertThat(result.at("/payload/test").asInt()).isOne();
        }
    }

    @Test
    @DisplayName("다른 기기의 답과 중복 답을 거절하고 정상 답만 전달한 뒤 행을 지운다")
    void onlyOwnerCanAnswerOnce() throws Exception {
        long user = users.create();
        var token = connected(user);
        var id = claim(user, token);
        answer(connect(users.create()), id, "reply", "{}").andExpect(status().isNotFound());
        answer(token, id, "reply", "{\"reply\":\"완료\"}").andExpect(status().isNoContent());
        answer(token, id, "fail", "{\"reason\":\"늦음\"}").andExpect(status().isNotFound());
        var result = relay.await(id);
        assertThat(result.failed()).isFalse();
        assertThat(json.readTree(result.body()).get("reply").asString()).isEqualTo("완료");
        assertThat(pending(user)).isZero();
    }

    @Test
    @DisplayName("다른 기기의 잘못된 답과 빈 실패 사유를 거절하고 올바른 실패 사유를 전달한다")
    void validatesPayload() throws Exception {
        long user = users.create();
        var token = connected(user);
        var id = claim(user, token);
        answer(connect(users.create()), id, "reply", "[]").andExpect(status().isNotFound());
        for (String reason : new String[]{" ", "a\0", "a".repeat(2001)}) {
            answer(token, id, "fail", json.writeValueAsString(java.util.Map.of("reason", reason))).andExpect(status().isBadRequest());
        }
        answer(token, id, "fail", "{\"reason\":\"거절\"}").andExpect(status().isNoContent());
        var result = relay.await(id);
        assertThat(result.failed()).isTrue();
        assertThat(result.body()).isEqualTo("거절");
    }

    @Test
    @DisplayName("기기가 답하지 않으면 504로 종료하고 늦은 답을 버린 뒤 새 요청을 받는다")
    void timeoutReleasesSlot() throws Exception {
        long user = users.create();
        var token = connected(user);
        var id = claim(user, token);
        assertThatThrownBy(() -> relay.await(id)).isInstanceOfSatisfying(CustomException.class, e -> {
            assertThat(e.getErrorCode().getCode()).isEqualTo("DEVICE_TIMEOUT");
            assertThat(e.getErrorCode().getStatus().value()).isEqualTo(504);
        });
        answer(token, id, "reply", "{}").andExpect(status().isNotFound());
        assertThat(relay.enqueue(user, "codex", "{}")).isNotNull();
    }

    @Test
    @DisplayName("연결이 없으면 503이고 처리 중에는 409이며 폴링 시각이 오래돼도 온라인이다")
    void busyAndOffline() throws Exception {
        long user = users.create();
        assertError(() -> relay.enqueue(user, "codex", "{}"), "DEVICE_NOT_CONNECTED");
        var token = connected(user);
        claim(user, token);
        jdbc.sql("UPDATE device_connections SET last_polled_at = now() - interval '1 minute' WHERE user_id = ?").param(user).update();
        online(user, true);
        assertError(() -> relay.enqueue(user, "codex", "{}"), "DEVICE_BUSY");
    }

    @Test
    @DisplayName("연결 해제와 재승인 시 기존 기기에 보낸 자료를 지우고 대기 중인 요청을 종료한다")
    void disconnectDuringRequest() throws Exception {
        long user = users.create();
        var token = connected(user);
        var id = claim(user, token);
        mvc.perform(delete(CONNECTIONS + "/codex").header("Authorization", users.bearerFor(user))).andExpect(status().isNoContent());
        assertError(() -> relay.await(id), "DEVICE_NOT_CONNECTED");
        connected(user);
        var unclaimed = relay.enqueue(user, "codex", "{}");
        connect(user);
        assertError(() -> relay.await(unclaimed), "DEVICE_NOT_CONNECTED");
    }

    private UUID claim(long user, Connection token) throws Exception {
        var id = relay.enqueue(user, "codex", "{}");
        poll(token).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id.toString()));
        return id;
    }

    private void online(long user, boolean value) throws Exception {
        mvc.perform(get(CONNECTIONS).header("Authorization", users.bearerFor(user)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].online").value(value));
    }

    private ResultActions answer(Connection token, UUID id, String action, String value) throws Exception {
        return mvc.perform(post(REQUESTS + "/" + id + "/" + action)
                .header("Authorization", "Bearer " + token.access()).contentType("application/json").content(value));
    }

    @Test
    @DisplayName("해제 중인 인가 행이 잠겨 있으면 폴링이 선점하지 않고 종료한다")
    void revocationRace(@Autowired PlatformTransactionManager manager) throws Exception {
        long user = users.create();
        connected(user);
        relay.enqueue(user, "codex", "{}");
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            new TransactionTemplate(manager).executeWithoutResult(tx -> {
                var auth = jdbc.sql("""
                        SELECT a.id FROM oauth2_authorization a JOIN device_connections d ON a.id = d.authorization_id
                        WHERE d.user_id = ? FOR UPDATE OF a
                        """).param(user).query(String.class).single();
                var poll = pool.submit(() -> relay.claim(new DeviceCaller(user, auth, "codex")));
                assertThatCode(() -> assertThat(poll.get(2, TimeUnit.SECONDS).task()).isEmpty())
                        .doesNotThrowAnyException();
            });
        }
    }
}
