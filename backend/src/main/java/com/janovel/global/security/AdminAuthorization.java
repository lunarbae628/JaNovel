package com.janovel.global.security;

import java.util.function.Supplier;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.stereotype.Component;

@Component
class AdminAuthorization implements AuthorizationManager<RequestAuthorizationContext> {
    private final JdbcClient jdbc;

    AdminAuthorization(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public AuthorizationDecision authorize(Supplier<? extends Authentication> authentication,
            RequestAuthorizationContext context) {
        if (!(authentication.get() instanceof JwtAuthenticationToken jwt) || !jwt.isAuthenticated()) {
            return new AuthorizationDecision(false);
        }
        // 토큰 만료를 기다리지 않고 다음 운영자 요청부터 역할 변경을 적용한다.
        boolean admin = jdbc.sql("SELECT EXISTS (SELECT 1 FROM users WHERE id = ? AND role = 'ADMIN')")
                .param(Long.parseLong(jwt.getToken().getSubject())).query(Boolean.class).single();
        return new AuthorizationDecision(admin);
    }
}
