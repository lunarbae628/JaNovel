package com.janovel.domain.mcp.auth;

import com.janovel.global.security.RequestRateLimiter;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class RegistrationRateLimitFilterTests {
    @Test
    @DisplayName("인가 서버와 같은 경로 판정으로 기기 코드 발급과 앱 등록만 한도에 넣는다")
    void matchesTheAuthorizationEndpoint() {
        var filter = new RegistrationRateLimitFilter(mock(RequestRateLimiter.class));
        assertThat(filter.shouldNotFilter(new MockHttpServletRequest("POST", "/oauth2/device_authorization"))).isFalse();
        assertThat(filter.shouldNotFilter(new MockHttpServletRequest("POST", "/oauth2/%64evice_authorization"))).isFalse();
        assertThat(filter.shouldNotFilter(new MockHttpServletRequest("GET", "/oauth2/device_authorization"))).isTrue();
        assertThat(filter.shouldNotFilter(new MockHttpServletRequest("POST", "/oauth2/register"))).isFalse();
        assertThat(filter.shouldNotFilter(new MockHttpServletRequest("POST", "/oauth2/token"))).isTrue();
    }
}
