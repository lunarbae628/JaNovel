package com.janovel.domain.plan.app;

import static com.janovel.domain.application.exception.ApplicationErrorCode.EXPERIENCE_PLAN_CONFLICT;
import static com.janovel.domain.application.exception.ApplicationErrorCode.EXPERIENCE_PLAN_TOO_LONG;
import static com.janovel.domain.chat.exception.ChatErrorCode.AI_BUSY;
import static com.janovel.domain.chat.exception.ChatErrorCode.WRITING_CHAT_FAILED;
import static com.janovel.domain.plan.app.PlanMaterials.key;

import com.janovel.domain.chat.app.AiSlots;
import com.janovel.domain.plan.app.PlanMaterials.Candidate;
import com.janovel.domain.plan.app.PlanMaterials.Input;
import com.janovel.domain.plan.client.PlanModel;
import com.janovel.domain.plan.dto.ExperiencePlan.Recommendation;
import com.janovel.domain.plan.dto.ExperiencePlan.Suggestions;
import com.janovel.domain.plan.dto.PlanWrite;
import com.janovel.global.exception.CustomException;
import com.janovel.global.jobs.OperationLeases;
import java.time.Duration;
import java.util.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@Service
public class PlanRecommendations {
    private static final int BATCH_LENGTH = 100_000;
    private final AiSlots slots;
    private final ExperiencePlans plans;
    private final PlanMaterials materials;
    private final PlanModel model;
    private final OperationLeases leases;
    private final JsonMapper json;
    private final JdbcClient jdbc;
    private final TransactionTemplate tx;

    public PlanRecommendations(ExperiencePlans plans, PlanMaterials materials, PlanModel model, OperationLeases leases,
            JsonMapper json, JdbcClient jdbc, PlatformTransactionManager manager, AiSlots slots) {
        this.slots = slots;
        this.plans = plans;
        this.materials = materials;
        this.model = model;
        this.leases = leases;
        this.json = json;
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(manager);
    }

    public Suggestions suggest(long user, long application, PlanWrite request) {
        var set = plans.owned(user, application, false);
        try (var lease = leases.acquire("experience-plan:" + set.id(), 1, Duration.ZERO, AI_BUSY)) {
            var input = collect(user, application, set, request);
            if (input.experiences().isEmpty() || input.questions().stream().noneMatch(PlanMaterials.Prompt::eligible)) {
                return new Suggestions(List.of());
            }
            if (json.writeValueAsString(input).length() > 300_000) throw new CustomException(EXPERIENCE_PLAN_TOO_LONG);
            String key = key(input);
            var cached = cached(set.id(), key);
            if (!cached.isEmpty() || jdbc.sql("SELECT EXISTS(SELECT FROM experience_plans WHERE set_id=? AND last_input_key=?)")
                    .params(set.id(), key).query(Boolean.class).single()) return new Suggestions(cached);

            // 모델 대기 중에는 트랜잭션을 열지 않는다. 건너뛰기·저장 또는 입력 변경 뒤의 응답은 버린다.
            List<Recommendation> accepted;
            try (var slot = slots.acquire()) {
                accepted = recommend(user, input, System.nanoTime() + Duration.ofSeconds(50).toNanos());
            }
            return tx.execute(status -> {
                var current = plans.owned(user, application, true);
                if (!input.stillMatches(collect(user, application, current, request))) {
                    throw new CustomException(EXPERIENCE_PLAN_CONFLICT);
                }
                cache(user, set.id(), key, key(List.of(input.insight(), input.myInsight())), accepted);
                return new Suggestions(accepted);
            });
        }
    }

    private Input collect(long user, long application, ExperiencePlans.QuestionSet set, PlanWrite request) {
        var questions = plans.questions(set.id());
        plans.validate(set, questions, request);
        return materials.collect(user, application, set.id(), questions, request);
    }

    private List<Recommendation> recommend(long user, Input input, long deadline) {
        var candidates = input.experiences();
        var shortlist = new LinkedHashMap<String, Recommendation>();
        int groups = 0;
        for (int start = 0; start < candidates.size();) {
            int end = start + 1;
            int length = candidates.get(start).length();
            while (end < candidates.size() && length + candidates.get(end).length() <= BATCH_LENGTH) {
                length += candidates.get(end++).length();
            }
            var picks = verifiedChoices(user, input.withExperiences(candidates.subList(start, end)), deadline);
            if (!picks.isEmpty()) {
                groups++;
                for (var pick : picks) shortlist.put(pick.experienceId(), pick);
            }
            start = end;
        }
        if (groups <= 1) return List.copyOf(shortlist.values());

        var finalists = candidates.stream().filter(e -> shortlist.containsKey(e.experienceId())).toList();
        // 최종 후보만으로도 한도를 넘을 때는 앞 단계에서 원문과 대조한 구절로 비교한다.
        if (finalists.stream().mapToInt(Candidate::length).sum() > BATCH_LENGTH) {
            finalists = finalists.stream().map(e -> new Candidate(e.experienceId(), e.category(), e.title(),
                    Map.of("excerpt", shortlist.get(e.experienceId()).experienceQuote()))).toList();
        }
        return verifiedChoices(user, input.withExperiences(finalists), deadline);
    }

    private List<Recommendation> verifiedChoices(long user, Input input, long deadline) {
        var choices = model.recommend(user, json.writeValueAsString(input), deadline);
        if (choices.isEmpty()) return List.of();
        var eligible = new HashSet<Long>();
        var used = new HashSet<String>();
        for (var q : input.questions()) {
            if (q.eligible()) eligible.add(q.questionId());
            used.addAll(q.selected());
        }
        var result = new ArrayList<Recommendation>();
        for (var item : choices) {
            if (item == null || !eligible.contains(item.questionId()) || used.contains(item.experienceId())
                    || item.reason() == null || item.reason().isBlank() || item.reason().length() > 500
                    || item.reason().indexOf(0) >= 0) continue;
            var candidate = input.experiences().stream().filter(e -> e.experienceId().equals(item.experienceId())).findFirst();
            if (candidate.isEmpty()) continue;
            var e = candidate.get();
            String proof = quote(item.experienceQuote(), List.of(e.title(), e.detail()));
            if (proof.isEmpty()) continue;
            String insight = quote(item.insight(), List.of(input.myInsight(), input.insight()));
            result.add(new Recommendation(UUID.randomUUID(), item.questionId(), item.experienceId(),
                    item.reason().strip(), quote(item.postingQuote(), input.posting()), insight, proof));
            eligible.remove(item.questionId());
            used.add(item.experienceId());
        }
        if (result.isEmpty()) throw new CustomException(WRITING_CHAT_FAILED);
        return result;
    }

    private static String quote(String requested, Object original) {
        if (requested == null || requested.isBlank() || requested.length() > 200) return "";
        String text = requested.strip();
        return containsQuote(original, text) ? text : "";
    }

    private static boolean containsQuote(Object original, String text) {
        if (original instanceof Map<?, ?> map) return containsQuote(map.values(), text);
        if (original instanceof Collection<?> values) return values.stream().anyMatch(value -> containsQuote(value, text));
        return original instanceof String value && value.contains(text);
    }

    private List<Recommendation> cached(long setId, String key) {
        return jdbc.sql("""
                SELECT r.id,r.question_id,e.client_id AS experience_id,r.reason,r.posting_quote,r.insight,r.experience_quote
                FROM experience_recommendations r JOIN essay_questions q ON q.id=r.question_id
                JOIN experiences e ON e.id=r.experience_id
                WHERE q.set_id=? AND r.input_key=? ORDER BY q.position
                """).params(setId, key).query(Recommendation.class).list();
    }

    private void cache(long user, long setId, String key, String analysisKey, List<Recommendation> results) {
        jdbc.sql("""
                INSERT INTO experience_plans(set_id,last_input_key) VALUES (?,?)
                ON CONFLICT(set_id) DO UPDATE SET last_input_key=excluded.last_input_key
                """).params(setId, key).update();
        for (var rec : results) {
            int count = jdbc.sql("""
                    INSERT INTO experience_recommendations(id,question_id,experience_id,input_key,analysis_key,reason,posting_quote,insight,experience_quote)
                    SELECT ?,?,id,?,?,?,?,?,? FROM experiences WHERE user_id=? AND client_id=?
                    """).params(rec.id(), rec.questionId(), key, analysisKey, rec.reason(), rec.postingQuote(), rec.insight(),
                    rec.experienceQuote(), user, rec.experienceId()).update();
            if (count != 1) throw new CustomException(EXPERIENCE_PLAN_CONFLICT);
        }
        // 열어 둔 화면에서 수락할 수 있도록 당일 후보와 저장한 추천이 속한 묶음은 보존한다.
        jdbc.sql("""
                DELETE FROM experience_recommendations r USING essay_questions q
                WHERE q.set_id=? AND q.id=r.question_id AND r.created_at < now() - interval '1 day'
                  AND NOT EXISTS (
                      SELECT FROM experience_placements p JOIN experience_recommendations kept ON kept.id=p.recommendation_id
                      JOIN essay_questions other ON other.id=p.question_id
                      WHERE other.set_id=q.set_id AND kept.input_key=r.input_key)
                """).param(setId).update();
    }
}
