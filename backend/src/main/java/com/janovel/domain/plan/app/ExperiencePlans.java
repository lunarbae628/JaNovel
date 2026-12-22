package com.janovel.domain.plan.app;

import static com.janovel.domain.application.exception.ApplicationErrorCode.APPLICATION_NOT_FOUND;
import static com.janovel.domain.application.exception.ApplicationErrorCode.EXPERIENCE_PLAN_CONFLICT;
import static com.janovel.domain.chat.exception.ChatErrorCode.INVALID_REQUEST;

import com.janovel.domain.plan.dto.ExperiencePlan;
import com.janovel.domain.plan.dto.ExperiencePlan.Recommendation;
import com.janovel.domain.plan.dto.PlanWrite;
import com.janovel.global.exception.CustomException;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ExperiencePlans {
    private final JdbcClient jdbc;
    private final JdbcTemplate batch;
    private final PlanMaterials materials;

    public ExperiencePlans(JdbcClient jdbc, JdbcTemplate batch, PlanMaterials materials) {
        this.materials = materials;
        this.jdbc = jdbc;
        this.batch = batch;
    }

    record QuestionSet(long id, long version) {}
    record Question(long id, String prompt, Integer charLimit, boolean hasWriting) {}
    private record Picked(long questionId, String clientId, UUID recommendationId) {}
    private record Experience(long id, String clientId) {}

    QuestionSet owned(long user, long application, boolean lock) {
        String query = "SELECT id, version FROM question_sets WHERE user_id=? AND application_id=?";
        return jdbc.sql(lock ? query + " FOR UPDATE" : query).params(user, application)
                .query(QuestionSet.class).optional().orElseThrow(() -> new CustomException(APPLICATION_NOT_FOUND));
    }

    private long version(long setId) {
        return jdbc.sql("SELECT version FROM experience_plans WHERE set_id=?")
                .param(setId).query(Long.class).optional().orElse(0L);
    }

    List<Question> questions(long setId) {
        return jdbc.sql("""
                SELECT q.id, q.prompt, q.char_limit,
                    (EXISTS (SELECT FROM writing_versions WHERE question_id=q.id AND btrim(draft_body)<>'')
                     OR EXISTS (SELECT FROM snapshots WHERE question_id=q.id AND btrim(body)<>'')
                     OR EXISTS (SELECT FROM submission_answers WHERE question_id=q.id AND btrim(body)<>'')) AS has_writing
                FROM essay_questions q WHERE q.set_id=? ORDER BY q.position
                """).param(setId).query(Question.class).list();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ExperiencePlan get(long user, long application) {
        return view(user, application, owned(user, application, false));
    }

    private ExperiencePlan view(long user, long application, QuestionSet set) {
        long version = version(set.id());
        var picked = jdbc.sql("""
                SELECT p.question_id, e.client_id, p.recommendation_id FROM experience_placements p
                JOIN experiences e ON e.id=p.experience_id
                JOIN essay_questions q ON q.id=p.question_id
                WHERE q.set_id=? AND e.user_id=? ORDER BY p.position
                """).params(set.id(), user).query(Picked.class).list();
        Map<UUID, Recommendation> reasons = new HashMap<>();
        if (picked.stream().anyMatch(item -> item.recommendationId() != null)) {
            // 해석에도 분석 내용이 들어갈 수 있다. 두 분석의 접근 권한과 내용이 유지될 때만 다시 보인다.
            var analysis = materials.currentAnalysisKeys(user, application);
            jdbc.sql("""
                    SELECT r.id, r.question_id, e.client_id AS experience_id,
                           CASE WHEN r.analysis_key IN (:analysis) THEN r.reason ELSE '' END AS reason,
                           r.posting_quote, CASE WHEN r.analysis_key IN (:analysis) THEN r.insight ELSE '' END AS insight,
                           r.experience_quote
                    FROM experience_placements p JOIN experience_recommendations r ON r.id=p.recommendation_id
                    JOIN essay_questions q ON q.id=r.question_id JOIN experiences e ON e.id=r.experience_id
                    WHERE q.set_id=:set AND e.user_id=:user
                    """).param("analysis", analysis).param("set", set.id()).param("user", user)
                    .query(Recommendation.class).list().forEach(reason -> reasons.put(reason.id(), reason));
        }
        var rows = questions(set.id()).stream().map(q -> {
            var matches = picked.stream().filter(item -> item.questionId() == q.id()).toList();
            var proof = matches.stream().map(Picked::recommendationId).filter(Objects::nonNull).findFirst();
            return new ExperiencePlan.Row(q.id(), q.prompt(), q.charLimit(), q.hasWriting(),
                    matches.stream().map(Picked::clientId).toList(), proof.map(reasons::get).orElse(null));
        }).toList();
        boolean started = version > 0 || rows.stream().anyMatch(ExperiencePlan.Row::hasWriting);
        return new ExperiencePlan(version, set.version(), started, rows);
    }

    void validate(QuestionSet set, List<Question> questions, PlanWrite input) {
        if (input.version() != version(set.id()) || input.questionSetVersion() != set.version()) {
            throw new CustomException(EXPERIENCE_PLAN_CONFLICT);
        }
        var ids = new HashSet<Long>();
        for (var row : input.questions()) {
            if (!ids.add(row.questionId()) || new HashSet<>(row.experienceIds()).size() != row.experienceIds().size()) {
                throw new CustomException(INVALID_REQUEST);
            }
        }
        if (ids.size() != questions.size() || !questions.stream().allMatch(q -> ids.contains(q.id()))) {
            throw new CustomException(EXPERIENCE_PLAN_CONFLICT);
        }
    }

    @Transactional
    public ExperiencePlan save(long user, long application, PlanWrite input) {
        // 문항 추가·삭제와 같은 순서로 잠근 뒤 배치 버전을 읽어 두 탭의 덮어쓰기를 막는다.
        // 경험 삭제는 계정을 FOR UPDATE로 잠근 뒤 연결된 배치 버전을 올린다.
        jdbc.sql("SELECT id FROM users WHERE id=? FOR KEY SHARE").param(user).query(Long.class).single();
        var set = owned(user, application, true);
        validate(set, questions(set.id()), input);
        var selected = input.questions().stream().flatMap(q -> q.experienceIds().stream()).distinct().toList();
        Map<String, Long> ids = new HashMap<>();
        if (!selected.isEmpty()) {
            jdbc.sql("""
                    SELECT id,client_id FROM experiences WHERE user_id=:user AND client_id IN (:ids) FOR KEY SHARE
                    """).param("user", user).param("ids", selected).query(Experience.class).list()
                    .forEach(e -> ids.put(e.clientId(), e.id()));
            if (ids.size() != selected.size()) throw new CustomException(EXPERIENCE_PLAN_CONFLICT);
        }
        var rows = new ArrayList<Object[]>();
        for (var row : input.questions()) {
            Long origin = null;
            if (row.recommendationId() != null) {
                origin = jdbc.sql("SELECT experience_id FROM experience_recommendations WHERE id=? AND question_id=?")
                        .params(row.recommendationId(), row.questionId()).query(Long.class).optional()
                        .orElseThrow(() -> new CustomException(EXPERIENCE_PLAN_CONFLICT));
                if (row.experienceIds().stream().map(ids::get).noneMatch(origin::equals)) {
                    throw new CustomException(EXPERIENCE_PLAN_CONFLICT);
                }
            }
            int pos = 0;
            for (String id : row.experienceIds()) {
                Long experience = ids.get(id);
                rows.add(new Object[]{row.questionId(), experience, pos++, experience.equals(origin) ? row.recommendationId() : null});
            }
        }
        jdbc.sql("""
                DELETE FROM experience_placements WHERE question_id IN (SELECT id FROM essay_questions WHERE set_id=?)
                """).param(set.id()).update();
        batch.batchUpdate("""
                INSERT INTO experience_placements(question_id,experience_id,position,recommendation_id) VALUES (?,?,?,?)
                """, rows);
        jdbc.sql("""
                INSERT INTO experience_plans(set_id,version) VALUES (?,1)
                ON CONFLICT(set_id) DO UPDATE SET version=experience_plans.version+1
                """).param(set.id()).update();
        return view(user, application, set);
    }
}
