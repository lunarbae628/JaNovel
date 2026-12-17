package com.janovel.global.jobs;

import com.janovel.global.exception.CustomException;
import com.janovel.global.exception.ErrorCode;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** 실행권만 짧은 쿼리로 선점한다. 외부 응답을 기다리는 동안 연결을 보유하지 않는다. */
@Component
public class OperationLeases {
    private final JdbcClient jdbc;

    public OperationLeases(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public interface Lease extends AutoCloseable {
        @Override void close();
    }

    public Lease acquire(String key, int slots, Duration wait, ErrorCode busy) {
        var id = UUID.randomUUID();
        long end = System.nanoTime() + wait.toNanos();
        while (true) {
            var claimed = claim(key, slots, id);
            if (claimed.isPresent()) {
                String leaseKey = claimed.get();
                return () -> jdbc.sql("DELETE FROM operation_leases WHERE lease_key=? AND holder=?")
                        .params(leaseKey, id).update();
            }
            long left = end - System.nanoTime();
            if (left <= 0) break;
            try {
                // 기다리는 요청이 많아도 DB 확인이 한꺼번에 몰리지 않게 간격을 흩뜨린다.
                long pause = Duration.ofMillis(200 + ThreadLocalRandom.current().nextLong(101)).toNanos();
                Thread.sleep(Duration.ofNanos(Math.min(pause, left)));
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        throw new CustomException(busy);
    }

    private Optional<String> claim(String key, int slots, UUID holder) {
        record Candidate(String key, boolean acquired) {}
        while (true) {
            var candidate = jdbc.sql("""
                    WITH candidate AS (
                        SELECT c.k
                        FROM (SELECT encode(sha256(convert_to(s || ':' || :key, 'UTF8')), 'hex') AS k
                              FROM generate_series(0, :slots - 1) AS s) AS c
                        WHERE NOT EXISTS (SELECT 1 FROM operation_leases l WHERE l.lease_key = c.k AND l.expires_at > now())
                        ORDER BY random()
                        LIMIT 1
                    ), claimed AS (
                        INSERT INTO operation_leases (lease_key, holder, expires_at)
                        SELECT k, :holder, now() + interval '90 seconds' FROM candidate
                        ON CONFLICT (lease_key) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
                        WHERE operation_leases.expires_at <= now()
                        RETURNING lease_key
                    )
                    SELECT k, EXISTS (SELECT 1 FROM claimed) FROM candidate
                    """).param("holder", holder).param("key", key).param("slots", slots)
                    .query((rs, row) -> new Candidate(rs.getString(1), rs.getBoolean(2))).optional();
            // 처음부터 만석이면 조회를 끝내고, 고른 자리를 다른 요청이 먼저 잡았을 때만 즉시 다시 고른다.
            if (candidate.isEmpty() || candidate.get().acquired()) {
                return candidate.map(Candidate::key);
            }
        }
    }

    @Scheduled(fixedDelayString = "PT1M")
    void clean() {
        jdbc.sql("DELETE FROM operation_leases WHERE expires_at <= now()").update();
    }
}
