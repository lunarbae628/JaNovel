package com.janovel.domain.device.relay;

import com.janovel.domain.chat.client.ChatReplyFormat;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.domain.device.auth.DeviceCaller;
import com.janovel.global.exception.CustomException;
import com.janovel.global.jobs.OperationLeases;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import static com.janovel.domain.device.exception.DeviceErrorCode.*;

@Service
@ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "true")
public class DeviceRelay {
    public record DeviceAnswer(boolean failed, String body) {}
    @Schema(description = "요청별 식별자와 Codex에 보낼 작업 자료")
    public record DeviceTask(UUID id, JsonNode payload) {}
    public record Poll(Optional<DeviceTask> task, boolean holdUnavailable) {}

    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Duration pollWait;
    private final Duration replyWait;
    private final Semaphore polls;
    private final Semaphore waiting;

    public DeviceRelay(JdbcClient jdbc, PlatformTransactionManager manager, JsonMapper json,
                       @Value("${janovel.device.poll-wait:PT25S}") Duration pollWait,
                       @Value("${janovel.device.reply-wait:PT80S}") Duration replyWait,
                       @Value("${janovel.device.max-polls:60}") int maxPolls,
                       @Value("${janovel.device.max-waiting:40}") int maxWaiting) {
        if (maxPolls < 0 || maxWaiting < 0 || (long) maxPolls + maxWaiting > 100) {
            throw new IllegalArgumentException("기기 대기 한도는 각각 0 이상이며 합이 100 이하여야 합니다.");
        }
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(manager);
        this.json = json;
        this.pollWait = pollWait;
        this.replyWait = replyWait;
        this.polls = new Semaphore(maxPolls);
        this.waiting = new Semaphore(maxWaiting);
    }

    // 원 요청이 자료를 모으는 동안 같은 키의 재전송이 마지막 자리를 가져가지 않도록 먼저 확보한다.
    public OperationLeases.Lease acquireRequest(OperationLeases leases, String key) {
        if (!waiting.tryAcquire()) throw new CustomException(ChatErrorCode.AI_BUSY);
        try {
            var lease = leases.acquire(key, 1, Duration.ofSeconds(88), ChatErrorCode.AI_BUSY);
            return new OperationLeases.Lease(lease.waited(), () -> {
                try {
                    lease.close();
                } finally {
                    waiting.release();
                }
            });
        } catch (RuntimeException error) {
            waiting.release();
            throw error;
        }
    }

    public DeviceAnswer ask(long userId, String agent, String payload) {
        return await(enqueue(userId, agent, payload));
    }

    public UUID enqueue(long userId, String agent, String payload) {
        return transactions.execute(status -> {
            // 재승인·해제와 같은 순서로 잠근다. 다른 슬롯에서 끊긴 연결의 대기 자료를 새 PC에 넘기지 않는다.
            jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")
                    .param("device:" + userId + ":" + agent).query((rs, i) -> 1).single();
            jdbc.sql("DELETE FROM device_requests WHERE user_id = ? AND agent = ? AND expires_at <= now()")
                    .params(userId, agent).update();
            if (jdbc.sql("SELECT EXISTS(SELECT 1 FROM device_requests WHERE user_id = ? AND agent = ?)")
                    .params(userId, agent).query(Boolean.class).single()) throw new CustomException(DEVICE_BUSY);
            return jdbc.sql("""
                    INSERT INTO device_requests(id, user_id, agent, payload, expires_at)
                    SELECT ?, d.user_id, d.agent, ?, now() + ? * interval '1 millisecond'
                    FROM device_connections d JOIN oauth2_authorization a ON a.id = d.authorization_id
                    WHERE d.user_id = ? AND d.agent = ? AND d.last_polled_at > now() - interval '35 seconds'
                      AND a.refresh_token_expires_at > now()
                    RETURNING id
                    """).params(UUID.randomUUID(), payload, replyWait.plusSeconds(5).toMillis(), userId, agent)
                    .query(UUID.class).optional().orElseThrow(() -> new CustomException(DEVICE_NOT_CONNECTED));
        });
    }

    // DB 연결은 각 조회에서만 빌려 쓴다. 응답 대기가 끝나면 본문과 답을 함께 지운다.
    public DeviceAnswer await(UUID id) {
        long deadline = System.nanoTime() + replyWait.toNanos();
        try {
            do {
                DeviceAnswer answer = jdbc.sql("SELECT status, answer FROM device_requests WHERE id = ?")
                        .param(id).query((rs, i) -> new DeviceAnswer("failed".equals(rs.getString(1)), rs.getString(2)))
                        .optional().orElseThrow(() -> new CustomException(DEVICE_NOT_CONNECTED));
                if (answer.body() != null) return answer;
            } while (pause(deadline, 250));
            throw new CustomException(DEVICE_TIMEOUT);
        } finally {
            jdbc.sql("DELETE FROM device_requests WHERE id = ?").param(id).update();
        }
    }

    public Poll claim(DeviceCaller caller) {
        boolean hold = polls.tryAcquire();
        try {
            if (jdbc.sql("UPDATE device_connections SET last_polled_at = now() WHERE authorization_id = ?")
                    .param(caller.authorizationId()).update() != 1) return new Poll(Optional.empty(), false);
            long deadline = System.nanoTime() + pollWait.toNanos();
            do {
                var task = jdbc.sql("""
                        UPDATE device_requests SET status = 'claimed', claimed_by = ?
                        WHERE id = (
                            SELECT r.id FROM device_requests r JOIN device_connections d
                              ON d.user_id = r.user_id AND d.agent = r.agent
                            JOIN oauth2_authorization a ON a.id = d.authorization_id
                            WHERE d.authorization_id = ? AND r.status = 'pending' AND r.expires_at > now()
                            FOR KEY SHARE OF a SKIP LOCKED FOR UPDATE OF r SKIP LOCKED
                        ) RETURNING id, payload
                        """).params(caller.authorizationId(), caller.authorizationId())
                        .query((rs, i) -> new DeviceTask(rs.getObject(1, UUID.class), json.readTree(rs.getString(2)))).optional();
                if (task.isPresent()) return new Poll(task, false);
            } while (hold && pause(deadline, 500));
            return new Poll(Optional.empty(), !hold);
        } finally {
            if (hold) polls.release();
        }
    }

    private static boolean pause(long deadline, int millis) {
        long remaining = deadline - System.nanoTime();
        if (remaining <= 0) return false;
        try {
            TimeUnit.NANOSECONDS.sleep(Math.min(remaining, TimeUnit.MILLISECONDS.toNanos(millis)));
            return true;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new CustomException(DEVICE_TIMEOUT);
        }
    }

    public void reply(DeviceCaller caller, UUID id, JsonNode answer) {
        // 형식 오류도 처리 중인 요청을 끝낸다. 웹은 같은 스키마로 검증해 502를 반환하고 답을 저장하지 않는다.
        var payload = finish(caller, id, "answered", json.writeValueAsString(answer));
        var schema = json.readTree(payload).get("schema");
        if (!answer.isObject() || (schema != null && !ChatReplyFormat.matches(answer, schema))) {
            throw new CustomException(ChatErrorCode.INVALID_REQUEST);
        }
    }

    public void fail(DeviceCaller caller, UUID id, String reason) {
        finish(caller, id, "failed", reason);
    }

    private String finish(DeviceCaller caller, UUID id, String state, String body) {
        return jdbc.sql("""
                UPDATE device_requests SET status = ?, answer = ?
                WHERE id = ? AND claimed_by = ? AND status = 'claimed' AND expires_at > now()
                RETURNING payload
                """).params(state, body, id, caller.authorizationId()).query(String.class).optional()
                .orElseThrow(() -> new CustomException(DEVICE_REQUEST_NOT_FOUND));
    }

    @Scheduled(fixedDelayString = "PT1M")
    void removeExpired() {
        jdbc.sql("DELETE FROM device_requests WHERE expires_at <= now()").update();
    }
}
