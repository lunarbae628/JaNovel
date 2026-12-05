package com.janovel.domain.application.app;

import com.janovel.domain.application.dao.ApplicationRepository;
import com.janovel.domain.application.dao.ApplicationSectionRepository;
import com.janovel.domain.application.dao.ApplicationStageRepository;
import com.janovel.domain.application.dto.ApplicationDetail;
import com.janovel.domain.application.dto.ApplicationProgress;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.application.dto.ApplicationSummary;
import com.janovel.domain.application.dto.ApplicationUpdate;
import com.janovel.domain.application.dto.StagesUpdate;
import com.janovel.domain.application.entity.Application;
import com.janovel.domain.application.entity.ApplicationSection;
import com.janovel.domain.application.entity.ApplicationStage;
import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.application.model.ApplicationStatus;
import com.janovel.domain.interview.app.InterviewPreparations;
import com.janovel.domain.user.dao.UserRepository;
import com.janovel.domain.writing.app.WritingHistory;
import com.janovel.domain.writing.dao.EssayQuestionRepository;
import com.janovel.domain.writing.dao.QuestionSetRepository;
import com.janovel.domain.writing.entity.EssayQuestion;
import com.janovel.domain.writing.entity.QuestionSet;
import com.janovel.global.exception.CustomException;
import com.janovel.global.storage.StoredFiles;
import jakarta.persistence.EntityNotFoundException;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ApplicationService {

    private final ApplicationRepository applicationRepository;
    private final ApplicationSectionRepository sectionRepository;
    private final ApplicationStageRepository stageRepository;
    private final EssayQuestionRepository questionRepository;
    private final QuestionSetRepository setRepository;
    private final UserRepository userRepository;
    private final WritingHistory writingHistory;
    private final ApplicationChanges changes;
    private final InterviewPreparations interviews;
    private final OutcomeOptions outcomes;
    private final StoredFiles storedFiles;

    public ApplicationService(ApplicationRepository applicationRepository,
                              ApplicationSectionRepository sectionRepository,
                              ApplicationStageRepository stageRepository,
                              EssayQuestionRepository questionRepository, QuestionSetRepository setRepository,
                              UserRepository userRepository,
                              WritingHistory writingHistory, ApplicationChanges changes,
                              InterviewPreparations interviews, OutcomeOptions outcomes, StoredFiles storedFiles) {
        this.applicationRepository = applicationRepository;
        this.sectionRepository = sectionRepository;
        this.stageRepository = stageRepository;
        this.questionRepository = questionRepository;
        this.setRepository = setRepository;
        this.userRepository = userRepository;
        this.writingHistory = writingHistory;
        this.changes = changes;
        this.interviews = interviews;
        this.outcomes = outcomes;
        this.storedFiles = storedFiles;
    }

    @Transactional
    public ApplicationDetail register(long userId, ApplicationRegistration request) {
        var user = userRepository.findById(userId)
                .orElseThrow(() -> new EntityNotFoundException("사용자를 찾을 수 없습니다."));
        var application = new Application(user, request.company(), request.role());
        if (request.deadline() != null) {
            application.setDeadlineKind(request.deadline().kind());
            application.setDeadlineDate(request.deadline().date());
            application.setDeadlineTime(request.deadline().time());
            application.setDeadlineTitle(request.deadline().title());
            application.setDeadlineNote(request.deadline().note());
            application.setDeadlineColor(request.deadline().color());
        }
        application.setSourceUrl(request.sourceUrl());
        application.setSourceText(request.sourceText());
        applicationRepository.save(application);
        var questionSet = setRepository.save(new QuestionSet(userId, QuestionSet.Kind.APPLICATION, application.getId()));

        var sections = sectionRepository.saveAll(IntStream.range(0, request.sections().size())
                .mapToObj(index -> new ApplicationSection(application, request.sections().get(index).title(),
                        request.sections().get(index).body(), index + 1))
                .toList());
        var stages = stageRepository.saveAll(IntStream.range(0, request.stages().size())
                .mapToObj(index -> new ApplicationStage(application, request.stages().get(index), index + 1))
                .toList());
        var questions = IntStream.range(0, request.questions().size()).mapToObj(index -> {
            var input = request.questions().get(index);
            var question = questionRepository.save(new EssayQuestion(questionSet, input.prompt(), input.limit(), index + 1));
            writingHistory.start(question, Objects.requireNonNullElse(input.draftBody(), ""));
            return question;
        }).toList();
        return ApplicationDetail.of(application, questionSet, sections, stages, questions);
    }

    /** 지원 건과 항목·전형·문항을 한 시점의 스냅샷으로 읽어 수정·삭제와 겹쳐도 섞이지 않게 한다. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ApplicationDetail find(long userId, long applicationId) {
        return detail(applicationRepository.findByIdAndUserId(applicationId, userId)
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND)));
    }

    @Transactional
    public ApplicationDetail update(long userId, long applicationId, Long expectedVersion, ApplicationUpdate request) {
        var application = changes.begin(userId, applicationId, expectedVersion);
        application.setCompany(request.company());
        application.setRole(request.role());
        var deadline = request.deadline();
        application.setDeadlineKind(deadline == null ? null : deadline.kind());
        application.setDeadlineDate(deadline == null ? null : deadline.date());
        application.setDeadlineTime(deadline == null ? null : deadline.time());
        application.setDeadlineTitle(deadline == null ? null : deadline.title());
        application.setDeadlineNote(deadline == null ? null : deadline.note());
        application.setDeadlineColor(deadline == null ? null : deadline.color());
        application.setSourceUrl(request.sourceUrl());
        application.setSourceText(request.sourceText());
        return detail(application);
    }

    /**
     * 상태와 현재 전형은 서로 묶지 않고 사용자가 고른 대로 저장한다. 종료하면 그때의 전형 이름을 남기고,
     * 종료를 풀면 종료 기록을 지운다.
     */
    @Transactional
    public ApplicationDetail changeProgress(long userId, long applicationId, Long expectedVersion,
                                            ApplicationProgress request) {
        var application = changes.begin(userId, applicationId, expectedVersion);
        var stages = stageRepository.findAllByApplicationIdOrderByPosition(applicationId);
        ApplicationStage current = null;
        if (request.currentStageId() != null) {
            current = stages.stream().filter(stage -> stage.getId().equals(request.currentStageId())).findFirst()
                    .orElseThrow(() -> new CustomException(ApplicationErrorCode.STAGE_MISMATCH));
        }
        Long currentId = current == null ? null : current.getId();
        boolean closing = request.status() == ApplicationStatus.CLOSED;
        Long optionId = request.outcomeOptionId();
        if (optionId != null && (!closing || !outcomes.isActive(userId, optionId))) {
            throw new CustomException(ApplicationErrorCode.OUTCOME_MISMATCH);
        }
        boolean keepsClosedStage = application.getStatus() == ApplicationStatus.CLOSED
                && Objects.equals(application.getCurrentStageId(), currentId);
        application.setStatus(request.status());
        application.setCurrentStageId(currentId);
        application.setOutcomeOptionId(optionId);
        if (closing && !keepsClosedStage) {
            application.setOutcomeStageName(current == null ? null : current.getName());
        } else if (!closing) {
            application.setOutcomeStageName(null);
        }
        return detail(application);
    }

    @Transactional
    public Versioned<List<ApplicationDetail.Section>> replaceSections(long userId, long applicationId,
            Long expectedVersion, List<ApplicationRegistration.Section> sections) {
        var application = changes.begin(userId, applicationId, expectedVersion);
        sectionRepository.deleteAllByApplicationId(applicationId);
        return new Versioned<>(sectionRepository.saveAll(IntStream.range(0, sections.size())
                        .mapToObj(index -> new ApplicationSection(application, sections.get(index).title(),
                                sections.get(index).body(), index + 1))
                        .toList()).stream()
                .map(section -> new ApplicationDetail.Section(section.getId(), section.getTitle(), section.getBody()))
                .toList(), application.getVersion());
    }

    /** 번호가 있는 전형은 유지해 현재 전형 선택을 지키고, 빠진 전형만 지운다. */
    @Transactional
    public Versioned<List<ApplicationDetail.Stage>> updateStages(long userId, long applicationId, Long expectedVersion,
                                                                 List<StagesUpdate.Stage> request) {
        var application = changes.begin(userId, applicationId, expectedVersion);
        var existing = stageRepository.findAllByApplicationIdOrderByPosition(applicationId).stream()
                .collect(Collectors.toMap(ApplicationStage::getId, Function.identity()));
        var keptIds = request.stream().map(StagesUpdate.Stage::id).filter(Objects::nonNull).toList();
        if (new HashSet<>(keptIds).size() != keptIds.size() || !existing.keySet().containsAll(keptIds)) {
            throw new CustomException(ApplicationErrorCode.STAGE_MISMATCH);
        }

        var removed = existing.values().stream().filter(stage -> !keptIds.contains(stage.getId())).toList();
        if (removed.stream().anyMatch(stage -> stage.getId().equals(application.getCurrentStageId()))) {
            application.setCurrentStageId(null);
        }
        stageRepository.deleteAll(removed);
        stageRepository.flush();

        stageRepository.deferPositionCheck();
        var stages = IntStream.range(0, request.size()).mapToObj(index -> {
            var input = request.get(index);
            if (input.id() == null) {
                return new ApplicationStage(application, input.name(), index + 1);
            }
            var stage = existing.get(input.id());
            stage.setName(input.name());
            stage.setPosition(index + 1);
            return stage;
        }).toList();
        stageRepository.saveAllAndFlush(stages);
        stageRepository.checkPositions();
        return new Versioned<>(stages.stream().map(stage -> new ApplicationDetail.Stage(stage.getId(), stage.getName()))
                .toList(), application.getVersion());
    }

    @Transactional
    public void delete(long userId, long applicationId, Long expectedVersion) {
        var application = changes.begin(userId, applicationId, expectedVersion);
        var imageId = application.getSourceImageFileId();
        if (imageId != null) {
            storedFiles.requestDelete(List.of(imageId));
        }
        interviews.requestRecordingDeletes(applicationId);
        applicationRepository.deleteDirectly(applicationId);
    }

    private ApplicationDetail detail(Application application) {
        long applicationId = application.getId();
        var questionSet = setRepository.findByApplicationIdAndUserId(applicationId, application.getUser().getId())
                .orElseThrow();
        return ApplicationDetail.of(application, questionSet,
                sectionRepository.findAllByApplicationIdOrderByPosition(applicationId),
                stageRepository.findAllByApplicationIdOrderByPosition(applicationId),
                questionRepository.findAllBySetIdOrderByPosition(questionSet.getId()));
    }

    @Transactional
    public ApplicationSummary create(long userId, String company, String role) {
        String companyName = company.strip();
        String roleName = role.strip();
        if (companyName.isEmpty() || companyName.length() > 100) {
            throw new IllegalArgumentException("회사명은 1자 이상 100자 이하여야 합니다.");
        }
        if (roleName.isEmpty() || roleName.length() > 150) {
            throw new IllegalArgumentException("직무는 1자 이상 150자 이하여야 합니다.");
        }

        var user = userRepository.findById(userId)
                .orElseThrow(() -> new EntityNotFoundException("사용자를 찾을 수 없습니다."));
        var application = applicationRepository.save(new Application(user, companyName, roleName));
        var questionSet = setRepository.save(new QuestionSet(userId, QuestionSet.Kind.APPLICATION, application.getId()));
        return ApplicationSummary.from(application, questionSet, List.of(), 0);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<ApplicationSummary> findAllByUser(long userId) {
        var questionSets = setRepository.findAllByUserIdAndKind(userId, QuestionSet.Kind.APPLICATION).stream()
                .collect(Collectors.toMap(QuestionSet::getApplicationId, Function.identity()));
        var stages = stageRepository.findAllByApplicationUserIdOrderByPosition(userId).stream()
                .collect(Collectors.groupingBy(stage -> stage.getApplication().getId()));
        var counts = questionRepository.countByUserAndKind(userId, QuestionSet.Kind.APPLICATION).stream()
                .collect(Collectors.toMap(EssayQuestionRepository.SetQuestionCount::getSetId,
                        count -> Math.toIntExact(count.getQuestionCount())));
        return applicationRepository.findAllByUserIdOrderByIdDesc(userId).stream()
                .map(application -> {
                    var set = questionSets.get(application.getId());
                    return ApplicationSummary.from(application, set, stages.getOrDefault(application.getId(), List.of()),
                            counts.getOrDefault(set.getId(), 0));
                })
                .toList();
    }
}
