package com.janovel.global.security;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest
@Import({TestcontainersConfiguration.class, TestUsers.class})
class RequestRateLimiterTests {

    @ParameterizedTest
    @EnumSource(value = RequestRateLimiter.Target.class, names = {"LINK", "CHAT"})
    @DisplayName("만료 정리 후에도 공고와 채팅의 최근 60초 요청만 세며 재시도 시간은 초 단위로 올림한다")
    void countsOnlyRequestsInRollingWindow(RequestRateLimiter.Target target, @Autowired RequestRateLimiter limiter,
                                           @Autowired TestUsers users) {
        long user = users.create();
        long start = TimeUnit.MILLISECONDS.toNanos(System.currentTimeMillis());
        assertEquals(0, limiter.recordRequest(user, target, start));
        for (int attempt = 0; attempt < 9; attempt++) {
            assertEquals(0, limiter.recordRequest(user, target, start + Duration.ofSeconds(30).toNanos()));
        }

        limiter.removeExpired();
        assertEquals(2, limiter.recordRequest(user, target, start + Duration.ofMillis(58_900).toNanos()));
        assertEquals(1, limiter.recordRequest(user, target, start + Duration.ofMillis(59_999).toNanos()));
        assertEquals(0, limiter.recordRequest(user, target, start + Duration.ofSeconds(60).toNanos()));
        assertEquals(30, limiter.recordRequest(user, target, start + Duration.ofSeconds(60).toNanos()));
    }
}
