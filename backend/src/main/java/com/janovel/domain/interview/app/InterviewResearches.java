package com.janovel.domain.interview.app;

import static com.janovel.domain.application.exception.ApplicationErrorCode.APPLICATION_NOT_FOUND;
import static com.janovel.domain.interview.exception.InterviewErrorCode.INTERVIEW_MATERIAL_CHANGED;

import com.janovel.domain.chat.app.AiSlots;
import com.janovel.domain.interview.client.InterviewQuestionModel;
import com.janovel.domain.interview.dto.InterviewResearch;
import com.janovel.global.exception.CustomException;
import java.util.List;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

@Service
public class InterviewResearches {
    private final JdbcClient jdbc;
    private final AiSlots slots;
    private final InterviewQuestionModel model;
    private final JsonMapper json;

    public InterviewResearches(JdbcClient jdbc, AiSlots slots, InterviewQuestionModel model, JsonMapper json) {
        this.jdbc = jdbc;
        this.slots = slots;
        this.model = model;
        this.json = json;
    }

    private record Target(String company, String role) {}

    private Target target(long user, long application) {
        return jdbc.sql("SELECT trim(company),trim(role) FROM applications WHERE user_id=? AND id=?")
                .params(user, application).query((rs, i) -> new Target(rs.getString(1),rs.getString(2)))
                .optional().orElseThrow(() -> new CustomException(APPLICATION_NOT_FOUND));
    }

    private InterviewResearch cached(long user, Target target) {
        return jdbc.sql("""
                SELECT findings FROM interview_research
                WHERE user_id=? AND company=? AND role=? AND researched_at > now()-interval '7 days'
                """).params(user, target.company(),target.role()).query(String.class).optional()
                .map(raw -> json.readValue(raw, InterviewResearch.class)).orElse(null);
    }

    public List<InterviewResearch.Finding> findings(long user, long application) {
        var report = cached(user, target(user, application));
        return report == null ? List.of() : report.findings();
    }

    public InterviewResearch.Summary research(long user, long application, UUID requestId) {
        var target = target(user, application);
        var result = cached(user, target);
        if (result == null) {
            try (var slot = slots.acquire()) {
                result = model.research(user, target.company(), target.role(), cancelled(application, requestId));
            }
            if (!target.equals(target(user, application))) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
            jdbc.sql("""
                    INSERT INTO interview_research(user_id,company,role,findings) VALUES (?,?,?,?::jsonb)
                    ON CONFLICT(user_id,company,role) DO UPDATE SET findings=excluded.findings,researched_at=now()
                    """).params(user,target.company(),target.role(),json.writeValueAsString(result)).update();
        }
        return new InterviewResearch.Summary(result.findings().size());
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
