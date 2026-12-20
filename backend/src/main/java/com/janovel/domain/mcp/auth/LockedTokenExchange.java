package com.janovel.domain.mcp.auth;

import com.janovel.domain.device.auth.DeviceClient;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2DeviceCodeAuthenticationToken;
import org.springframework.security.authentication.AuthenticationProvider;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeAuthenticationToken;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2RefreshTokenAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class LockedTokenExchange {
    private final JdbcClient jdbc;

    private final boolean enabled;

    LockedTokenExchange(JdbcClient jdbc, @Value("${janovel.device.enabled:false}") boolean enabled) {
        this.enabled = enabled;
        this.jdbc = jdbc;
    }

    // 기본 공급자는 이미 사용한 코드의 토큰을 무효화한 뒤 예외를 던진다. 이 변경도 커밋한다.
    @Transactional(noRollbackFor = OAuth2AuthenticationException.class)
    public Authentication exchange(AuthenticationProvider delegate, Authentication request) {
        if (!enabled && request.getPrincipal() instanceof Authentication client
                && DeviceClient.CLIENT_ID.equals(client.getName())) {
            throw new OAuth2AuthenticationException("invalid_grant");
        }
        String select;
        String value;
        if (request instanceof OAuth2AuthorizationCodeAuthenticationToken code) {
            select = "SELECT id FROM oauth2_authorization WHERE authorization_code_value = ? FOR UPDATE";
            value = code.getCode();
        } else if (request instanceof OAuth2DeviceCodeAuthenticationToken device) {
            select = "SELECT id FROM oauth2_authorization WHERE device_code_value = ? FOR UPDATE";
            value = device.getDeviceCode();
        } else {
            select = "SELECT id FROM oauth2_authorization WHERE refresh_token_value = ? FOR UPDATE";
            value = ((OAuth2RefreshTokenAuthenticationToken) request).getRefreshToken();
        }
        if (jdbc.sql(select).param(value).query(String.class).optional().isEmpty()) {
            throw new OAuth2AuthenticationException("invalid_grant");
        }
        return delegate.authenticate(request);
    }
}
