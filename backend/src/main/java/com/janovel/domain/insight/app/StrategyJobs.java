package com.janovel.domain.insight.app;

import com.janovel.domain.chat.app.AiSubscriptions;
import com.janovel.domain.experience.app.Experiences;
import com.janovel.domain.insight.client.InsightModel;
import com.janovel.domain.insight.dto.ApplicationStrategy;
import com.janovel.domain.insight.dto.ApplicationStrategy.Advice;
import com.janovel.domain.insight.dto.ApplicationStrategy.Evidence;
import com.janovel.domain.insight.dto.PostingInsight;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

/** 공유 조사가 끝나면 신청한 지원 건별로 본인 경험만 읽는다. 원문은 작업 대기열에 복사하지 않는다. */
@Service
public class StrategyJobs {
    private static final Logger log = LoggerFactory.getLogger(StrategyJobs.class);
    private final JdbcClient jdbc;
    private final JsonMapper json;
    private final InsightTargets targets;
    private final Experiences experiences;
    private final AiSubscriptions subscriptions;
    private final InsightModel model;

    StrategyJobs(JdbcClient jdbc, JsonMapper json, InsightTargets targets, Experiences experiences,
                 AiSubscriptions subscriptions, InsightModel model) {
        this.jdbc = jdbc;
        this.json = json;
        this.targets = targets;
        this.experiences = experiences;
        this.subscriptions = subscriptions;
        this.model = model;
    }

    void enqueue(long user, long app, InsightTarget target, boolean waitForSurvey) {
        if (experienceKey(user).isEmpty()) return;
        jdbc.sql("""
                INSERT INTO application_strategies(application_id, user_id, insight_id, state, wait_for_survey)
                SELECT :app, :owner, id, 'queued', :waitForSurvey FROM posting_insights
                WHERE (application_id = :app AND :shared = false OR posting_key = :key AND role_key = :role)
                ON CONFLICT (application_id) DO UPDATE SET insight_id = excluded.insight_id, state = 'queued',
                    lease_until = NULL, updated_at = now(), wait_for_survey = excluded.wait_for_survey
                WHERE application_strategies.state NOT IN ('queued', 'running')
                   OR application_strategies.insight_id <> excluded.insight_id
                   OR excluded.wait_for_survey OR application_strategies.wait_for_survey
                """).param("app", app).param("owner", user).param("shared", target.shared())
                .param("waitForSurvey", waitForSurvey)
                .param("key", target.postingKey()).param("role", target.roleKey()).update();
    }

    private String experienceKey(long user) {
        return jdbc.sql("""
                SELECT coalesce(string_agg(id::text || ':' || version::text, ',' ORDER BY id), '')
                FROM experiences WHERE user_id = ?
                  AND btrim(action || result || situation || task || content) <> ''
                """).param(user).query(String.class).single();
    }

    ApplicationStrategy view(long user, long app, long insight, OffsetDateTime generatedAt, boolean surveyFailed) {
        String key = experienceKey(user);
        if (key.isEmpty()) return new ApplicationStrategy("empty", null);
        return jdbc.sql("""
                SELECT state, insight_id, result_insight_id, wait_for_survey, experience_key, insight_time, payload::text
                FROM application_strategies WHERE application_id = ? AND user_id = ?
                """).params(app, user).query((rs, i) -> {
            String state = rs.getString("state");
            // 작업 상태와 별개로 화면에 남은 조사와 경험에 맞는 마지막 성공 결과를 유지한다.
            String payload = rs.getString("payload");
            boolean sameSource = payload != null && rs.getLong("result_insight_id") == insight;
            if (sameSource && key.equals(rs.getString("experience_key"))
                    && generatedAt.isEqual(rs.getObject("insight_time", OffsetDateTime.class))) {
                return new ApplicationStrategy("done", json.readValue(payload, Advice.class));
            }
            // 실패한 조사를 기다리는 예약은 폴링하지 않고, 기존 조사로 다시 만들 수 있게 한다.
            if (rs.getLong("insight_id") != insight || (surveyFailed && rs.getBoolean("wait_for_survey"))) {
                return new ApplicationStrategy(sameSource ? "stale" : "none", null);
            }
            return new ApplicationStrategy("done".equals(state) ? "stale" : state, null);
        }).optional().orElseGet(() -> new ApplicationStrategy("none", null));
    }

    private record Claim(long app, long user, OffsetDateTime lease, String hash, OffsetDateTime time, String payload,
                         boolean shared) {}

    Optional<Runnable> claim(Instant now) {
        return jdbc.sql("""
                WITH next AS (
                    SELECT s.application_id FROM application_strategies s
                    JOIN posting_insights i ON i.id = s.insight_id
                    WHERE (s.state = 'queued' OR (s.state = 'running' AND s.lease_until <= ?))
                      AND (i.job_state = 'idle' OR (i.job_state = 'failed' AND NOT s.wait_for_survey))
                      AND i.payload IS NOT NULL
                    ORDER BY s.updated_at FOR UPDATE OF s SKIP LOCKED LIMIT 1
                )
                UPDATE application_strategies s SET state = 'running', lease_until = ?, wait_for_survey = false, updated_at = now()
                FROM next, posting_insights i WHERE s.application_id = next.application_id AND i.id = s.insight_id
                RETURNING s.application_id, s.user_id, s.lease_until, i.input_hash, i.generated_at, i.payload::text,
                          i.posting_key IS NOT NULL
                """).params(Timestamp.from(now), Timestamp.from(now.plus(InsightJobs.LEASE)))
                .query((rs, i) -> new Claim(rs.getLong(1), rs.getLong(2), rs.getObject(3, OffsetDateTime.class),
                        rs.getString(4), rs.getObject(5, OffsetDateTime.class), rs.getString(6), rs.getBoolean(7)))
                .optional().map(claim -> () -> run(claim));
    }

    private void run(Claim claim) {
        try {
            var target = targets.forStrategy(claim.user(), claim.app(), claim.shared());
            String key = experienceKey(claim.user());
            if (!subscriptions.isSubscriber(claim.user()) || key.isEmpty() || !target.inputHash().equals(claim.hash())) {
                fail(claim);
                return;
            }
            var saved = experiences.list(claim.user());
            // 전체 경험을 비교하되 항목 수가 많은 계정도 입력 길이에 맞춰 각 필드를 균등하게 줄인다.
            int limit = 240_000 / Math.max(1, saved.size() * 5);
            var examples = saved.stream().map(e -> new StrategyInput.Experience(e.title(),
                    List.of(e.action(), e.result(), e.situation(), e.task(), e.content()).stream()
                            .filter(s -> !s.isBlank()).map(s -> s.substring(0, Math.min(s.length(), limit))).toList()))
                    .filter(e -> !e.details().isEmpty()).toList();
            var input = new StrategyInput(target.input().company(), target.input().role(),
                    json.readValue(claim.payload(), PostingInsight.class), examples);
            if (examples.isEmpty()) {
                fail(claim);
                return;
            }
            Advice advice = verify(model.advise(claim.user(), input), input);
            if (!key.equals(experienceKey(claim.user())) || !subscriptions.isSubscriber(claim.user())) {
                fail(claim);
                return;
            }
            int changed = jdbc.sql("""
                    UPDATE application_strategies s SET state='done', payload=?::jsonb, experience_key=?,
                        result_insight_id=s.insight_id, insight_time=?, lease_until=NULL, updated_at=now()
                    FROM posting_insights i WHERE i.id=s.insight_id AND i.generated_at=?
                        AND s.application_id=? AND s.user_id=? AND s.lease_until=?
                    """).params(json.writeValueAsString(advice), key, claim.time(), claim.time(),
                    claim.app(), claim.user(), claim.lease()).update();
            if (changed == 0) fail(claim);
        } catch (RuntimeException error) {
            // 파싱 예외에 사용자 본문이 담길 수 있다.
            log.warn("지원 건 {}의 개인 전략 생성 실패 ({})", claim.app(), error.getClass().getSimpleName());
            fail(claim);
        }
    }

    private void fail(Claim claim) {
        jdbc.sql("""
                UPDATE application_strategies SET state='failed', lease_until=NULL, updated_at=now()
                WHERE application_id=? AND user_id=? AND lease_until=?
                """).params(claim.app(), claim.user(), claim.lease()).update();
    }

    private static Advice verify(Advice advice, StrategyInput input) {
        if (advice == null || advice.strengths() == null || advice.strengths().isEmpty()
                || advice.strengths().size() > 3 || advice.strengths().stream().anyMatch(StrategyJobs::invalid)
                || invalid(advice.direction()) || invalid(advice.writing()) || invalid(advice.interview())
                || invalid(advice.gap()) || advice.evidence() == null) {
            throw new IllegalArgumentException("전략 형식 오류");
        }
        // 입력 목록의 각 위치는 본인의 저장 경험 한 건이다. 제목이 같아도 서로 다른 경험일 수 있다.
        var evidence = new LinkedHashMap<Integer, Evidence>();
        for (var item : advice.evidence()) {
            if (item == null || invalid(item.quote())) continue;
            for (int i = 0; i < input.experiences().size(); i++) {
                var example = input.experiences().get(i);
                if (example.title().equals(item.title()) && example.details().stream().anyMatch(s -> s.contains(item.quote()))) {
                    evidence.putIfAbsent(i, item);
                    break;
                }
            }
            if (evidence.size() == 3) break;
        }
        if (evidence.isEmpty()) throw new IllegalArgumentException("확인할 수 없는 경험 근거");
        return new Advice(advice.direction(), advice.strengths(), advice.gap(), advice.writing(), advice.interview(),
                List.copyOf(evidence.values()));
    }

    private static boolean invalid(String text) {
        return text == null || text.isBlank() || text.length() > 600 || text.indexOf(0) >= 0;
    }
}
