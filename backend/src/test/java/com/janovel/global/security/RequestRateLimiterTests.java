package com.janovel.global.security;

import static com.janovel.global.security.RequestRateLimiter.Target.LINK;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import com.janovel.TestcontainersConfiguration;
import com.janovel.TestUsers;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest
@Import({TestcontainersConfiguration.class, TestUsers.class})
class RequestRateLimiterTests {

    @Test
    @DisplayName("최근 60초 안에 허용한 요청만 세며 재시도 시간은 초 단위로 올림한다")
    void countsOnlyRequestsInRollingWindow(@Autowired RequestRateLimiter limiter) {
        assertEquals(0, limiter.recordRequest(1, LINK, 0L));
        for (int attempt = 0; attempt < 9; attempt++) {
            assertEquals(0, limiter.recordRequest(1, LINK, Duration.ofSeconds(30).toNanos()));
        }

        assertEquals(2, limiter.recordRequest(1, LINK, Duration.ofMillis(58_900).toNanos()));
        assertEquals(1, limiter.recordRequest(1, LINK, Duration.ofMillis(59_999).toNanos()));
        assertEquals(0, limiter.recordRequest(1, LINK, Duration.ofSeconds(60).toNanos()));
        assertEquals(30, limiter.recordRequest(1, LINK, Duration.ofSeconds(60).toNanos()));
    }
}
