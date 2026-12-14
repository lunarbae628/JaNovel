package com.janovel.global.ai;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

@Component
@EnableConfigurationProperties(OpenAiUsageRecorder.Pricing.class)
public class OpenAiUsageRecorder {

    private static final Logger LOG = LoggerFactory.getLogger(OpenAiUsageRecorder.class);
    private final JdbcClient jdbc;
    private final Pricing pricing;

    public OpenAiUsageRecorder(JdbcClient jdbc, Pricing pricing) {
        this.jdbc = jdbc;
        this.pricing = pricing;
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

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void record(long userId, String feature, String model, String effort, String status,
                       OffsetDateTime calledAt, long durationMs, JsonNode usage) {
        var details = usage.path("input_tokens_details");
        Integer input = tokens(usage, "input_tokens");
        Integer cached = tokens(details, "cached_tokens");
        Integer write = tokens(details, "cache_write_tokens");
        Integer output = tokens(usage, "output_tokens");
        Integer reasoning = tokens(usage.path("output_tokens_details"), "reasoning_tokens");
        Long cost = null;
        if (input != null && output != null) {
            Rate rate = pricing.prices().get(model);
            if (rate != null) {
                cost = rate.cost(input, cached == null ? 0 : cached, write == null ? 0 : write, output);
            }
            if (cost == null) {
                LOG.warn("OpenAI 모델 단가가 불완전해 원가를 제외하고 사용량만 기록합니다.");
            }
        }
        jdbc.sql("""
                INSERT INTO ai_usage (user_id, feature, model, effort, status, called_at, duration_ms,
                    input_tokens, cached_tokens, cache_write_tokens, output_tokens, reasoning_tokens, cost_microusd)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """).params(userId, feature, model, effort, status, calledAt, durationMs,
                input, cached, write, output, reasoning, cost).update();
    }

    private static Integer tokens(JsonNode node, String name) {
        var value = node.path(name);
        return value.isIntegralNumber() && value.canConvertToInt() && value.asInt() >= 0 ? value.asInt() : null;
    }
}
