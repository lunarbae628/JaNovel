package com.janovel.global.ai;

import jakarta.annotation.PreDestroy;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

@Component
@EnableConfigurationProperties(OpenAiUsageRecorder.Pricing.class)
public class OpenAiUsageRecorder {

    private static final Logger LOG = LoggerFactory.getLogger(OpenAiUsageRecorder.class);
    static final int QUEUE_CAPACITY = 128;
    private final JdbcClient jdbc;
    private final Pricing pricing;
    private final TransactionTemplate transactions;
    private final ThreadPoolExecutor writes = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(QUEUE_CAPACITY),
            Thread.ofPlatform().daemon().inheritInheritableThreadLocals(false).name("ai-usage").factory());

    public OpenAiUsageRecorder(JdbcClient jdbc, Pricing pricing, PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.pricing = pricing;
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
    record Pricing(Map<String, Rate> prices) {}

    record LongContext(Integer threshold, BigDecimal inputMultiplier, BigDecimal outputMultiplier) {}

    record Rate(BigDecimal input, BigDecimal cached, BigDecimal write, BigDecimal output, LongContext longContext) {
        // USD / 100만 토큰은 토큰당 마이크로달러와 같다. 추론은 이미 출력에 포함된다.
        Long cost(int inputs, int reads, int writes, int outputs) {
            if (input == null || cached == null || write == null || output == null) {
                return null;
            }
            var inputCost = input.multiply(BigDecimal.valueOf(inputs - reads - writes))
                    .add(cached.multiply(BigDecimal.valueOf(reads)))
                    .add(write.multiply(BigDecimal.valueOf(writes)));
            var outputCost = output.multiply(BigDecimal.valueOf(outputs));
            if (longContext != null) {
                if (longContext.threshold() == null || longContext.inputMultiplier() == null
                        || longContext.outputMultiplier() == null) {
                    return null;
                }
                if (inputs > longContext.threshold()) {
                    inputCost = inputCost.multiply(longContext.inputMultiplier());
                    outputCost = outputCost.multiply(longContext.outputMultiplier());
                }
            }
            return inputCost.add(outputCost).setScale(0, RoundingMode.HALF_UP).longValueExact();
        }
    }

    public void record(long userId, String feature, String model, String effort, String status,
                       OffsetDateTime calledAt, long durationMs, JsonNode usage) {
        var details = usage.path("input_tokens_details");
        Integer input = tokens(usage, "input_tokens");
        Integer cached = tokens(details, "cached_tokens");
        Integer write = tokens(details, "cache_write_tokens");
        Integer output = tokens(usage, "output_tokens");
        Integer reasoning = tokens(usage.path("output_tokens_details"), "reasoning_tokens");
        Long cost = cost(model, input, cached, write, output);

        // 삭제가 먼저 끝났으면 익명으로 저장하고, 계정이 있으면 INSERT까지 삭제를 막는다.
        enqueue(() -> jdbc.sql("""
                INSERT INTO ai_usage (user_id, feature, model, effort, status, called_at, duration_ms,
                    input_tokens, cached_tokens, cache_write_tokens, output_tokens, reasoning_tokens, cost_microusd)
                VALUES ((SELECT id FROM users WHERE id = ? FOR KEY SHARE), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """).params(userId, feature, model, effort, status, calledAt, durationMs,
                input, cached, write, output, reasoning, cost).update());
    }

    // 큐에는 호출 정보와 숫자만 넘긴다. 포화 시 거절 예외는 호출부에서 경고로 처리한다.
    private void enqueue(Runnable insert) {
        writes.execute(() -> {
            try {
                transactions.executeWithoutResult(tx -> {
                    jdbc.sql("SET LOCAL statement_timeout = '2s'").update();
                    insert.run();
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
        Long cost = rate == null ? null : rate.cost(input, cached == null ? 0 : cached, write == null ? 0 : write, output);
        if (cost == null) {
            LOG.warn("OpenAI 모델 단가가 불완전해 원가를 제외하고 사용량만 기록합니다.");
        }
        return cost;
    }

    private static Integer tokens(JsonNode node, String name) {
        var value = node.path(name);
        return value.isIntegralNumber() && value.canConvertToInt() && value.asInt() >= 0 ? value.asInt() : null;
    }
}
