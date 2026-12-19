package com.janovel.domain.chat.app;

import static org.assertj.core.api.Assertions.assertThat;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest
@Import({TestcontainersConfiguration.class, TestUsers.class})
class AiSubscriptionsTests {

    @Autowired AiSubscriptions subscriptions;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    private final String event = "subscriptions-test-" + UUID.randomUUID();

    @AfterEach
    void deleteEvent() {
        jdbc.sql("DELETE FROM ai_events WHERE name = ?").param(event).update();
    }

    private void plan(long user, String plan, String startsAt, String endsAt) {
        jdbc.sql("""
                INSERT INTO user_ai_plans (user_id, plan, starts_at, ends_at)
                VALUES (:user, :plan, now() + CAST(:startsAt AS interval), now() + CAST(:endsAt AS interval))
                """).param("user", user).param("plan", plan).param("startsAt", startsAt).param("endsAt", endsAt)
                .update();
    }

    @Test
    @DisplayName("지정이 없는 사용자는 구독자가 아니다")
    void freeWithoutPlan() {
        assertThat(subscriptions.isSubscriber(users.create())).isFalse();
    }

    @Test
    @DisplayName("light, pro, operator 지정이 유효하면 구독자다")
    void lightProOperatorAreSubscribers() {
        for (String name : new String[] {"light", "pro", "operator"}) {
            long user = users.create();
            plan(user, name, "-1 day", null);
            assertThat(subscriptions.isSubscriber(user)).as(name).isTrue();
        }
    }

    @Test
    @DisplayName("유효 기간이 지난 유료 지정은 구독자가 아니다")
    void expiredPlanIsNotSubscriber() {
        long user = users.create();
        plan(user, "pro", "-2 days", "-1 day");
        assertThat(subscriptions.isSubscriber(user)).isFalse();
    }

    @Test
    @DisplayName("더 늦게 시작한 free 지정이 이전 유료 지정을 이기면 구독자가 아니다")
    void latestStartWins() {
        long user = users.create();
        plan(user, "pro", "-2 days", null);
        plan(user, "free", "-1 day", null);
        assertThat(subscriptions.isSubscriber(user)).isFalse();
    }

    @Test
    @DisplayName("진행 중인 AI 이벤트가 있어도 free 지정이면 구독자가 아니다")
    void eventsDoNotGrantSubscription() {
        long user = users.create();
        plan(user, "free", "-1 day", null);
        jdbc.sql("""
                INSERT INTO ai_events (name, starts_at, ends_at, monthly_limit)
                VALUES (?, now() - interval '1 day', now() + interval '1 day', NULL)
                """).param(event).update();
        assertThat(subscriptions.isSubscriber(user)).isFalse();
    }
}
