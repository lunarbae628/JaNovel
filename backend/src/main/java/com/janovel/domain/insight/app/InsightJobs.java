package com.janovel.domain.insight.app;

import com.janovel.domain.insight.dto.PostingInsight;
import com.janovel.domain.insight.exception.InsightErrorCode;
import com.janovel.global.exception.CustomException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Objects;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * 인사이트 분석 작업 상태를 DB에 둔다. Blue/Green 두 슬롯이 함께 떠도 같은 키의 분석이 한 번만 돌게,
 * 요청은 키별 행 잠금으로, 작업 선점은 `FOR UPDATE SKIP LOCKED`와 임차 기한으로 직렬화한다.
 */
@Service
public class InsightJobs {

    static final Duration LEASE = Duration.ofMinutes(4);
    static final int MAX_ATTEMPTS = 2;
    static final Duration REFRESH_AFTER = Duration.ofDays(7);
    static final int DAILY_STARTS = 20;
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public InsightJobs(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public enum Requested { STARTED, JOINED, NOT_DUE }

    /**
     * 작업기가 잡은 행. 입력은 저장하지 않으므로 작업기가 {@link InsightTargets#forRow}로 다시 계산한다.
     * 새 요청마다 시도 번호가 1부터 시작하므로 DB가 돌려준 임차 기한까지 대조한다.
     */
    public record Claim(long id, Long requestedBy, int attempt, Instant leaseUntil, String inputHash) {
    }

    private record Row(long id, String jobState, String payload, String inputHash, Instant generatedAt) {
    }

    /**
     * 대상의 행을 만들거나 잠그고, 다시 분석할 조건이면 대기로 바꾼다. 새로 시작할 때만 `insight_starts`에 한 행을 남긴다.
     */
    @Transactional
    public Requested request(long userId, InsightTarget target, Instant now) {
        Row row = lock(target);
        if ("queued".equals(row.jobState()) || "running".equals(row.jobState())) {
            return Requested.JOINED;
        }
        if (!due(row.jobState(), row.payload(), row.inputHash(), row.generatedAt(), target.inputHash(), now)) {
            return Requested.NOT_DUE;
        }
        checkDailyLimit(userId, now);
        jdbc.sql("""
                UPDATE posting_insights SET job_state = 'queued', job_input_hash = :inputHash,
                    job_requested_by = :userId, job_attempts = 0, lease_until = NULL, job_error = NULL,
                    updated_at = :now
                WHERE id = :id
                """)
                .param("id", row.id())
                .param("inputHash", target.inputHash())
                .param("userId", userId)
                .param("now", Timestamp.from(now))
                .update();
        jdbc.sql("INSERT INTO insight_starts (user_id, started_at) VALUES (:userId, :now)")
                .param("userId", userId)
                .param("now", Timestamp.from(now))
                .update();
        return Requested.STARTED;
    }

    /**
     * 새 분석을 시작하기 전에 사용자별 하루(한국 시간) 시작 건수를 확인한다. 같은 사용자의 요청이 겹쳐도 넘지 않게
     * 사용자 행을 잠근 채 세고, 시작 기록은 같은 트랜잭션에서 남긴다. 합류와 다시 분석할 수 없는 요청은 여기에 오지 않는다.
     */
    private void checkDailyLimit(long userId, Instant now) {
        jdbc.sql("SELECT id FROM users WHERE id = :userId FOR NO KEY UPDATE").param("userId", userId)
                .query(Long.class).optional();
        Instant dayStart = now.atZone(SEOUL).toLocalDate().atStartOfDay(SEOUL).toInstant();
        int started = jdbc.sql("SELECT count(*) FROM insight_starts WHERE user_id = :userId AND started_at >= :dayStart")
                .param("userId", userId)
                .param("dayStart", Timestamp.from(dayStart))
                .query(Integer.class).single();
        if (started >= DAILY_STARTS) {
            throw new CustomException(InsightErrorCode.INSIGHT_DAILY_LIMIT);
        }
    }

    /** 행이 없으면 만들고 잠근다. 동시에 처음 요청해도 키 유일 제약에서 한쪽이 기다렸다가 같은 행을 잠근다. */
    private Row lock(InsightTarget target) {
        if (target.shared()) {
            jdbc.sql("""
                    INSERT INTO posting_insights (posting_key, role_key)
                    VALUES (:postingKey, :roleKey)
                    ON CONFLICT (posting_key, role_key) DO NOTHING
                    """)
                    .param("postingKey", target.postingKey())
                    .param("roleKey", target.roleKey())
                    .update();
            return select("posting_key = :postingKey AND role_key = :roleKey")
                    .param("postingKey", target.postingKey())
                    .param("roleKey", target.roleKey())
                    .query((rs, index) -> row(rs))
                    .single();
        }
        jdbc.sql("""
                INSERT INTO posting_insights (application_id) VALUES (:applicationId)
                ON CONFLICT (application_id) DO NOTHING
                """)
                .param("applicationId", target.applicationId())
                .update();
        return select("application_id = :applicationId")
                .param("applicationId", target.applicationId())
                .query((rs, index) -> row(rs))
                .single();
    }

    private JdbcClient.StatementSpec select(String where) {
        return jdbc.sql("SELECT id, job_state, payload, input_hash, generated_at FROM posting_insights WHERE "
                + where + " FOR UPDATE");
    }

    private static Row row(java.sql.ResultSet rs) throws java.sql.SQLException {
        Timestamp generatedAt = rs.getTimestamp("generated_at");
        return new Row(rs.getLong("id"), rs.getString("job_state"), rs.getString("payload"),
                rs.getString("input_hash"), generatedAt == null ? null : generatedAt.toInstant());
    }

    /** 다시 분석할 조건. 결과가 없거나 실패했거나, 입력 해시가 바뀌었거나, 생성 후 7일이 지났을 때다. */
    public static boolean due(String jobState, String payload, String inputHash, Instant generatedAt,
                              String currentHash, Instant now) {
        if (payload == null || "failed".equals(jobState)) {
            return true;
        }
        if (!Objects.equals(inputHash, currentHash)) {
            return true;
        }
        return generatedAt == null || !now.isBefore(generatedAt.plus(REFRESH_AFTER));
    }

    /** 대기 행이나 임차가 지나 다시 시도할 수 있는 분석 중 행 하나를 잡는다. 다른 서버가 잠근 행은 건너뛴다. */
    public Optional<Claim> claim(Instant now) {
        return jdbc.sql("""
                UPDATE posting_insights SET job_state = 'running', lease_until = :leaseUntil,
                    job_attempts = job_attempts + 1, updated_at = :now
                WHERE id = (
                    SELECT id FROM posting_insights
                    WHERE job_state = 'queued'
                       OR (job_state = 'running' AND lease_until < :now AND job_attempts < :maxAttempts)
                    ORDER BY updated_at, id
                    LIMIT 1
                    FOR UPDATE SKIP LOCKED)
                RETURNING id, job_requested_by, job_attempts, lease_until, job_input_hash
                """)
                .param("now", Timestamp.from(now))
                .param("leaseUntil", Timestamp.from(now.plus(LEASE)))
                .param("maxAttempts", MAX_ATTEMPTS)
                .query((rs, index) -> new Claim(rs.getLong("id"), (Long) rs.getObject("job_requested_by"),
                        rs.getInt("job_attempts"), rs.getTimestamp("lease_until").toInstant(),
                        rs.getString("job_input_hash")))
                .optional();
    }

    /** 이미지 공고를 찾는 회사·마감일은 분석한 결과와 함께 교체한다. 늦은 응답은 무시한다. */
    public boolean complete(Claim claim, InsightTarget target, PostingInsight insight, String model, Instant now) {
        return jdbc.sql("""
                UPDATE posting_insights SET payload = CAST(:payload AS jsonb), input_hash = :inputHash,
                    company_key = :companyKey, deadline = :deadline,
                    model = :model, generated_at = :now, job_state = 'idle', lease_until = NULL, job_error = NULL,
                    updated_at = :now
                WHERE id = :id AND job_state = 'running' AND job_attempts = :attempt AND lease_until = :leaseUntil
                """)
                .param("id", claim.id())
                .param("attempt", claim.attempt())
                .param("leaseUntil", Timestamp.from(claim.leaseUntil()))
                .param("payload", json.writeValueAsString(insight))
                .param("inputHash", target.inputHash())
                .param("companyKey", target.shared() ? target.companyKey() : null)
                .param("deadline", target.shared() ? target.deadline() : null)
                .param("model", model)
                .param("now", Timestamp.from(now))
                .update() > 0;
    }

    /**
     * 실패를 기록한다. 시도가 남았으면 다시 대기로, 아니면 실패로 둔다. 이전 결과는 그대로 둔다.
     * 다른 서버가 다시 잡은 뒤 도착한 늦은 실패는 무시한다.
     */
    public void fail(Claim claim, String error, Instant now) {
        recordFailure(claim, error, now, claim.attempt() < MAX_ATTEMPTS);
    }

    public void inputChanged(Claim claim, Instant now) {
        recordFailure(claim, "요청한 공고 내용이 바뀌었습니다.", now, false);
    }

    private void recordFailure(Claim claim, String error, Instant now, boolean retry) {
        jdbc.sql("""
                UPDATE posting_insights
                SET job_state = :state,
                    job_error = :error, lease_until = NULL, updated_at = :now
                WHERE id = :id AND job_state = 'running' AND job_attempts = :attempt AND lease_until = :leaseUntil
                """)
                .param("id", claim.id())
                .param("attempt", claim.attempt())
                .param("leaseUntil", Timestamp.from(claim.leaseUntil()))
                .param("error", error)
                .param("state", retry ? "queued" : "failed")
                .param("now", Timestamp.from(now))
                .update();
    }

    /** 시도를 다 쓴 채 임차가 지난 분석 중 행을 실패로 바꾼다. 서버가 분석 중에 꺼진 경우다. */
    public int expireStale(Instant now) {
        return jdbc.sql("""
                UPDATE posting_insights
                SET job_state = 'failed', job_error = '분석 임차 기한이 지났습니다.', lease_until = NULL, updated_at = :now
                WHERE job_state = 'running' AND lease_until < :now AND job_attempts >= :maxAttempts
                """)
                .param("now", Timestamp.from(now))
                .param("maxAttempts", MAX_ATTEMPTS)
                .update();
    }
}
