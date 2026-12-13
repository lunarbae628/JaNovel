package com.janovel.domain.mcp.auth;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authentication.AuthenticationProvider;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationException;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

@Component
class McpApprovalValidator {
    private final McpPendingApprovals pending;

    McpApprovalValidator(McpPendingApprovals pending) {
        this.pending = pending;
    }

    Filter newConnection() {
        return (request, response, chain) -> {
            var http = (HttpServletRequest) request;
            if (http.getRequestURI().equals(http.getContextPath() + "/oauth2/authorize")) {
                pending.find(http).ifPresent(approval -> {
                    http.setAttribute(McpApproval.ATTRIBUTE, approval);
                    var user = Long.toString(approval.userId());
                    var context = SecurityContextHolder.createEmptyContext();
                    context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(user, null, List.of()));
                    SecurityContextHolder.setContext(context);
                });
            }
            chain.doFilter(request, response);
        };
    }

    // Spring의 사전 검증 필터는 코드 저장보다 먼저 끝난다. 공급자가 코드를 저장할 때까지 잠금을 유지한다.
    @Transactional
    public Authentication authorize(AuthenticationProvider provider, Authentication authentication) {
        var request = (OAuth2AuthorizationCodeRequestAuthenticationToken) authentication;
        var user = (Authentication) request.getPrincipal();
        if (user == null || !user.isAuthenticated() || user instanceof AnonymousAuthenticationToken) {
            return provider.authenticate(request);
        }
        var servlet = ((ServletRequestAttributes) RequestContextHolder.currentRequestAttributes()).getRequest();
        var approval = (McpApproval) servlet.getAttribute(McpApproval.ATTRIBUTE);
        if (approval != null && Long.toString(approval.userId()).equals(user.getName())
                && approval.clientId().equals(request.getClientId()) && approval.redirectUri().equals(request.getRedirectUri())
                && approval.state().equals(request.getState()) && approval.scopes().equals(request.getScopes())
                && "S256".equals(request.getAdditionalParameters().get("code_challenge_method"))
                && approval.codeChallenge().equals(request.getAdditionalParameters().get("code_challenge"))
                && pending.consume(servlet, approval)) {
            return provider.authenticate(request);
        }
        throw new OAuth2AuthorizationCodeRequestAuthenticationException(new OAuth2Error("access_denied"), request);
    }
}
