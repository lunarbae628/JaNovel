package com.janovel.domain.writing.app;

import com.janovel.domain.application.app.Versioned;
import com.janovel.domain.application.dto.ApplicationDetail;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.writing.dao.QuestionSetRepository;
import com.janovel.domain.writing.dto.EssayTemplate;
import com.janovel.domain.writing.entity.QuestionSet;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class EssayTemplateService {

    private final JdbcClient jdbc;
    private final QuestionSetRepository setRepository;
    private final QuestionSets questionSets;
    private final WritingHistory writingHistory;

    public EssayTemplateService(JdbcClient jdbc, QuestionSetRepository setRepository, QuestionSets questionSets,
                                WritingHistory writingHistory) {
        this.jdbc = jdbc;
        this.setRepository = setRepository;
        this.questionSets = questionSets;
        this.writingHistory = writingHistory;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public EssayTemplate find(long userId) {
        var set = setRepository.findByUserIdAndKind(userId, QuestionSet.Kind.TEMPLATE).orElse(null);
        if (set == null) {
            return new EssayTemplate(List.of(), null, 0);
        }
        var questions = jdbc.sql("""
                SELECT q.id, q.prompt, q.char_limit, coalesce(v.draft_body, '') AS draft_body
                FROM essay_questions q
                LEFT JOIN LATERAL (
                    SELECT draft_body
                    FROM writing_versions
                    WHERE question_id = q.id
                    ORDER BY (id = q.active_version_id) DESC NULLS LAST, position
                    LIMIT 1
                ) v ON true
                WHERE q.set_id = :setId
                ORDER BY q.position
                """)
                .param("setId", set.getId())
                .query((row, index) -> new EssayTemplate.Question(row.getLong("id"), row.getString("prompt"),
                        row.getObject("char_limit", Integer.class), row.getString("draft_body")))
                .list();
        return new EssayTemplate(questions, set.getLastQuestionId(), set.getVersion());
    }

    @Transactional
    public Versioned<ApplicationDetail.Question> add(long userId, long version, ApplicationRegistration.Question request) {
        var set = questionSets.beginTemplate(userId, version, true);
        var question = questionSets.add(set, request);
        writingHistory.start(List.of(question));
        return new Versioned<>(ApplicationDetail.Question.from(question), set.getVersion());
    }

    @Transactional
    public Versioned<ApplicationDetail.Question> update(long userId, long questionId, long version,
                                                        ApplicationRegistration.Question request) {
        var set = questionSets.beginTemplate(userId, version, false);
        var question = questionSets.update(set, questionId, request);
        return new Versioned<>(ApplicationDetail.Question.from(question), set.getVersion());
    }

    @Transactional
    public long delete(long userId, long questionId, long version) {
        var set = questionSets.beginTemplate(userId, version, false);
        questionSets.delete(set, questionId);
        return set.getVersion();
    }

    @Transactional
    public Versioned<List<ApplicationDetail.Question>> reorder(long userId, long version, List<Long> ids) {
        var set = questionSets.beginTemplate(userId, version, false);
        var questions = questionSets.reorder(set, ids).stream().map(ApplicationDetail.Question::from).toList();
        return new Versioned<>(questions, set.getVersion());
    }
}
