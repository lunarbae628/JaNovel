package com.janovel.domain.interview.app;

import static com.janovel.domain.chat.exception.ChatErrorCode.WRITING_CHAT_FAILED;
import static com.janovel.domain.interview.exception.InterviewErrorCode.*;

import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.chat.app.AiSlots;
import com.janovel.domain.insight.app.PostingInsights;
import com.janovel.domain.interview.client.InterviewQuestionModel;
import com.janovel.domain.interview.dto.QuestionSuggestions;
import com.janovel.domain.interview.dto.QuestionSuggestions.Item;
import com.janovel.domain.interview.dto.QuestionSuggestions.Request;
import com.janovel.global.exception.CustomException;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

@Service
public class InterviewSuggestions {
    private final InterviewResumes resumes;
    private final InterviewResearches research;
    private final PostingInsights insights;
    private final JdbcClient jdbc;
    private final AiSlots slots;
    private final InterviewQuestionModel model;
    private final JsonMapper json;

    public InterviewSuggestions(InterviewResumes resumes, JdbcClient jdbc, AiSlots slots,
                                InterviewQuestionModel model, JsonMapper json, InterviewResearches research,
                                PostingInsights insights) {
        this.insights = insights;
        this.research = research;
        this.resumes = resumes;
        this.jdbc = jdbc;
        this.slots = slots;
        this.model = model;
        this.json = json;
    }

    private record Round(String title, String interviewType) {}

    private Round roundInfo(long user, long application, String round) {
        var info = jdbc.sql("""
                SELECT title, coalesce(interview_type,'') FROM schedule_items WHERE user_id=:user AND application_id=:app AND type='면접'
                  AND (cast(:round as varchar) IS NULL OR client_id=:round) LIMIT 1
                """).param("user", user).param("app", application).param("round", round)
                .query((row,i) -> new Round(row.getString(1), row.getString(2))).optional();
        if (info.isPresent() != (round != null)) throw new CustomException(INVALID_INTERVIEW_ROUND);
        return info.orElse(new Round("면접", ""));
    }

    private static final Pattern CONTACT = Pattern.compile(
            "(?iu)[^\\s@]+@[^\\s@]+|(?:\\+82[-. ]?|0)1[016789][-. ]?\\d{3,4}[-. ]?\\d{4}");

    private Map<String, List<String>> materials(long user, long application, Request request) {
        var posting = jdbc.sql("""
                SELECT concat_ws(E'\\n',a.company,a.role,left(a.source_text,30000),(
                  SELECT left(string_agg(concat_ws(E'\\n',s.title,s.body),E'\\n' ORDER BY s.position),30000)
                  FROM application_sections s WHERE s.application_id=a.id))
                FROM applications a WHERE a.id=? AND a.user_id=?
                """).params(application, user).query(String.class).optional()
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND));
        var sources = new LinkedHashMap<String, List<String>>();
        sources.put("posting", List.of(posting));
        if (request.useSubmissions()) {
            var versions = new LinkedHashMap<Long, java.time.Instant>();
            var essays = jdbc.sql("""
                    SELECT q.id,sa.updated_at,left(sa.body,12000) FROM question_sets s JOIN essay_questions q ON q.set_id=s.id
                    JOIN submission_answers sa ON sa.question_id=q.id
                    WHERE s.user_id=? AND s.application_id=? ORDER BY q.position, q.id LIMIT 30
                    """).params(user, application).query((row, index) -> {
                        versions.put(row.getLong(1), row.getTimestamp(2).toInstant());
                        return row.getString(3);
                    }).list().stream().filter(t -> !t.isBlank()).toList();
            if (essays.isEmpty() || !versions.equals(request.submissionVersions())) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
            sources.put("essay", essays);
        }
        if (request.resumeVersion() != null) {
            var saved = resumes.get(user, application);
            String body = CONTACT.matcher(saved.body()).replaceAll("").strip();
            if (saved.version() != request.resumeVersion() || body.isEmpty()) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
            sources.put("resume", List.of(body));
        }
        if (request.portfolioVersion() != null) {
            String body = jdbc.sql("""
                    SELECT body FROM application_portfolios WHERE application_id=? AND version=? AND file_id IS NOT NULL
                    """).params(application, request.portfolioVersion()).query(String.class).optional()
                    .map(text -> CONTACT.matcher(text).replaceAll("").strip()).filter(text -> !text.isEmpty())
                    .orElseThrow(() -> new CustomException(INTERVIEW_MATERIAL_CHANGED));
            sources.put("portfolio", List.of(body));
        }
        var view = insights.view(user, application);
        var current = view.janovel();
        var facts = new ArrayList<String>();
        if (view.mine() != null) facts.add(view.mine().markdown());
        if (current.result() != null && !current.inputChanged()) {
            var report = current.result();
            facts.add(report.summary());
            facts.add(report.company().overview().point());
            report.company().recent().forEach(item -> facts.add(item.point()));
            report.roleReality().forEach(item -> facts.add(item.point()));
            report.hiringSignals().forEach(item -> facts.add(item.signal() + " · " + item.reading()));
            report.voices().forEach(item -> facts.add(item.point()));
            if (current.strategy() != null && current.strategy().result() != null) {
                var advice = current.strategy().result();
                var strategy = new ArrayList<>(advice.strengths());
                strategy.add(advice.direction());
                strategy.add(advice.gap());
                strategy.add(advice.interview());
                sources.put("strategy", strategy);
            }
        }
        if (!facts.isEmpty()) sources.put("insight", facts);
        return sources;
    }

    private List<String> existing(long application, String round) {
        return jdbc.sql("""
                SELECT prompt FROM interview_questions WHERE application_id=? AND round_id IS NOT DISTINCT FROM ?
                ORDER BY position
                """).params(application, round).query(String.class).list();
    }

    // 모델 대기 중 트랜잭션을 열어 두지 않는다. 요청이 끝나면 자료와 회차를 다시 대조한다.
    public QuestionSuggestions generate(long user, long application, Request request) {
        var materials = materials(user, application, request);
        var sources = new LinkedHashMap<>(materials);
        var findings = research.view(user, application).findings();
        for (var finding : findings) {
            sources.computeIfAbsent(finding.type(), key -> new ArrayList<>()).add(finding.title() + " · " + finding.point());
        }
        var round = roundInfo(user, application, request.roundId());
        var previous = existing(application, request.roundId());
        var input = Map.of("sources", sources, "round", round.title(), "interviewType", round.interviewType(), "existing", previous);
        QuestionSuggestions result;
        try (var slot = slots.acquire()) {
            result = model.suggest(user, json.writeValueAsString(input), research.cancelled(application, request.requestId()));
        }
        if (!round.equals(roundInfo(user, application, request.roundId()))
                || !materials.equals(materials(user, application, request))) {
            throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
        }
        var seen = new HashSet<String>();
        existing(application, request.roundId()).forEach(prompt -> seen.add(normalize(prompt)));
        var accepted = new ArrayList<Item>();
        int verified = 0;
        for (var item : result.questions()) {
            if (item == null || !valid(item.prompt(), 1000) || !valid(item.intent(), 500)
                    || !valid(item.quote(), 180) || item.source() == null) continue;
            var texts = sources.getOrDefault(item.source(), List.of());
            if (texts.stream().noneMatch(text -> text.contains(item.quote()))) continue;
            verified++;
            if (!seen.add(normalize(item.prompt()))) continue;
            var origin = findings.stream().filter(f -> f.type().equals(item.source())
                    && (f.title() + " · " + f.point()).contains(item.quote())).findFirst().orElse(null);
            accepted.add(new Item(item.prompt(), item.intent(), item.source(), item.quote(),
                    valid(item.followUp(), 500) ? item.followUp() : null,
                    origin == null ? null : origin.title(), origin == null ? null : origin.url()));
        }
        if (verified == 0) throw new CustomException(WRITING_CHAT_FAILED);
        return new QuestionSuggestions(accepted);
    }

    private static boolean valid(String value, int limit) {
        return value != null && !value.isBlank() && value.length() <= limit && value.indexOf('\0') < 0;
    }

    private static String normalize(String text) {
        return text.replaceAll("(?U)[\\s?.!？。！]+", "").toLowerCase(Locale.ROOT);
    }
}
