package com.janovel.domain.application.app;

import com.janovel.domain.application.dto.ApplicationDetail;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.writing.app.QuestionSets;
import com.janovel.domain.writing.app.WritingHistory;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 이미 등록한 지원 건의 자소서 문항을 추가·수정·삭제하고 순서를 바꾼다. */
@Service
public class ApplicationQuestionService {

    private final QuestionSets questionSets;
    private final WritingHistory writingHistory;

    public ApplicationQuestionService(QuestionSets questionSets, WritingHistory writingHistory) {
        this.questionSets = questionSets;
        this.writingHistory = writingHistory;
    }

    @Transactional
    public Versioned<ApplicationDetail.Question> add(long userId, long applicationId, Long expectedVersion,
                                                     ApplicationRegistration.Question request) {
        var set = questionSets.beginApplication(userId, applicationId, expectedVersion);
        var question = questionSets.add(set, request);
        writingHistory.start(List.of(question));
        return new Versioned<>(ApplicationDetail.Question.from(question), set.getVersion());
    }

    @Transactional
    public Versioned<ApplicationDetail.Question> update(long userId, long applicationId, long questionId,
                                                        Long expectedVersion, ApplicationRegistration.Question request) {
        var set = questionSets.beginApplication(userId, applicationId, expectedVersion);
        var question = questionSets.update(set, questionId, request);
        return new Versioned<>(ApplicationDetail.Question.from(question), set.getVersion());
    }

    @Transactional
    public long delete(long userId, long applicationId, long questionId, Long expectedVersion) {
        var set = questionSets.beginApplication(userId, applicationId, expectedVersion);
        questionSets.delete(set, questionId);
        return set.getVersion();
    }

    @Transactional
    public Versioned<List<ApplicationDetail.Question>> reorder(long userId, long applicationId, Long expectedVersion,
                                                               List<Long> ids) {
        var set = questionSets.beginApplication(userId, applicationId, expectedVersion);
        var ordered = questionSets.reorder(set, ids).stream().map(ApplicationDetail.Question::from).toList();
        return new Versioned<>(ordered, set.getVersion());
    }
}
