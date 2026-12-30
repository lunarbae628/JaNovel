package com.janovel.global.security;

import java.time.Duration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class RequestRateLimiter {
    public enum Target { LINK, IMAGE, CHAT, INTERVIEW, INTERVIEW_RESEARCH, ANSWER_FLOW, EXPERIENCE_PLAN, MCP, IMPROVEMENT, INSIGHT, DEVICE_APPROVAL }
    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;

    public RequestRateLimiter(JdbcClient jdbc, PlatformTransactionManager manager) {
        this.jdbc = jdbc;
        transactions = new TransactionTemplate(manager);
        transactions.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public long recordRequest(long userId, Target target) {
        return recordRequest(userId, target, null);
    }

    long recordRequest(long userId, Target target, Long now) {
        return record(target + ":" + userId, target == Target.MCP ? 30 : target == Target.INSIGHT ? 5 : 10, Duration.ofMinutes(1), now);
    }

    public long registerClient(String ip) {
        return record("REGISTER:" + ip, 20, Duration.ofHours(1), null);
    }

    // 두 프로세스가 같은 마지막 자리를 쓸 수 없도록 카운트와 추가만 직렬화한다.
    private long record(String subject, int limit, Duration duration, Long testClock) {
        return transactions.execute(status -> {
            jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(?, 17))")
                    .param(subject).query((rs, i) -> 1).single();
            long now = testClock == null
                    ? jdbc.sql("SELECT (extract(epoch FROM clock_timestamp()) * 1000000000)::bigint")
                            .query(Long.class).single() : testClock;
            long cutoff = now - duration.toNanos();
            Long first = jdbc.sql("""
                    SELECT min(accepted_at) FROM request_windows
                    WHERE subject = ? AND accepted_at > ? HAVING count(*) >= ?
                    """).params(subject, cutoff, limit).query(Long.class).optional().orElse(null);
            if (first != null) return Math.ceilDiv(first - cutoff, 1_000_000_000L);
            jdbc.sql("INSERT INTO request_windows VALUES (?, ?)").params(subject, now).update();
            return 0L;
        });
    }

    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    void removeExpired() {
        jdbc.sql("""
                DELETE FROM request_windows WHERE accepted_at <=
                  (extract(epoch FROM now() - interval '1 hour') * 1000000000)::bigint
                """).update();
    }
}
