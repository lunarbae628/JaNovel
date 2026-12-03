package com.janovel.domain.application.app;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class PostingImportRateLimiter {

    private static final int LIMIT = 10;
    private static final long WINDOW = Duration.ofMinutes(1).toNanos();

    private final Map<Key, ArrayDeque<Long>> requests = new HashMap<>();

    public enum Target { LINK, IMAGE }

    /** 허용하면 0, 거절하면 다음 허용 시점까지 올림한 초를 돌려준다. */
    public synchronized long recordRequest(long userId, Target target) {
        return recordRequest(userId, target, System.nanoTime());
    }

    synchronized long recordRequest(long userId, Target target, long now) {
        var window = requests.computeIfAbsent(new Key(userId, target), key -> new ArrayDeque<>(LIMIT));
        while (!window.isEmpty() && now - window.getFirst() >= WINDOW) {
            window.removeFirst();
        }
        if (window.size() == LIMIT) {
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
