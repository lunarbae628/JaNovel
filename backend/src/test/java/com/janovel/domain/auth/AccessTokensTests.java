package com.janovel.domain.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.janovel.domain.auth.app.AccessTokens;
import com.janovel.domain.auth.app.AuthProperties;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.JwtException;

class AccessTokensTests {

    @Test
    @DisplayName("발급한 토큰에 사용자 ID와 API 대상만 담고 다른 키로 검증하면 거부한다")
    void verifiesIssuedToken() {
        var properties = new AuthProperties("janovel", "janovel-api", Duration.ofMinutes(15),
                Duration.ofDays(30), "", List.of(), true, "/");
        var tokens = new AccessTokens(properties, true);
        var issued = tokens.issue(42);
        var jwt = tokens.decoder().decode(issued.value());

        assertThat(jwt.getSubject()).isEqualTo("42");
        assertThat(jwt.getAudience()).containsExactly("janovel-api");
        assertThat(jwt.getClaims()).doesNotContainKeys("name", "email");
        assertThat(issued.expiresInSeconds()).isEqualTo(900);
        assertThatThrownBy(() -> new AccessTokens(properties, true).decoder().decode(issued.value()))
                .isInstanceOf(JwtException.class);
    }

    @Test
    @DisplayName("운영 환경에서는 서명 키가 없으면 시작을 거부한다")
    void requiresSigningKeyOutsideDevelopment() {
        var properties = new AuthProperties("janovel", "janovel-api", Duration.ofMinutes(15),
                Duration.ofDays(30), "", List.of(), true, "/");
        assertThatThrownBy(() -> new AccessTokens(properties, false))
                .isInstanceOf(IllegalStateException.class);
    }
}
