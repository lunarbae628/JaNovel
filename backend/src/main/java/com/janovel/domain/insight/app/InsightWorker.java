package com.janovel.domain.insight.app;

import com.janovel.domain.insight.client.InsightModel;
import com.janovel.domain.insight.client.InsightReply;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** 서버마다 2초 간격으로 대기 중인 인사이트 분석을 잡아 가상 스레드에서 실행한다. 채팅의 `AiSlots`와 자리를 따로 둔다. */
@Component
public class InsightWorker {

    private static final Logger log = LoggerFactory.getLogger(InsightWorker.class);
    private static final int MAX_ERROR_LENGTH = 1_000;
    private static final Duration SHUTDOWN_WAIT = Duration.ofSeconds(10);

    private final InsightJobs jobs;
    private final InsightTargets targets;
    private final InsightModel model;
    private final StrategyJobs strategies;
    private final boolean enabled;
    private final Semaphore slots;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    public InsightWorker(InsightJobs jobs, InsightTargets targets, InsightModel model, StrategyJobs strategies,
                         @Value("${janovel.insight.worker.enabled:true}") boolean enabled,
                         @Value("${janovel.insight.concurrency.slots:4}") int slots) {
        if (slots < 1) throw new IllegalArgumentException("janovel.insight.concurrency.slots는 1 이상이어야 합니다.");
        this.jobs = jobs;
        this.targets = targets;
        this.model = model;
        this.strategies = strategies;
        this.enabled = enabled;
        this.slots = new Semaphore(slots);
    }

    @Scheduled(fixedDelayString = "PT2S")
    void poll() {
        if (!enabled) {
            return;
        }
        try {
            dispatch(Instant.now());
        } catch (RuntimeException exception) {
            log.warn("인사이트 작업을 잡지 못했습니다.", exception);
        }
    }

    /**
     * 빈 자리만큼 작업을 잡은 뒤 실행을 맡긴다. 모두 잡고 나서 실행하므로 한 번 도는 동안 같은 행을 두 번 잡지 않는다.
     * 중간에 잡기가 실패해도 이미 잡은 작업은 실행하고, 실행하지 못한 작업의 자리는 돌려준다.
     */
    public List<Future<?>> dispatch(Instant now) {
        jobs.expireStale(now);
        var claims = new ArrayList<Runnable>();
        while (slots.tryAcquire()) {
            Optional<Runnable> claim;
            try {
                claim = jobs.claim(now).<Runnable>map(job -> () -> run(job)).or(() -> strategies.claim(now));
            } catch (RuntimeException exception) {
                slots.release();
                log.warn("인사이트 작업을 잡지 못했습니다.", exception);
                break;
            }
            if (claim.isEmpty()) {
                slots.release();
                break;
            }
            claims.add(claim.get());
        }
        var tasks = new ArrayList<Future<?>>();
        for (var claim : claims) {
            try {
                tasks.add(executor.submit(() -> {
                    try {
                        claim.run();
                    } finally {
                        slots.release();
                    }
                }));
            } catch (RejectedExecutionException rejected) {
                // 꺼지는 중이다. 잡은 행은 임차가 지나면 다른 서버가 다시 잡는다.
                slots.release();
            }
        }
        return tasks;
    }

    int availableSlots() {
        return slots.availablePermits();
    }

    private void run(InsightJobs.Claim claim) {
        try {
            Optional<InsightTarget> target = targets.forRow(claim.id());
            if (target.isEmpty()) {
                jobs.fail(claim, "분석할 원본 공고나 지원 건이 없습니다.", Instant.now());
                return;
            }
            InsightTarget current = target.get();
            if (!current.inputHash().equals(claim.inputHash())) {
                jobs.inputChanged(claim, Instant.now());
                return;
            }
            InsightReply reply = model.analyze(claim.requestedBy(), current.input());
            if (!jobs.complete(claim, current, reply.insight(), reply.model(), Instant.now())) {
                log.info("인사이트 {}의 작업이 교체되거나 삭제되어 결과를 버립니다.", claim.id());
            }
        } catch (RuntimeException exception) {
            log.warn("인사이트 {} 분석에 실패했습니다.", claim.id(), exception);
            try {
                jobs.fail(claim, error(exception), Instant.now());
            } catch (RuntimeException recordFailure) {
                log.warn("인사이트 {} 실패를 기록하지 못했습니다.", claim.id(), recordFailure);
            }
        }
    }

    private static String error(RuntimeException exception) {
        String message = exception.getMessage() == null ? exception.getClass().getSimpleName()
                : exception.getClass().getSimpleName() + ": " + exception.getMessage();
        return message.length() <= MAX_ERROR_LENGTH ? message : message.substring(0, MAX_ERROR_LENGTH);
    }

    /**
     * 꺼질 때 진행 중 분석을 끊는다. 끊긴 작업이 DB 연결이 닫히기 전에 실패를 기록하도록 잠시 기다린다.
     * 기록된 작업은 다른 서버가 남은 시도를 이어 간다.
     */
    @PreDestroy
    void close() throws InterruptedException {
        executor.shutdownNow();
        if (!executor.awaitTermination(SHUTDOWN_WAIT.toMillis(), TimeUnit.MILLISECONDS)) {
            log.warn("인사이트 분석이 {} 안에 멈추지 않았습니다. 임차가 지나면 다른 서버가 다시 잡습니다.", SHUTDOWN_WAIT);
        }
    }
}
