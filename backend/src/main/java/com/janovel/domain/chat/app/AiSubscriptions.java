package com.janovel.domain.chat.app;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** AiQuota.limits와 같은 규칙으로 지금 적용되는 요금제를 고르고, 무료가 아니면 구독자로 본다. */
@Component
public class AiSubscriptions {
    private final JdbcClient jdbc;

    public AiSubscriptions(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public boolean isSubscriber(long userId) {
        return jdbc.sql("""
                SELECT coalesce((
                    SELECT plan FROM user_ai_plans WHERE user_id = ?
                      AND starts_at <= clock_timestamp() AND (ends_at IS NULL OR clock_timestamp() < ends_at)
                    ORDER BY starts_at DESC LIMIT 1), 'free') <> 'free'
                """).param(userId).query(Boolean.class).single();
    }
}
