package com.janovel.domain.mcp.auth;

import java.time.Instant;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationContext;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationException;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationToken;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.util.WebUtils;

final class McpApprovalValidator {
    static void validate(OAuth2AuthorizationCodeRequestAuthenticationContext context) {
        OAuth2AuthorizationCodeRequestAuthenticationToken request = context.getAuthentication();
        var user = (Authentication) request.getPrincipal();
        if (user == null || !user.isAuthenticated() || user instanceof AnonymousAuthenticationToken) {
            return; // 첫 요청은 인증 진입점에서 연결 화면으로 보낸다.
        }
        var servlet = ((ServletRequestAttributes) RequestContextHolder.currentRequestAttributes()).getRequest();
        var session = servlet.getSession(false);
        if (session != null) {
            synchronized (WebUtils.getSessionMutex(session)) {
                var approval = (McpApproval) session.getAttribute(McpApproval.ATTRIBUTE);
                if (approval != null && Instant.now().isBefore(approval.expiresAt())
                        && approval.userId().equals(user.getName()) && approval.clientId().equals(request.getClientId())
                        && approval.redirectUri().equals(request.getRedirectUri()) && approval.state().equals(request.getState())
                        && approval.scopes().equals(request.getScopes())
                        && "S256".equals(request.getAdditionalParameters().get("code_challenge_method"))
                        && approval.codeChallenge().equals(request.getAdditionalParameters().get("code_challenge"))) {
                    session.removeAttribute(McpApproval.ATTRIBUTE);
                    return;
                }
            }
        }
        throw new OAuth2AuthorizationCodeRequestAuthenticationException(new OAuth2Error("access_denied"), request);
    }
}
