package com.janovel.domain.application.app;

import static com.janovel.domain.application.app.PostingImportRateLimiter.Target.LINK;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class PostingImportRateLimiterTests {

    @Test
    @DisplayName("최근 60초 안에 허용한 요청만 세며 재시도 시간은 초 단위로 올림한다")
    void countsOnlyRequestsInRollingWindow() {
        var limiter = new PostingImportRateLimiter();
        assertEquals(0, limiter.recordRequest(1, LINK, 0));
        for (int attempt = 0; attempt < 9; attempt++) {
            assertEquals(0, limiter.recordRequest(1, LINK, Duration.ofSeconds(30).toNanos()));
        }

        assertEquals(2, limiter.recordRequest(1, LINK, Duration.ofMillis(58_900).toNanos()));
        assertEquals(1, limiter.recordRequest(1, LINK, Duration.ofMillis(59_999).toNanos()));
        assertEquals(0, limiter.recordRequest(1, LINK, Duration.ofSeconds(60).toNanos()));
        assertEquals(30, limiter.recordRequest(1, LINK, Duration.ofSeconds(60).toNanos()));
    }
}
