package com.janovel.domain.application.app;

import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.global.jobs.OperationLeases;
import com.janovel.domain.application.app.PostingCache.Cached;
import com.janovel.domain.application.client.PostingModelClient;
import com.janovel.domain.application.dto.ImportedPosting;
import com.janovel.global.exception.CustomException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 링크 공고 가져오기 앞에서 저장한 추출 결과를 재사용한다. 다음 확인 시각 전에는 원문을 읽지 않고,
 * 지나면 원문을 다시 읽어 모델 입력이 같을 때 모델 없이 저장본을 쓴다. 같은 공고의 동시 요청은 하나의 추출을 함께 기다린다.
 */
@Service
public class PostingImports {

    /** 추출 규칙을 바꾸면 올린다. 설정한 모델 ID와 합쳐 추출기 버전이 된다. */
    static final int RULES_VERSION = 3;
    private static final Duration USUAL = Duration.ofHours(6);
    private static final Duration NEAR_DEADLINE = Duration.ofHours(1);
    private static final Duration NEAR_WINDOW = Duration.ofHours(24);
    private static final ZoneId KOREA = ZoneId.of("Asia/Seoul");

    private final PostingImportService service;
    private final PostingCache cache;
    private final PostingModelClient model;
    private final Clock clock;
    private final ConcurrentHashMap<String, CompletableFuture<Result>> inFlight = new ConcurrentHashMap<>();

    private OperationLeases leases;

    @Autowired
    void useSharedLeases(OperationLeases leases) {
        this.leases = leases;
    }

    @Autowired
    public PostingImports(PostingImportService service, PostingCache cache, PostingModelClient model) {
        this(service, cache, model, Clock.systemUTC());
    }

    public PostingImports(PostingImportService service, PostingCache cache, PostingModelClient model, Clock clock) {
        this.service = service;
        this.cache = cache;
        this.model = model;
        this.clock = clock;
    }

    public record Result(ImportedPosting posting, boolean reused) {
    }

    public Result importLink(long userId, String url, boolean refresh) {
        String key;
        try {
            key = PostingKeys.key(url);
        } catch (CustomException unidentifiable) {
            // 루트 주소처럼 같은 공고를 식별할 수 없는 주소는 저장하지 않는다. 주소 검사는 가져오기 서비스가 한다.
            return new Result(service.importPosting(userId, url, hash -> Optional.empty()).posting(), false);
        }
        String version = RULES_VERSION + ":" + model.model();
        Optional<Cached> stored = cache.find(key).filter(cached -> cached.extractorVersion().equals(version));
        if (!refresh && stored.isPresent() && clock.instant().isBefore(stored.get().refreshAfter())) {
            return new Result(stored.get().payload(), true);
        }
        var mine = new CompletableFuture<Result>();
        var running = inFlight.putIfAbsent(key, mine);
        if (running != null) {
            var joined = join(running);
            // 진행 중이던 확인이 저장본을 재사용했다면 다시 가져오기는 새 추출을 한 번 더 한다.
            return refresh && joined.reused() ? importLink(userId, url, true) : joined;
        }
        Result result;
        try (var lease = leases == null ? null : leases.acquire("posting:" + version + ":" + key, 1,
                Duration.ofSeconds(23), PostingErrorCode.POSTING_IMPORT_BUSY)) {
            Optional<Cached> shared = leases == null ? stored
                    : cache.find(key).filter(cached -> cached.extractorVersion().equals(version));
            result = shared.isPresent() && !shared.equals(stored) && clock.instant().isBefore(shared.get().refreshAfter())
                    ? new Result(shared.get().payload(), true)
                    : extract(userId, url, key, version, refresh ? Optional.empty() : stored);
        } catch (RuntimeException exception) {
            inFlight.remove(key, mine);
            mine.completeExceptionally(exception);
            throw exception;
        }
        // 기다리던 요청이 깨어나 다시 들어올 때 끝난 작업을 다시 만나지 않도록 먼저 지운다.
        inFlight.remove(key, mine);
        mine.complete(result);
        return result;
    }

    private Result extract(long userId, String url, String key, String version, Optional<Cached> stored) {
        var extraction = service.importPosting(userId, url, hash -> stored
                .filter(cached -> cached.inputHash().equals(hash))
                .map(Cached::payload));
        if (!extraction.complete()) {
            // 본문 이미지를 못 받은 결과는 다른 사용자에게 6시간 동안 보이지 않게 저장본을 바꾸지도 늘리지도 않는다.
            return new Result(extraction.posting(), false);
        }
        Instant now = clock.instant();
        Instant next = nextCheck(extraction.posting(), now);
        if (extraction.reused()) {
            cache.touch(key, now, next);
        } else {
            cache.save(key, PostingKeys.normalizeUrl(url), extraction.posting(), extraction.inputHash(), version, now, next);
        }
        return new Result(extraction.posting(), extraction.reused());
    }

    private static Result join(CompletableFuture<Result> future) {
        try {
            return future.join();
        } catch (CompletionException exception) {
            if (exception.getCause() instanceof RuntimeException cause) {
                throw cause;
            }
            throw exception;
        }
    }

    /** 확인 시각부터 6시간 뒤, 공고나 모집 직무 중 마감이 24시간 안이면 1시간 뒤에 다시 확인한다. */
    public static Instant nextCheck(ImportedPosting posting, Instant checkedAt) {
        var deadlines = new ArrayList<Instant>();
        deadline(posting.deadline(), posting.deadlineTime()).ifPresent(deadlines::add);
        if (posting.positions() != null) {
            for (var position : posting.positions()) {
                deadline(position.deadline(), position.deadlineTime()).ifPresent(deadlines::add);
            }
        }
        boolean near = deadlines.stream().anyMatch(deadline -> deadline.isBefore(checkedAt.plus(NEAR_WINDOW)));
        return checkedAt.plus(near ? NEAR_DEADLINE : USUAL);
    }

    private static Optional<Instant> deadline(String date, String time) {
        if (date == null || date.isBlank()) {
            return Optional.empty();
        }
        try {
            LocalTime at = time == null || time.isBlank() ? LocalTime.of(23, 59) : LocalTime.parse(time);
            return Optional.of(LocalDate.parse(date).atTime(at).atZone(KOREA).toInstant());
        } catch (DateTimeParseException exception) {
            return Optional.empty();
        }
    }
}
