package com.janovel.domain.plan.app;

import static com.janovel.domain.application.exception.ApplicationErrorCode.EXPERIENCE_PLAN_CONFLICT;

import com.janovel.domain.experience.app.Experiences;
import com.janovel.domain.experience.dto.ExperienceView;
import com.janovel.domain.insight.app.MyInsights;
import com.janovel.domain.insight.app.PostingInsights;
import com.janovel.domain.plan.dto.PlanWrite;
import com.janovel.domain.settings.app.UserSettings;
import com.janovel.global.exception.CustomException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

@Component
class PlanMaterials {
    private static final JsonMapper JSON = JsonMapper.builder().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).build();
    private final JdbcClient jdbc;
    private final Experiences experiences;
    private final PostingInsights insights;
    private final MyInsights mine;
    private final UserSettings settings;

    PlanMaterials(JdbcClient jdbc, Experiences experiences, PostingInsights insights, MyInsights mine, UserSettings settings) {
        this.jdbc = jdbc;
        this.experiences = experiences;
        this.insights = insights;
        this.mine = mine;
        this.settings = settings;
    }

    record Input(String posting, String targetRole, Map<String, Object> insight, String myInsight,
                 List<Prompt> questions, List<Candidate> experiences) {
        Input withExperiences(List<Candidate> candidates) {
            return new Input(posting, targetRole, insight, myInsight, questions, candidates);
        }

        boolean stillMatches(Input current) {
            return validInsights(current.insight).contains(insight)
                    && equals(new Input(current.posting, current.targetRole, insight, current.myInsight,
                            current.questions, current.experiences));
        }
    }
    record Prompt(long questionId, String prompt, Integer charLimit, String writing, List<String> selected,
                  boolean eligible) {}
    record Candidate(String experienceId, String category, String title, Map<String, String> detail) {
        int length() {
            return detail.values().stream().mapToInt(String::length).sum();
        }
    }
    private record Writing(long id, String body) {}

    static String key(Object input) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(JSON.writeValueAsBytes(input)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    // 등록 직후 추천은 조사 전, 조사만 완료, 전략까지 완료 중 어느 시점에나 시작할 수 있다.
    // 뒤늦게 추가된 자료는 허용하되 당시 사용한 자료가 바뀌거나 사라지면 제외한다.
    private static List<Map<String, Object>> validInsights(Map<String, Object> current) {
        if (current.isEmpty()) return List.of(Map.of());
        if (!current.containsKey("strategy")) return List.of(Map.of(), current);
        var survey = new LinkedHashMap<>(current);
        survey.remove("strategy");
        return List.of(Map.of(), survey, current);
    }

    List<String> currentAnalysisKeys(long user, long application) {
        var insight = insights.writingMaterial(user, application).orElse(Map.of());
        var markdown = mine.find(user, application).map(entry -> entry.markdown()).orElse("");
        return validInsights(insight).stream().map(value -> key(List.of(value, markdown))).toList();
    }

    Input collect(long user, long application, long setId, List<ExperiencePlans.Question> questions, PlanWrite request) {
        var selected = request.questions().stream().collect(Collectors.toMap(
                PlanWrite.Selection::questionId, PlanWrite.Selection::experienceIds));
        var saved = experiences.list(user);
        var ids = saved.stream().map(ExperienceView::clientId).collect(Collectors.toSet());
        if (!selected.values().stream().allMatch(ids::containsAll)) throw new CustomException(EXPERIENCE_PLAN_CONFLICT);
        var writing = jdbc.sql("""
                SELECT q.id, left(coalesce(nullif(btrim(v.draft_body),''), a.body, ''), 800) AS body
                FROM essay_questions q LEFT JOIN writing_versions v ON v.id=q.active_version_id
                LEFT JOIN submission_answers a ON a.question_id=q.id WHERE q.set_id=?
                """).param(setId).query(Writing.class).list().stream()
                .collect(Collectors.toMap(Writing::id, Writing::body));
        var prompts = questions.stream().map(q -> new Prompt(q.id(), q.prompt(), q.charLimit(), writing.get(q.id()),
                selected.get(q.id()), !q.hasWriting() && selected.get(q.id()).isEmpty())).toList();
        var posting = jdbc.sql("""
                SELECT concat_ws(E'\\n', a.company, a.role, a.source_text, (
                    SELECT left(string_agg(concat_ws(E'\\n', s.title, s.body), E'\\n' ORDER BY s.position), 30000)
                    FROM application_sections s WHERE s.application_id=a.id))
                FROM applications a WHERE a.id=? AND a.user_id=?
                """).params(application, user).query(String.class).single();
        return new Input(posting, settings.find(user).targetRole(), insights.writingMaterial(user, application).orElse(Map.of()),
                mine.find(user, application).map(entry -> entry.markdown()).orElse(""), prompts,
                saved.stream().map(PlanMaterials::candidate).toList());
    }

    private static Candidate candidate(ExperienceView e) {
        var fields = new LinkedHashMap<String, String>();
        fields.put("action", e.action());
        fields.put("result", e.result());
        fields.put("content", e.content());
        fields.put("task", e.task());
        fields.put("situation", e.situation());
        fields.put("organization", e.organization());
        fields.put("period", e.period());
        fields.values().removeIf(String::isBlank);
        return new Candidate(e.clientId(), e.category(), e.title(), fields);
    }
}
