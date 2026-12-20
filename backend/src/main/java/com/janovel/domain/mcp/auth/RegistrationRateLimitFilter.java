package com.janovel.domain.mcp.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import com.janovel.global.security.RequestRateLimiter;
import com.janovel.domain.device.auth.DeviceGrant;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

final class RegistrationRateLimitFilter extends OncePerRequestFilter {
    private static final PathPatternRequestMatcher REGISTER = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/oauth2/register");
    private final RequestRateLimiter limits;

    RegistrationRateLimitFilter(RequestRateLimiter limits) {
        this.limits = limits;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !REGISTER.matches(request) && !DeviceGrant.AUTHORIZE.matches(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        long retry = limits.registerClient(request.getRemoteAddr());
        if (retry == 0) {
            chain.doFilter(request, response);
        } else {
            response.setHeader("Retry-After", Long.toString(retry));
            response.setStatus(429);
        }
    }
}
