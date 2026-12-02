package com.janovel.domain.auth.app;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.io.Serializable;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import org.springframework.security.oauth2.client.web.AuthorizationRequestRepository;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.util.WebUtils;

@Component
public class OAuthAuthorizationRequests implements AuthorizationRequestRepository<OAuth2AuthorizationRequest> {

    private static final String KEY = OAuthAuthorizationRequests.class.getName();
    private static final Duration TTL = Duration.ofMinutes(5);
    private static final int MAX_REQUESTS = 4;

    @Override
    public OAuth2AuthorizationRequest loadAuthorizationRequest(HttpServletRequest request) {
        return find(request, false);
    }

    @Override
    public void saveAuthorizationRequest(OAuth2AuthorizationRequest authorization, HttpServletRequest request,
            HttpServletResponse response) {
        if (authorization == null) {
            removeAuthorizationRequest(request, response);
            return;
        }
        HttpSession session = request.getSession();
        synchronized (WebUtils.getSessionMutex(session)) {
            var pending = pending(session);
            if (!pending.containsKey(authorization.getState()) && pending.size() >= MAX_REQUESTS) {
                pending.pollFirstEntry();
            }
            pending.put(authorization.getState(), new Pending(authorization, Instant.now().plus(TTL)));
            session.setAttribute(KEY, pending);
        }
    }

    @Override
    public OAuth2AuthorizationRequest removeAuthorizationRequest(HttpServletRequest request, HttpServletResponse response) {
        return find(request, true);
    }

    public void closeIfIdle(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session != null) {
            synchronized (WebUtils.getSessionMutex(session)) {
                if (pending(session).isEmpty()) session.invalidate();
            }
        }
    }

    private OAuth2AuthorizationRequest find(HttpServletRequest request, boolean remove) {
        HttpSession session = request.getSession(false);
        String state = request.getParameter("state");
        if (session == null || state == null) return null;
        synchronized (WebUtils.getSessionMutex(session)) {
            var pending = pending(session);
            var found = remove ? pending.remove(state) : pending.get(state);
            return found == null ? null : found.request();
        }
    }

    @SuppressWarnings("unchecked")
    private static LinkedHashMap<String, Pending> pending(HttpSession session) {
        var requests = (LinkedHashMap<String, Pending>) session.getAttribute(KEY);
        if (requests == null) return new LinkedHashMap<>();
        Instant now = Instant.now();
        requests.values().removeIf(item -> !now.isBefore(item.expiresAt()));
        return requests;
    }

    private record Pending(OAuth2AuthorizationRequest request, Instant expiresAt) implements Serializable {
    }
}
