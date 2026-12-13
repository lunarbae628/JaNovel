package com.janovel.global.security;

import static org.junit.jupiter.api.Assertions.*;

import com.janovel.TestcontainersConfiguration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class SharedLimitsTests {
    @Test
    @DisplayName("두 슬롯의 호출을 DB에서 합산하고 사용자별 분당 한도를 따로 적용한다")
    void sharedLimits(@Autowired RequestRateLimiter limiter, @Autowired JdbcClient jdbc) {
        for (int i = 0; i < 10; i++) assertEquals(0, limiter.recordRequest(99999, RequestRateLimiter.Target.LINK));
        assertTrue(limiter.recordRequest(99999, RequestRateLimiter.Target.LINK) > 0);
        assertEquals(0, limiter.recordRequest(99998, RequestRateLimiter.Target.LINK));
        assertEquals(10L, jdbc.sql("SELECT count(*) FROM request_windows WHERE subject = 'LINK:99999'")
                .query(Long.class).single());
    }
}
