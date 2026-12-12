package com.janovel.domain.mcp.auth;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
import org.springframework.security.authentication.AuthenticationProvider;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.keygen.Base64StringKeyGenerator;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2RefreshToken;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientAuthenticationToken;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import org.springframework.security.oauth2.server.authorization.token.OAuth2TokenContext;

final class PublicClientRefresh implements AuthenticationProvider {
    private final RegisteredClientRepository clients;
    private final Base64StringKeyGenerator keys = new Base64StringKeyGenerator(java.util.Base64.getUrlEncoder().withoutPadding(), 96);

    PublicClientRefresh(RegisteredClientRepository clients) {
        this.clients = clients;
    }

    OAuth2RefreshToken generate(OAuth2TokenContext context) {
        if (!OAuth2TokenType.REFRESH_TOKEN.equals(context.getTokenType())) return null;
        // 갱신 요청에서 줄인 범위는 이번 액세스 토큰에만 적용된다.
        if (!context.getAuthorization().getAuthorizedScopes().contains(McpScopes.OFFLINE_ACCESS)) return null;
        var now = Instant.now();
        return new OAuth2RefreshToken(keys.generateKey(), now,
                now.plus(context.getRegisteredClient().getTokenSettings().getRefreshTokenTimeToLive()));
    }

    static Authentication convert(HttpServletRequest request) {
        if (!"POST".equals(request.getMethod())
                || !(request.getContextPath() + "/oauth2/token").equals(request.getRequestURI())
                || !"refresh_token".equals(request.getParameter("grant_type"))
                || request.getHeader("Authorization") != null || request.getParameter("client_secret") != null
                || request.getParameter("client_assertion") != null) return null;
        var ids = request.getParameterValues("client_id");
        if (ids == null || ids.length != 1 || ids[0].isBlank()) throw new OAuth2AuthenticationException("invalid_client");
        return new RefreshClient(ids[0]);
    }

    @Override
    public Authentication authenticate(Authentication request) {
        var client = clients.findByClientId(request.getName());
        if (client == null || !client.getClientAuthenticationMethods().equals(java.util.Set.of(ClientAuthenticationMethod.NONE))
                || !client.getAuthorizationGrantTypes().contains(AuthorizationGrantType.REFRESH_TOKEN)) {
            throw new OAuth2AuthenticationException("invalid_client");
        }
        // 토큰 엔드포인트의 기본 공급자가 리프레시 토큰의 소유 앱, 만료와 범위를 검증한다.
        return new OAuth2ClientAuthenticationToken(client, ClientAuthenticationMethod.NONE, null);
    }

    @Override
    public boolean supports(Class<?> type) {
        return type == RefreshClient.class;
    }

    private static final class RefreshClient extends OAuth2ClientAuthenticationToken {
        RefreshClient(String clientId) {
            super(clientId, ClientAuthenticationMethod.NONE, null, Map.of());
        }
    }
}
