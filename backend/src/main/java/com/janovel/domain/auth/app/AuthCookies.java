package com.janovel.domain.auth.app;

import com.janovel.domain.auth.exception.AuthErrorCode;
import com.janovel.global.exception.CustomException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

@Component
public class AuthCookies {

    public static final String NAME = "janovel_refresh";
    public static final String PENDING_NAME = "janovel_oauth";
    static final Duration PENDING_TTL = Duration.ofMinutes(5);

    private final AuthProperties properties;

    public AuthCookies(AuthProperties properties) {
        this.properties = properties;
    }

    public void requireAllowedOrigin(HttpServletRequest request) {
        String origin = request.getHeader(HttpHeaders.ORIGIN);
        if (origin == null || !properties.allowedOrigins().contains(origin)) {
            throw new CustomException(AuthErrorCode.ORIGIN_NOT_ALLOWED);
        }
    }

    public void set(HttpServletResponse response, String token) {
        write(response, NAME, token, properties.refreshTokenTtl());
    }

    public void clear(HttpServletResponse response) {
        write(response, NAME, "", Duration.ZERO);
    }

    public void setPending(HttpServletResponse response, String token) {
        write(response, PENDING_NAME, token, PENDING_TTL);
    }

    public void clearPending(HttpServletResponse response) {
        write(response, PENDING_NAME, "", Duration.ZERO);
    }

    private void write(HttpServletResponse response, String name, String value, Duration ttl) {
        var cookie = ResponseCookie.from(name, value)
                .httpOnly(true)
                .secure(properties.secureCookie())
                .sameSite("Strict")
                .path("/api/auth")
                .maxAge(ttl)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
    }
}
