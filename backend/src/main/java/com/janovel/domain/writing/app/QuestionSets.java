package com.janovel.domain.writing.app;

import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.writing.dao.EssayQuestionRepository;
import com.janovel.domain.writing.dao.QuestionSetRepository;
import com.janovel.domain.writing.entity.EssayQuestion;
import com.janovel.domain.writing.entity.QuestionSet;
import com.janovel.global.exception.CustomException;
import java.util.HashSet;
import java.util.List;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.springframework.stereotype.Component;

@Component
public class QuestionSets {

    private static final int MAX_QUESTIONS = 30;

    private final QuestionSetRepository setRepository;
    private final EssayQuestionRepository questionRepository;

    public QuestionSets(QuestionSetRepository setRepository, EssayQuestionRepository questionRepository) {
        this.setRepository = setRepository;
        this.questionRepository = questionRepository;
    }

    public QuestionSet beginApplication(long userId, long applicationId, Long expectedVersion) {
        var set = setRepository.findWithLockByApplicationIdAndUserId(applicationId, userId)
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND));
        return advance(set, expectedVersion);
    }

    QuestionSet beginTemplate(long userId, long expectedVersion, boolean canCreate) {
        if (expectedVersion == 0 && (!canCreate || setRepository.insertTemplateIfMissing(userId) == 0)) {
            throw new CustomException(ApplicationErrorCode.QUESTION_SET_CONFLICT);
        }
        var set = setRepository.findWithLockByUserIdAndKind(userId, QuestionSet.Kind.TEMPLATE)
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.QUESTION_SET_CONFLICT));
        return advance(set, expectedVersion);
    }

    private static QuestionSet advance(QuestionSet set, Long expectedVersion) {
        if (expectedVersion != null && expectedVersion != set.getVersion()) {
            throw new CustomException(ApplicationErrorCode.QUESTION_SET_CONFLICT);
        }
        set.increaseVersion();
        return set;
    }

    public void lockForWriting(long setId, long userId) {
        setRepository.findWithLockByIdAndUserId(setId, userId)
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.QUESTION_NOT_FOUND));
    }

    public EssayQuestion add(QuestionSet set, ApplicationRegistration.Question request) {
        long setId = set.getId();
        if (questionRepository.countBySetId(setId) >= MAX_QUESTIONS) {
            throw new CustomException(ApplicationErrorCode.QUESTION_LIMIT_EXCEEDED);
        }
        return questionRepository.save(new EssayQuestion(set, request.prompt(), request.limit(),
                questionRepository.maxPosition(setId) + 1));
    }

    public EssayQuestion update(QuestionSet set, long questionId, ApplicationRegistration.Question request) {
        var question = findQuestion(set.getId(), questionId);
        question.setPrompt(request.prompt());
        question.setCharLimit(request.limit());
        return question;
    }

    public void delete(QuestionSet set, long questionId) {
        questionRepository.deleteDirectly(findQuestion(set.getId(), questionId).getId());
    }

    public List<EssayQuestion> reorder(QuestionSet set, List<Long> ids) {
        long setId = set.getId();
        var current = questionRepository.findAllBySetIdOrderByPosition(setId);
        var currentIds = current.stream().map(EssayQuestion::getId).collect(Collectors.toSet());
        if (ids.size() != currentIds.size() || !new HashSet<>(ids).equals(currentIds)) {
            throw new CustomException(ApplicationErrorCode.QUESTION_ORDER_MISMATCH);
        }

        questionRepository.negatePositions(setId);
        var byId = questionRepository.findAllBySetIdOrderByPosition(setId).stream()
                .collect(Collectors.toMap(EssayQuestion::getId, Function.identity()));
        IntStream.range(0, ids.size()).forEach(index -> byId.get(ids.get(index)).setPosition(index + 1));
        questionRepository.flush();
        return ids.stream().map(byId::get).toList();
    }

    private EssayQuestion findQuestion(long setId, long questionId) {
        return questionRepository.findByIdAndSetId(questionId, setId)
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.QUESTION_NOT_FOUND));
    }
}
