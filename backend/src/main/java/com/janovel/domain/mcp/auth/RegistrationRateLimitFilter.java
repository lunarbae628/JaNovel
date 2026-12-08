package com.janovel.domain.mcp.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import org.springframework.web.filter.OncePerRequestFilter;

final class RegistrationRateLimitFilter extends OncePerRequestFilter {
    private final Map<String, ArrayDeque<Long>> hits = new HashMap<>();
    private static final long WINDOW = Duration.ofHours(1).toNanos();
    private long lastCleanup = System.nanoTime();

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !"POST".equals(request.getMethod())
                || !(request.getContextPath()+"/oauth2/register").equals(request.getRequestURI());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        long retry = record(request.getRemoteAddr());
        if (retry == 0) {
            chain.doFilter(request, response);
        } else {
            response.setHeader("Retry-After", Long.toString(retry));
            response.setStatus(429);
        }
    }

    private synchronized long record(String ip) {
        long now = System.nanoTime();
        if (now - lastCleanup >= WINDOW) {
            hits.values().removeIf(queue -> now - queue.getLast() >= WINDOW);
            lastCleanup = now;
        }
        var queue = hits.computeIfAbsent(ip, key -> new ArrayDeque<>());
        while (!queue.isEmpty() && now - queue.getFirst() >= WINDOW) queue.removeFirst();
        if (queue.size() == 20) return Math.ceilDiv(WINDOW - (now - queue.getFirst()), 1_000_000_000L);
        queue.addLast(now);
        return 0;
    }
}
