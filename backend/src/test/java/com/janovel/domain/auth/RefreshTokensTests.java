package com.janovel.domain.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.auth.app.RefreshTokens;
import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
@Transactional
class RefreshTokensTests {

    @Autowired
    RefreshTokens tokens;

    @Autowired
    JdbcClient jdbc;

    @Test
    @DisplayName("리프레시 토큰은 해시만 저장하고 한 번 교체한 토큰은 다시 쓸 수 없다")
    void rotatesOnce() {
        long userId = jdbc.sql("""
                INSERT INTO users (email, name) VALUES ('refresh-test@example.com', '지원자')
                RETURNING id
                """).query(Long.class).single();

        String original = tokens.issue(userId);
        String stored = jdbc.sql("SELECT token_hash FROM refresh_tokens WHERE user_id = :userId")
                .param("userId", userId).query(String.class).single();
        assertThat(stored).hasSize(64).isNotEqualTo(original);

        var replacement = tokens.rotate(original).orElseThrow();
        assertThat(replacement.userId()).isEqualTo(userId);
        assertThat(tokens.rotate(original)).isEmpty();

        var latest = tokens.rotate(replacement.newRawToken()).orElseThrow();
        tokens.revoke(latest.newRawToken());
        assertThat(tokens.rotate(latest.newRawToken())).isEmpty();
    }

    @Test
    @DisplayName("정리 작업은 만료된 행만 한 번에 지정한 수까지 지운다")
    void purgesExpiredTokensInBatches() {
        long userId = jdbc.sql("""
                INSERT INTO users (email, name) VALUES ('refresh-expired@example.com', '지원자')
                RETURNING id
                """).query(Long.class).single();
        String valid = tokens.issue(userId);
        tokens.issue(userId, Duration.ofMinutes(-1));
        tokens.issue(userId, Duration.ofMinutes(-2));

        assertThat(tokens.purgeExpired(1)).isEqualTo(1);
        assertThat(tokens.purgeExpired(10)).isEqualTo(1);
        assertThat(tokens.purgeExpired(10)).isZero();
        assertThat(tokens.rotate(valid)).isPresent();
    }
}
