package com.janovel.domain.auth.app;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.client.web.HttpSessionOAuth2AuthorizedClientRepository;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.stereotype.Component;

@Component
public class OAuthLoginHandlers {

    private final OAuthUsers users;
    private final RefreshTokens refresh;
    private final AuthCookies cookies;
    private final AuthProperties properties;
    private final OAuthAuthorizationRequests authorizationRequests;

    public OAuthLoginHandlers(OAuthUsers users, RefreshTokens refresh, AuthCookies cookies, AuthProperties properties,
            OAuthAuthorizationRequests authorizationRequests) {
        this.users = users;
        this.refresh = refresh;
        this.cookies = cookies;
        this.properties = properties;
        this.authorizationRequests = authorizationRequests;
    }

    public void success(HttpServletRequest request, HttpServletResponse response, Authentication authentication)
            throws IOException {
        if (authentication instanceof OAuth2AuthenticationToken token) {
            new HttpSessionOAuth2AuthorizedClientRepository().removeAuthorizedClient(
                    token.getAuthorizedClientRegistrationId(), authentication, request, response);
        }
        authorizationRequests.closeIfIdle(request);
        if (!(authentication instanceof OAuth2AuthenticationToken token)
                || !"google".equals(token.getAuthorizedClientRegistrationId())
                || !(token.getPrincipal() instanceof OidcUser user)
                || !Boolean.TRUE.equals(user.getEmailVerified())
                || user.getEmail() == null || !user.getEmail().contains("@")
                || (!properties.allowedEmail().isEmpty() && !properties.allowedEmail().equalsIgnoreCase(user.getEmail()))
                || user.getSubject() == null || user.getSubject().isBlank()) {
            redirectFailure(response);
            return;
        }
        long userId;
        try {
            userId = users.findOrCreate("google", user.getSubject(), user.getEmail(), user.getFullName());
        } catch (DuplicateKeyException duplicateEmail) {
            redirectFailure(response);
            return;
        }
        if (!properties.allowedEmail().isEmpty() && !users.hasEmail(userId, properties.allowedEmail())) {
            redirectFailure(response);
            return;
        }
        // 진행 중인 갱신 응답과 이름이 같은 쿠키를 쓰면 새 로그인이 덮일 수 있다.
        cookies.setPending(response, refresh.issue(userId, AuthCookies.PENDING_TTL));
        response.sendRedirect(properties.frontendUrl());
    }

    public void failure(HttpServletRequest request, HttpServletResponse response) throws IOException {
        authorizationRequests.closeIfIdle(request);
        redirectFailure(response);
    }

    private void redirectFailure(HttpServletResponse response) throws IOException {
        response.sendRedirect(properties.frontendUrl() + "#/login?error=oauth");
    }
}
