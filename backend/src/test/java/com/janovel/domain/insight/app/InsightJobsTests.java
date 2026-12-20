package com.janovel.domain.insight.app;

import static org.assertj.core.api.Assertions.assertThat;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.insight.dto.PostingInsight;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
class InsightJobsTests {

    /** 다른 테스트가 남긴 대기 행보다 먼저 잡히도록 오래된 시각을 쓴다. */
    private static final Instant T0 = Instant.parse("2020-01-01T00:00:00Z");

    @Autowired
    private InsightJobs jobs;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private TestUsers users;
    @Autowired
    private TransactionTemplate transactions;

    private final List<Long> committedUsers = new ArrayList<>();

    @AfterEach
    void removeCommitted() {
        committedUsers.forEach(id -> jdbc.sql("DELETE FROM users WHERE id = ?").param(id).update());
    }

    static PostingInsight insight(String summary) {
        return new PostingInsight(summary, new PostingInsight.Company(new PostingInsight.Point("개요", List.of()),
                List.of()), List.of(), List.of(), List.of(), List.of(), List.of(), List.of());
    }

    private static String hash(String seed) {
        return HexFormat.of().formatHex(seed.repeat(32).getBytes()).substring(0, 64);
    }

    private static InsightTarget shared(String postingKey, String inputHash) {
        return new InsightTarget(true, postingKey, "백엔드개발", null, "샘플", LocalDate.parse("2026-12-24"),
                inputHash, null);
    }

    private static String postingKey() {
        return UUID.randomUUID().toString().replace("-", "").repeat(2);
    }

    private long rowId(String postingKey) {
        return jdbc.sql("SELECT id FROM posting_insights WHERE posting_key = :key")
                .param("key", postingKey).query(Long.class).single();
    }

    private String state(long id) {
        return jdbc.sql("SELECT job_state FROM posting_insights WHERE id = :id").param("id", id)
                .query(String.class).single();
    }

    private String summary(long id) {
        return jdbc.sql("SELECT payload ->> 'summary' FROM posting_insights WHERE id = :id").param("id", id)
                .query((rs, index) -> rs.getString(1)).list().getFirst();
    }

    private int starts(long userId) {
        return jdbc.sql("SELECT count(*) FROM insight_starts WHERE user_id = :userId").param("userId", userId)
                .query(Integer.class).single();
    }

    /** 내 행을 잡을 때까지 claim한다. 다른 테스트가 남긴 행이 먼저 잡혀도 결과가 흔들리지 않게 한다. */
    private Optional<InsightJobs.Claim> claimOwn(long id, Instant now) {
        for (int i = 0; i < 20; i++) {
            Optional<InsightJobs.Claim> claim = jobs.claim(now);
            if (claim.isEmpty() || claim.get().id() == id) {
                return claim;
            }
        }
        return Optional.empty();
    }

    @Test
    @DisplayName("같은 공유 대상을 두 요청이 동시에 분석하려 하면 한 번만 시작하고 다른 요청은 합류한다")
    void concurrentRequestsStartOnce() throws Exception {
        long user = users.create();
        committedUsers.add(user);
        String key = postingKey();
        var target = shared(key, hash("a"));
        var ready = new CountDownLatch(2);
        var go = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = new ArrayList<CompletableFuture<InsightJobs.Requested>>();
            for (int i = 0; i < 2; i++) {
                futures.add(CompletableFuture.supplyAsync(() -> {
                    ready.countDown();
                    try {
                        go.await();
                    } catch (InterruptedException interrupted) {
                        throw new IllegalStateException(interrupted);
                    }
                    return jobs.request(user, target, T0);
                }, executor));
            }
            ready.await();
            go.countDown();
            var results = futures.stream().map(CompletableFuture::join).toList();
            assertThat(results).containsExactlyInAnyOrder(InsightJobs.Requested.STARTED,
                    InsightJobs.Requested.JOINED);
        } finally {
            long id = rowId(key);
            assertThat(starts(user)).isEqualTo(1);
            assertThat(state(id)).isEqualTo("queued");
            jdbc.sql("DELETE FROM posting_insights WHERE id = :id").param("id", id).update();
        }
    }

    @Test
    @Transactional
    @DisplayName("같은 입력으로 7일이 지나기 전에는 다시 분석하지 않고 7일이 지나거나 입력이 바뀌면 다시 분석한다")
    void notDueWithinSevenDaysWithSameInput() {
        long user = users.create();
        String key = postingKey();
        assertThat(jobs.request(user, shared(key, hash("a")), T0)).isEqualTo(InsightJobs.Requested.STARTED);
        long id = rowId(key);
        var claim = claimOwn(id, T0).orElseThrow();
        assertThat(jobs.complete(claim, shared(key, hash("a")), insight("처음"), "gpt-6.2-sol", T0)).isTrue();
        assertThat(state(id)).isEqualTo("idle");

        Instant almost = T0.plus(Duration.ofDays(7)).minus(Duration.ofHours(1));
        assertThat(jobs.request(user, shared(key, hash("a")), almost)).isEqualTo(InsightJobs.Requested.NOT_DUE);
        assertThat(starts(user)).isEqualTo(1);
        assertThat(jobs.request(user, shared(key, hash("b")), almost)).isEqualTo(InsightJobs.Requested.STARTED);
        assertThat(jobs.request(user, shared(key, hash("b")), almost)).isEqualTo(InsightJobs.Requested.JOINED);
        assertThat(jobs.complete(claimOwn(id, almost).orElseThrow(), shared(key, hash("b")), insight("바뀐 입력"), "gpt-6.2-sol", almost)).isTrue();

        Instant week = almost.plus(Duration.ofDays(7));
        assertThat(jobs.request(user, shared(key, hash("b")), week.minusSeconds(1)))
                .isEqualTo(InsightJobs.Requested.NOT_DUE);
        assertThat(jobs.request(user, shared(key, hash("b")), week)).isEqualTo(InsightJobs.Requested.STARTED);
        assertThat(starts(user)).isEqualTo(3);
        assertThat(jdbc.sql("SELECT job_input_hash FROM posting_insights WHERE id = :id").param("id", id)
                .query(String.class).single()).isEqualTo(hash("b"));
    }

    @Test
    @DisplayName("대기 행 하나를 두 트랜잭션이 동시에 잡으려 하면 한쪽만 받고 다른 쪽은 기다리지 않고 지나간다")
    void twoClaimsNeverTakeSameRow() throws Exception {
        long user = users.create();
        committedUsers.add(user);
        String key = postingKey();
        jobs.request(user, shared(key, hash("a")), T0);
        long id = rowId(key);
        var claimed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = CompletableFuture.supplyAsync(() -> transactions.execute(status -> {
                Optional<InsightJobs.Claim> claim = claimOwn(id, T0);
                claimed.countDown();
                try {
                    release.await();
                } catch (InterruptedException interrupted) {
                    throw new IllegalStateException(interrupted);
                }
                return claim;
            }), executor);
            assertThat(claimed.await(10, TimeUnit.SECONDS)).isTrue();
            // 첫 트랜잭션이 행을 잠근 채로 있으므로, 둘째는 막히지 않고 내 행을 건너뛰어야 한다.
            var second = CompletableFuture.supplyAsync(() -> jobs.claim(T0), executor);
            Optional<InsightJobs.Claim> secondClaim;
            try {
                secondClaim = second.get(5, TimeUnit.SECONDS);
            } finally {
                release.countDown();
            }
            Optional<InsightJobs.Claim> firstClaim = first.get(10, TimeUnit.SECONDS);

            assertThat(firstClaim).map(InsightJobs.Claim::id).contains(id);
            assertThat(firstClaim).map(InsightJobs.Claim::requestedBy).contains(user);
            assertThat(secondClaim.map(InsightJobs.Claim::id)).isNotEqualTo(Optional.of(id));
            assertThat(claimOwn(id, T0)).isEmpty();
            assertThat(state(id)).isEqualTo("running");
        } finally {
            jdbc.sql("DELETE FROM posting_insights WHERE id = :id").param("id", id).update();
        }
    }

    @Test
    @Transactional
    @DisplayName("임차가 지난 분석 중 행은 다시 잡히고 두 번째 실패 뒤에는 실패로 남되 이전 결과는 지우지 않는다")
    void expiredLeaseIsReclaimedThenFails() {
        long user = users.create();
        String key = postingKey();
        jobs.request(user, shared(key, hash("a")), T0);
        long id = rowId(key);
        var previous = claimOwn(id, T0).orElseThrow();
        jobs.complete(previous, shared(key, hash("a")), insight("이전 결과"), "gpt-6.2-sol", T0);

        Instant start = T0.plus(Duration.ofHours(1));
        assertThat(jobs.request(user, shared(key, hash("b")), start)).isEqualTo(InsightJobs.Requested.STARTED);
        assertThat(claimOwn(id, start)).isPresent();
        assertThat(claimOwn(id, start.plus(Duration.ofMinutes(3)))).isEmpty();

        Instant expired = start.plus(Duration.ofMinutes(5));
        var second = claimOwn(id, expired).orElseThrow();
        assertThat(second.attempt()).isEqualTo(2);
        jobs.fail(second, "모델 오류", expired.plusSeconds(10));

        assertThat(state(id)).isEqualTo("failed");
        assertThat(summary(id)).isEqualTo("이전 결과");
        assertThat(claimOwn(id, expired.plus(Duration.ofHours(1)))).isEmpty();
        assertThat(jobs.request(user, shared(key, hash("b")), expired.plus(Duration.ofHours(1))))
                .isEqualTo(InsightJobs.Requested.STARTED);
    }

    @Test
    @Transactional
    @DisplayName("첫 실패는 다시 대기로 돌리고 두 번 시도한 뒤 임차가 지나면 실패로 바꾼다")
    void firstFailureRequeuesAndExhaustedLeaseExpires() {
        long user = users.create();
        String key = postingKey();
        jobs.request(user, shared(key, hash("a")), T0);
        long id = rowId(key);
        var first = claimOwn(id, T0).orElseThrow();
        assertThat(first.attempt()).isEqualTo(1);
        jobs.fail(first, "모델 오류", T0.plusSeconds(1));
        assertThat(state(id)).isEqualTo("queued");
        assertThat(summary(id)).isNull();

        claimOwn(id, T0.plusSeconds(2));
        jobs.expireStale(T0.plus(Duration.ofMinutes(3)));
        assertThat(state(id)).isEqualTo("running");
        assertThat(jobs.expireStale(T0.plus(Duration.ofMinutes(5)))).isPositive();
        assertThat(state(id)).isEqualTo("failed");
    }

    @Test
    @Transactional
    @DisplayName("전용 행을 잡은 뒤 지원 건이 지워지면 결과 저장은 예외 없이 아무 행도 바꾸지 않는다")
    void completeAfterApplicationDeletedIsNoop() {
        long user = users.create();
        long application = InsightWorkerTests.application(jdbc, user);
        var target = new InsightTarget(false, null, null, application, "샘플", null, hash("a"), null);
        assertThat(jobs.request(user, target, T0)).isEqualTo(InsightJobs.Requested.STARTED);
        long id = jdbc.sql("SELECT id FROM posting_insights WHERE application_id = :id").param("id", application)
                .query(Long.class).single();
        var claim = claimOwn(id, T0).orElseThrow();

        jdbc.sql("DELETE FROM applications WHERE id = :id").param("id", application).update();

        assertThat(jobs.complete(claim, target, insight("늦은 결과"), "gpt-6.2-sol", T0.plusSeconds(60))).isFalse();
        jobs.fail(claim, "늦은 실패", T0.plusSeconds(60));
    }

    @Test
    @Transactional
    @DisplayName("임차가 지나 다른 서버가 다시 잡은 뒤 도착한 첫 시도의 실패는 분석 중 상태를 바꾸지 않는다")
    void lateFailureFromExpiredLeaseIsIgnored() {
        long user = users.create();
        String key = postingKey();
        jobs.request(user, shared(key, hash("a")), T0);
        long id = rowId(key);
        var first = claimOwn(id, T0).orElseThrow();
        assertThat(first.attempt()).isEqualTo(1);
        Instant expired = T0.plus(Duration.ofMinutes(5));
        var second = claimOwn(id, expired).orElseThrow();
        assertThat(second.attempt()).isEqualTo(2);

        jobs.fail(first, "늦은 실패", expired.plusSeconds(1));

        assertThat(state(id)).isEqualTo("running");
        assertThat(jdbc.sql("SELECT job_error FROM posting_insights WHERE id = :id").param("id", id)
                .query((rs, index) -> rs.getString(1)).list().getFirst()).isNull();
        jobs.fail(second, "모델 오류", expired.plusSeconds(2));
        assertThat(state(id)).isEqualTo("failed");
    }

    @Test
    @DisplayName("다시 분석할 조건은 결과 없음, 실패, 입력 변경, 7일 경과다")
    void dueConditions() {
        Instant now = T0.plus(Duration.ofDays(3));
        assertThat(InsightJobs.due("idle", null, null, null, hash("a"), now)).isTrue();
        assertThat(InsightJobs.due("failed", "{}", hash("a"), T0, hash("a"), now)).isTrue();
        assertThat(InsightJobs.due("idle", "{}", hash("a"), T0, hash("b"), now)).isTrue();
        assertThat(InsightJobs.due("idle", "{}", hash("a"), T0, hash("a"), now)).isFalse();
        assertThat(InsightJobs.due("idle", "{}", hash("a"), T0, hash("a"), T0.plus(Duration.ofDays(7)))).isTrue();
    }

    @Test
    @Transactional
    @DisplayName("새 분석은 한국 시간 하루 20건까지 시작하고 합류는 세지 않으며 다음 날에는 다시 시작할 수 있다")
    void dailyStartLimitCountsSeoulDay() {
        long user = users.create();
        // T0는 한국 시간 2020-01-01 09:00이다. 10시간 전은 전날이라 세지 않는다.
        jdbc.sql("INSERT INTO insight_starts (user_id, started_at) VALUES (:id, :at)").param("id", user)
                .param("at", java.sql.Timestamp.from(T0.minus(Duration.ofHours(10)))).update();
        for (int i = 0; i < 18; i++) {
            jdbc.sql("INSERT INTO insight_starts (user_id, started_at) VALUES (:id, :at)").param("id", user)
                    .param("at", java.sql.Timestamp.from(T0.minusSeconds(60))).update();
        }
        String first = postingKey();
        String second = postingKey();

        assertThat(jobs.request(user, shared(first, hash("a")), T0)).isEqualTo(InsightJobs.Requested.STARTED);
        assertThat(jobs.request(user, shared(second, hash("a")), T0)).isEqualTo(InsightJobs.Requested.STARTED);
        assertThat(jobs.request(user, shared(first, hash("a")), T0)).isEqualTo(InsightJobs.Requested.JOINED);

        var overLimit = org.junit.jupiter.api.Assertions.assertThrows(com.janovel.global.exception.CustomException.class,
                () -> jobs.request(user, shared(postingKey(), hash("a")), T0));
        assertThat(overLimit.getErrorCode())
                .isEqualTo(com.janovel.domain.insight.exception.InsightErrorCode.INSIGHT_DAILY_LIMIT);

        Instant nextDay = Instant.parse("2020-01-01T15:00:00Z");
        assertThat(jobs.request(user, shared(postingKey(), hash("a")), nextDay)).isEqualTo(InsightJobs.Requested.STARTED);
    }

    @Test
    @Transactional
    @DisplayName("임차가 지난 작업의 늦은 성공은 재시도의 결과를 덮어쓰지 않는다")
    void expiredSuccessCannotReplaceRetry() {
        long user = users.create();
        String key = postingKey();
        jobs.request(user, shared(key, hash("a")), T0);
        long id = rowId(key);
        var first = claimOwn(id, T0).orElseThrow();
        Instant later = T0.plus(Duration.ofMinutes(5));
        var second = claimOwn(id, later).orElseThrow();
        assertThat(jobs.complete(second, shared(key, hash("b")), insight("새 결과"), "m", later.plusSeconds(1))).isTrue();
        assertThat(jobs.complete(first, shared(key, hash("a")), insight("옛 결과"), "m", later.plusSeconds(2))).isFalse();
        assertThat(summary(id)).isEqualTo("새 결과");
    }

    @Test
    @Transactional
    @DisplayName("새 요청에서 시도 번호가 다시 1이 되어도 이전 요청의 실패는 무시한다")
    void lateFailureCannotRequeueNewRequest() {
        long user = users.create();
        String key = postingKey();
        jobs.request(user, shared(key, hash("a")), T0);
        long id = rowId(key);
        var first = claimOwn(id, T0).orElseThrow();
        Instant later = T0.plus(Duration.ofMinutes(5));
        var retry = claimOwn(id, later).orElseThrow();
        jobs.complete(retry, shared(key, hash("a")), insight("재시도"), "m", later.plusSeconds(1));
        jobs.request(user, shared(key, hash("b")), later.plusSeconds(2));
        assertThat(claimOwn(id, later.plusSeconds(3))).map(InsightJobs.Claim::attempt).contains(1);
        jobs.fail(first, "늦은 실패", later.plusSeconds(4));
        assertThat(state(id)).isEqualTo("running");
    }
}
