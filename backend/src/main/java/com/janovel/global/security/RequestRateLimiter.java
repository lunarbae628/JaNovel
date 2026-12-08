package com.janovel.global.security;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class RequestRateLimiter {

    private static final long WINDOW = Duration.ofMinutes(1).toNanos();

    private final Map<Key, ArrayDeque<Long>> requests = new HashMap<>();

    public enum Target { LINK, IMAGE, CHAT, MCP }

    /** 허용하면 0, 거절하면 다음 허용 시점까지 올림한 초를 돌려준다. */
    public synchronized long recordRequest(long userId, Target target) {
        return recordRequest(userId, target, System.nanoTime());
    }

    synchronized long recordRequest(long userId, Target target, long now) {
        int limit = target == Target.MCP ? 30 : 10;
        var window = requests.computeIfAbsent(new Key(userId, target), key -> new ArrayDeque<>(limit));
        while (!window.isEmpty() && now - window.getFirst() >= WINDOW) {
            window.removeFirst();
        }
        if (window.size() == limit) {
            long remaining = WINDOW - (now - window.getFirst());
            return Math.ceilDiv(remaining, TimeUnit.SECONDS.toNanos(1));
        }
        window.addLast(now);
        return 0;
    }

    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    synchronized void removeExpired() {
        long now = System.nanoTime();
        requests.values().removeIf(window -> now - window.getLast() >= WINDOW);
    }

    private record Key(long userId, Target target) {
    }
}
