package com.janovel.global.jobs;

import com.janovel.global.exception.CustomException;
import com.janovel.global.exception.ErrorCode;
import java.time.Duration;
import java.util.UUID;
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
        do {
            for (int slot = 0; slot < slots; slot++) {
                String name = slot + ":" + key;
                int inserted = jdbc.sql("""
                        INSERT INTO operation_leases (lease_key, holder, expires_at)
                        VALUES (encode(sha256(convert_to(?, 'UTF8')), 'hex'), ?, now() + interval '90 seconds')
                        ON CONFLICT (lease_key) DO UPDATE SET holder=excluded.holder, expires_at=excluded.expires_at
                        WHERE operation_leases.expires_at <= now()
                        """).params(name, id).update();
                if (inserted == 1) {
                    return () -> jdbc.sql("""
                            DELETE FROM operation_leases
                            WHERE lease_key=encode(sha256(convert_to(?, 'UTF8')), 'hex') AND holder=?
                            """).params(name, id).update();
                }
            }
            if (System.nanoTime() >= end) break;
            try {
                Thread.sleep(125);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                break;
            }
        } while (System.nanoTime() < end);
        throw new CustomException(busy);
    }

    @Scheduled(fixedDelayString = "PT1M")
    void clean() {
        jdbc.sql("DELETE FROM operation_leases WHERE expires_at <= now()").update();
    }
}
