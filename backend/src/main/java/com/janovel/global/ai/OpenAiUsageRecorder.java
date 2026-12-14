package com.janovel.global.ai;

import com.janovel.domain.auth.exception.AuthErrorCode;
import com.janovel.global.exception.CommonErrorCode;
import com.janovel.global.exception.CustomException;
import jakarta.annotation.PreDestroy;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.core.env.Environment;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

@Component
@EnableConfigurationProperties(OpenAiUsageRecorder.Pricing.class)
public class OpenAiUsageRecorder {

    private static final Logger LOG = LoggerFactory.getLogger(OpenAiUsageRecorder.class);
    private static final ZoneId KOREA = ZoneId.of("Asia/Seoul");
    static final int QUEUE_CAPACITY = 128;
    private final JdbcClient jdbc;
    private final Pricing pricing;
    private final boolean production;
    private final TransactionTemplate transactions;
    private final ThreadPoolExecutor writes = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(QUEUE_CAPACITY),
            Thread.ofPlatform().daemon().inheritInheritableThreadLocals(false).name("ai-usage").factory());

    public OpenAiUsageRecorder(JdbcClient jdbc, Pricing pricing, Environment environment,
                               PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.pricing = pricing;
        this.production = environment.matchesProfiles("prod");
        this.transactions = new TransactionTemplate(transactionManager);
    }

    @PreDestroy
    void close() {
        writes.shutdown();
        try {
            if (writes.awaitTermination(5, TimeUnit.SECONDS)) {
                return;
            }
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
        int dropped = writes.shutdownNow().size();
        LOG.warn("종료 중 OpenAI 사용량 기록을 중단합니다. 대기 {}건", dropped);
    }

    @ConfigurationProperties("janovel.ai")
    record Pricing(Map<String, Rate> prices, BigDecimal dailyBudgetUsd) {}

    public record Reservation(long id, OffsetDateTime calledAt) {}

    record LongContext(Integer threshold, BigDecimal inputMultiplier, BigDecimal outputMultiplier) {}

    record Rate(BigDecimal input, BigDecimal cached, BigDecimal write, BigDecimal output, LongContext longContext) {
        boolean complete() {
            return input != null && cached != null && write != null && output != null
                    && (longContext == null || (longContext.threshold() != null
                    && longContext.inputMultiplier() != null && longContext.outputMultiplier() != null));
        }

        long maximum(long inputs, int outputs) {
            var inputCost = input.max(cached).max(write).multiply(BigDecimal.valueOf(inputs));
            return total(inputs, inputCost, outputs, RoundingMode.CEILING);
        }

        // USD / 100만 토큰은 토큰당 마이크로달러와 같다. 추론은 이미 출력에 포함된다.
        long cost(int inputs, int reads, int writes, int outputs) {
            var inputCost = input.multiply(BigDecimal.valueOf(inputs - reads - writes))
                    .add(cached.multiply(BigDecimal.valueOf(reads)))
                    .add(write.multiply(BigDecimal.valueOf(writes)));
            return total(inputs, inputCost, outputs, RoundingMode.HALF_UP);
        }

        private long total(long inputs, BigDecimal inputCost, int outputs, RoundingMode rounding) {
            var outputCost = output.multiply(BigDecimal.valueOf(outputs));
            // 장문 단가는 기준을 넘긴 토큰뿐 아니라 전체 요청에 적용된다.
            if (longContext != null && inputs > longContext.threshold()) {
                inputCost = inputCost.multiply(longContext.inputMultiplier());
                outputCost = outputCost.multiply(longContext.outputMultiplier());
            }
            return inputCost.add(outputCost).setScale(0, rounding).longValueExact();
        }
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW, rollbackFor = TimeoutException.class)
    public Reservation reserve(long userId, String feature, String model, long inputEstimate, int maxOutputTokens,
                               long deadline) throws TimeoutException {
        BigDecimal budget = pricing.dailyBudgetUsd();
        if (budget == null && !production) return null;
        Rate rate = pricing.prices().get(model);
        if (budget == null || budget.signum() <= 0 || rate == null || !rate.complete()) {
            throw new CustomException(CommonErrorCode.AI_BUDGET_EXCEEDED);
        }

        // 직렬화한 UTF-8 바이트마다 입력 한 토큰을 잡고 캐시 쓰기를 포함한 가장 비싼 단가를 쓴다.
        long amount = rate.maximum(inputEstimate, maxOutputTokens);
        try {
            return reserveWithinDeadline(userId, feature, model, amount, budget, deadline);
        } catch (DataAccessException exception) {
            if (exception.getMostSpecificCause() instanceof SQLException sql
                    && ("57014".equals(sql.getSQLState()) || "55P03".equals(sql.getSQLState()))) {
                var timeout = new TimeoutException("AI 비용 예약 기한 초과");
                timeout.initCause(exception);
                throw timeout;
            }
            throw exception;
        }
    }

    private Reservation reserveWithinDeadline(long userId, String feature, String model, long amount,
                                              BigDecimal budget, long deadline) throws TimeoutException {
        // 예약 INSERT의 외래 키 검사가 다른 사용자의 예산까지 붙잡지 않게 사용자부터 잠근다.
        limitStatement(deadline);
        jdbc.sql("SELECT id FROM users WHERE id = ? FOR KEY SHARE").param(userId)
                .query(Long.class).optional().orElseThrow(() -> new CustomException(AuthErrorCode.AUTH_REQUIRED));
        limitStatement(deadline);
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended('ai:daily-budget', 17))")
                .query((rs, i) -> 1).single();
        var now = jdbc.sql("SELECT clock_timestamp()").query(OffsetDateTime.class).single();
        var start = now.atZoneSameInstant(KOREA).toLocalDate().atStartOfDay(KOREA).toOffsetDateTime();
        limitStatement(deadline);
        // 정산 중에는 예약 또는 확정액 중 하나만 보도록 한 SQL 문에서 읽는다.
        return jdbc.sql("""
                INSERT INTO ai_cost_reservations(user_id,feature,model,called_at,amount_microusd)
                SELECT :user, :feature, :model, :now, :amount
                WHERE :amount
                    + (SELECT coalesce(sum(cost_microusd),0) FROM ai_usage
                       WHERE called_at >= :start AND called_at < :end)
                    + (SELECT coalesce(sum(amount_microusd),0) FROM ai_cost_reservations
                       WHERE called_at >= :start AND called_at < :end) <= :cap
                RETURNING id, called_at
                """).param("user", userId).param("feature", feature).param("model", model)
                .param("now", now).param("start", start).param("end", start.plusDays(1))
                .param("amount", amount).param("cap", budget.movePointRight(6))
                .query(Reservation.class).optional()
                .orElseThrow(() -> new CustomException(CommonErrorCode.AI_BUDGET_EXCEEDED));
    }

    private void limitStatement(long deadline) throws TimeoutException {
        // statement_timeout은 문장마다 새로 시작한다. 0은 무제한이므로 1ms 미만이면 전송하지 않는다.
        long remaining = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
        if (remaining <= 0) throw new TimeoutException();
        jdbc.sql("SELECT set_config('statement_timeout', ?, true)")
                .param(remaining + "ms").query(String.class).single();
    }

    public void record(long userId, String feature, String model, String effort, String status,
                       OffsetDateTime calledAt, long durationMs, JsonNode usage, Reservation reservation, boolean rejected) {
        var details = usage.path("input_tokens_details");
        Integer input = tokens(usage, "input_tokens");
        Integer cached = tokens(details, "cached_tokens");
        Integer write = tokens(details, "cache_write_tokens");
        Integer output = tokens(usage, "output_tokens");
        Integer reasoning = tokens(usage.path("output_tokens_details"), "reasoning_tokens");
        Long cost = cost(model, input, cached, write, output);

        // 사용량과 예약을 한 트랜잭션에서 바꾼다. 대기 중이거나 쓰기에 실패하면 DB에 예약이 남는다.
        enqueue(() -> {
            long usageId = jdbc.sql("""
                    INSERT INTO ai_usage (user_id, feature, model, effort, status, called_at, duration_ms,
                        input_tokens, cached_tokens, cache_write_tokens, output_tokens, reasoning_tokens, cost_microusd)
                    VALUES ((SELECT id FROM users WHERE id = ? FOR KEY SHARE), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    RETURNING id
                    """).params(userId, feature, model, effort, status, calledAt, durationMs,
                    input, cached, write, output, reasoning, cost).query(Long.class).single();
            if (reservation == null) return;
            if (cost != null || rejected) {
                release(reservation);
            } else {
                jdbc.sql("UPDATE ai_cost_reservations SET usage_id = ? WHERE id = ?")
                        .params(usageId, reservation.id()).update();
            }
        });
    }

    // 큐에는 호출 정보와 숫자만 넘긴다. 포화 시 거절 예외는 호출부에서 경고로 처리한다.
    private void enqueue(Runnable settlement) {
        writes.execute(() -> {
            try {
                transactions.executeWithoutResult(tx -> {
                    jdbc.sql("SET LOCAL statement_timeout = '2s'").update();
                    settlement.run();
                });
            } catch (RuntimeException exception) {
                LOG.warn("OpenAI 사용량을 기록하지 못했습니다. ({})", exception.getClass().getSimpleName());
            }
        });
    }

    private Long cost(String model, Integer input, Integer cached, Integer write, Integer output) {
        if (input == null || output == null) {
            return null;
        }
        Rate rate = pricing.prices().get(model);
        if (rate == null || !rate.complete()) {
            LOG.warn("OpenAI 모델 단가가 불완전해 원가를 제외하고 사용량만 기록합니다.");
            return null;
        }
        return rate.cost(input, cached == null ? 0 : cached, write == null ? 0 : write, output);
    }

    public void release(Reservation reservation) {
        jdbc.sql("DELETE FROM ai_cost_reservations WHERE id = ?").param(reservation.id()).update();
    }

    private static Integer tokens(JsonNode node, String name) {
        var value = node.path(name);
        return value.isIntegralNumber() && value.canConvertToInt() && value.asInt() >= 0 ? value.asInt() : null;
    }
}
