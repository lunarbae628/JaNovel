package com.janovel.domain.insight.app;

import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.task.AsyncTaskExecutor;
import org.springframework.core.task.TaskRejectedException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/** 등록 커밋 콜백이 DB 연결을 반납할 때까지 기다리지 않고 다른 스레드에서 분석을 예약한다. */
@Component
public class AutomaticInsights {
    private static final Logger log = LoggerFactory.getLogger(AutomaticInsights.class);
    private final AsyncTaskExecutor executor;
    private final TransactionTemplate transactions;
    private final Set<Long> pending = ConcurrentHashMap.newKeySet();

    AutomaticInsights(@Qualifier("applicationTaskExecutor") AsyncTaskExecutor executor, TransactionTemplate transactions) {
        this.executor = executor;
        this.transactions = transactions;
    }

    public boolean pending(long applicationId) {
        return pending.contains(applicationId);
    }

    void submit(long applicationId, Runnable request) {
        pending.add(applicationId);
        try {
            executor.execute(() -> {
                try {
                    transactions.executeWithoutResult(status -> request.run());
                } catch (RuntimeException error) {
                    // 등록은 이미 끝났다. 한도 초과나 대기열 오류가 있어도 수동 요청은 남긴다.
                    log.warn("지원 건 {}의 자동 분석을 시작하지 못했습니다. {}", applicationId, error.getClass().getSimpleName());
                } finally {
                    pending.remove(applicationId);
                }
            });
        } catch (TaskRejectedException error) {
            pending.remove(applicationId);
            log.warn("지원 건 {}의 자동 분석 예약이 거절됐습니다.", applicationId);
        }
    }
}
