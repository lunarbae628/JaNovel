package com.janovel.domain.mcp.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import com.janovel.global.security.RequestRateLimiter;
import org.springframework.web.filter.OncePerRequestFilter;

final class RegistrationRateLimitFilter extends OncePerRequestFilter {
    private final RequestRateLimiter limits;

    RegistrationRateLimitFilter(RequestRateLimiter limits) {
        this.limits = limits;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !"POST".equals(request.getMethod())
                || !(request.getContextPath()+"/oauth2/register").equals(request.getRequestURI());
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
