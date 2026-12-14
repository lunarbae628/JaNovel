package com.janovel.domain.mcp.auth;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationException;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationToken;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriComponentsBuilder;
import org.springframework.web.util.UriUtils;

// RFC 9207은 HTTPS 인가 서버가 성공과 오류 콜백 모두에 같은 발급자를 보내도록 한다.
record McpAuthorizationResponses(McpProperties properties) {
    boolean enabled() {
        URI issuer = URI.create(properties.publicUrl());
        return "https".equalsIgnoreCase(issuer.getScheme()) && issuer.getHost() != null
                && issuer.getRawQuery() == null && issuer.getRawFragment() == null;
    }

    void success(HttpServletRequest request, HttpServletResponse response, Authentication result) throws IOException {
        var grant = (OAuth2AuthorizationCodeRequestAuthenticationToken) result;
        var url = callback(grant).queryParam("code", grant.getAuthorizationCode().getTokenValue());
        response.sendRedirect(url.build(true).toUriString());
    }

    void failure(HttpServletRequest request, HttpServletResponse response, AuthenticationException cause) throws IOException {
        if (!(cause instanceof OAuth2AuthorizationCodeRequestAuthenticationException failure)) {
            response.sendError(HttpServletResponse.SC_BAD_REQUEST);
            return;
        }
        var grant = failure.getAuthorizationCodeRequestAuthentication();
        // Spring은 등록하지 않은 클라이언트나 콜백이면 리디렉션 대상을 비운다.
        if (grant == null || grant.getRedirectUri() == null || !properties.allowedRedirectUris().contains(grant.getRedirectUri())) {
            response.sendError(HttpServletResponse.SC_BAD_REQUEST);
            return;
        }
        var error = failure.getError();
        var url = callback(grant).queryParam("error", encode(error.getErrorCode()));
        if (StringUtils.hasText(error.getDescription())) url.queryParam("error_description", encode(error.getDescription()));
        if (StringUtils.hasText(error.getUri())) url.queryParam("error_uri", encode(error.getUri()));
        response.sendRedirect(url.build(true).toUriString());
    }

    private UriComponentsBuilder callback(OAuth2AuthorizationCodeRequestAuthenticationToken grant) {
        var url = UriComponentsBuilder.fromUriString(grant.getRedirectUri())
                .replaceQueryParam("iss", encode(properties.publicUrl()));
        if (StringUtils.hasText(grant.getState())) url.queryParam("state", encode(grant.getState()));
        return url;
    }

    private static String encode(String value) {
        return UriUtils.encode(value, StandardCharsets.UTF_8);
    }
}
