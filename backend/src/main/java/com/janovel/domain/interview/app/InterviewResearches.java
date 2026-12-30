package com.janovel.domain.interview.app;

import static com.janovel.domain.application.exception.ApplicationErrorCode.APPLICATION_NOT_FOUND;
import static com.janovel.domain.interview.exception.InterviewErrorCode.INTERVIEW_MATERIAL_CHANGED;

import com.janovel.domain.chat.app.AiSlots;
import com.janovel.domain.interview.client.InterviewQuestionModel;
import com.janovel.domain.interview.dto.InterviewResearch;
import com.janovel.global.exception.CustomException;
import com.janovel.global.security.RequestRateLimiter;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.task.AsyncTaskExecutor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

@Service
public class InterviewResearches {
    private static final Logger log = LoggerFactory.getLogger(InterviewResearches.class);
    private final JdbcClient jdbc;
    private final AiSlots slots;
    private final InterviewQuestionModel model;
    private final JsonMapper json;
    private final AsyncTaskExecutor executor;
    private final RequestRateLimiter limits;

    public InterviewResearches(JdbcClient jdbc, AiSlots slots, InterviewQuestionModel model, JsonMapper json,
                               @Qualifier("applicationTaskExecutor") AsyncTaskExecutor executor, RequestRateLimiter limits) {
        this.jdbc = jdbc;
        this.slots = slots;
        this.model = model;
        this.json = json;
        this.executor = executor;
        this.limits = limits;
    }

    private record Target(long user, String company, String role) {}

    private Target target(long user, long application) {
        return jdbc.sql("SELECT trim(company),trim(role) FROM applications WHERE user_id=? AND id=?")
                .params(user, application).query((rs, i) -> new Target(user, rs.getString(1),rs.getString(2)))
                .optional().orElseThrow(() -> new CustomException(APPLICATION_NOT_FOUND));
    }

    public InterviewResearch.View view(long user, long application) {
        return view(target(user, application));
    }

    private InterviewResearch.View view(Target target) {
        return jdbc.sql("""
                SELECT CASE WHEN status='running' AND researched_at <= now()-interval '2 minutes'
                            THEN 'failed' ELSE status END AS status, findings, researched_at
                FROM interview_research
                WHERE user_id=? AND company=? AND role=? AND researched_at > now()-interval '7 days'
                """).params(target.user(),target.company(),target.role()).query((row,i) -> {
            String status = row.getString("status");
            if (!"ready".equals(status)) return new InterviewResearch.View(status, null, List.of());
            return new InterviewResearch.View(status, row.getObject("researched_at", OffsetDateTime.class),
                    json.readValue(row.getString("findings"), InterviewResearch.class).findings());
        }).optional().orElseGet(() -> new InterviewResearch.View("none", null, List.of()));
    }

    // 등록과 질문 생성이 서로 다른 서버에서 동시에 시작해도 한 요청만 검색한다.
    private OffsetDateTime claim(Target target) {
        return jdbc.sql("""
                INSERT INTO interview_research(user_id,company,role,findings,status) VALUES (?,?,?,'{"findings":[]}','running')
                ON CONFLICT(user_id,company,role) DO UPDATE
                    SET status='running', findings=excluded.findings, researched_at=now()
                WHERE interview_research.status='failed' OR interview_research.researched_at <= now()-interval '7 days'
                   OR (interview_research.status='running' AND interview_research.researched_at <= now()-interval '2 minutes')
                RETURNING researched_at
                """).params(target.user(),target.company(),target.role()).query(OffsetDateTime.class).optional().orElse(null);
    }

    public void prepare(long user, long application) {
        if (!model.available()) return;
        try {
            var target = target(user, application);
            var start = claim(target);
            if (start == null) return;
            try {
                if (limits.recordRequest(user, RequestRateLimiter.Target.INTERVIEW_RESEARCH) > 0) {
                    fail(target, start);
                    return;
                }
                executor.execute(() -> {
                    try {
                        run(target, application, start, null);
                    } catch (RuntimeException error) {
                        log.warn("지원 건 {}의 면접 자료 조사 실패: {}", application, error.getClass().getSimpleName());
                    }
                });
            } catch (RuntimeException error) {
                fail(target, start);
                throw error;
            }
        } catch (RuntimeException error) {
            log.warn("지원 건 {}의 면접 자료 조사 예약 실패: {}", application, error.getClass().getSimpleName());
        }
    }

    public InterviewResearch.Summary research(long user, long application, UUID requestId) {
        var target = target(user, application);
        var start = claim(target);
        if (start != null) return run(target, application, start, requestId);
        var current = view(target);
        return new InterviewResearch.Summary(current.findings().size(), "running".equals(current.status()));
    }

    private InterviewResearch.Summary run(Target target, long application, OffsetDateTime start, UUID requestId) {
        try {
            InterviewResearch result;
            try (var slot = slots.acquire()) {
                result = model.research(target.user(), target.company(), target.role(), cancelled(application, requestId));
            }
            if (!target.equals(target(target.user(), application))) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
            int saved = jdbc.sql("""
                    UPDATE interview_research SET findings=?::jsonb, status='ready', researched_at=now()
                    WHERE user_id=? AND company=? AND role=? AND status='running' AND researched_at=?
                    """).params(json.writeValueAsString(result),target.user(),target.company(),target.role(),start).update();
            if (saved == 0) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
            return new InterviewResearch.Summary(result.findings().size(), false);
        } catch (RuntimeException error) {
            fail(target, start);
            throw error;
        }
    }

    private void fail(Target target, OffsetDateTime start) {
        jdbc.sql("""
                UPDATE interview_research SET status='failed'
                WHERE user_id=? AND company=? AND role=? AND status='running' AND researched_at=?
                """).params(target.user(),target.company(),target.role(),start).update();
    }

    public void cancel(long user, long application, UUID requestId) {
        target(user, application);
        jdbc.sql("INSERT INTO interview_cancellations(application_id,request_id) VALUES (?,?) ON CONFLICT DO NOTHING")
                .params(application,requestId).update();
    }

    public BooleanSupplier cancelled(long application, UUID requestId) {
        if (requestId == null) return null;
        return () -> jdbc.sql("SELECT EXISTS(SELECT 1 FROM interview_cancellations WHERE application_id=? AND request_id=?)")
                .params(application,requestId).query(Boolean.class).single();
    }

    @Scheduled(fixedDelayString = "PT10M")
    public void expire() {
        jdbc.sql("DELETE FROM interview_cancellations WHERE created_at < now()-interval '10 minutes'").update();
        jdbc.sql("DELETE FROM interview_research WHERE researched_at < now()-interval '7 days'").update();
    }
}
