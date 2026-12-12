package com.janovel.domain.mcp.auth;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.time.Instant;
import org.springframework.security.core.context.SecurityContextHolder;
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
    private static final String USED_STATE = McpApproval.ATTRIBUTE + ".usedState";

    // 같은 승인 재사용은 거절하되 다음 연결에는 이전 사용자의 인증을 적용하지 않는다.
    static Filter newConnection() {
        return (request, response, chain) -> {
            var http = (HttpServletRequest) request;
            var session = http.getSession(false);
            if (session != null && http.getRequestURI().equals(http.getContextPath() + "/oauth2/authorize")) {
                // 세션 승인을 소비한 뒤 코드가 DB에 저장될 때까지 연결 해제가 기다린다.
                synchronized (WebUtils.getSessionMutex(session)) {
                    var approval = (McpApproval) session.getAttribute(McpApproval.ATTRIBUTE);
                    var state = approval == null ? session.getAttribute(USED_STATE) : approval.state();
                    if ((approval == null || !Instant.now().isBefore(approval.expiresAt()))
                            && !java.util.Objects.equals(state, http.getParameter("state"))) {
                        SecurityContextHolder.clearContext();
                    }
                    chain.doFilter(request, response);
                }
                return;
            }
            chain.doFilter(request, response);
        };
    }

    static void consume(HttpSession session, McpApproval approval) {
        session.removeAttribute(McpApproval.ATTRIBUTE);
        session.setAttribute(USED_STATE, approval.state());
    }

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
                    consume(session, approval);
                    return;
                }
            }
        }
        throw new OAuth2AuthorizationCodeRequestAuthenticationException(new OAuth2Error("access_denied"), request);
    }
}
