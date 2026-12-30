package com.janovel.global.devseed;

import com.janovel.domain.application.app.ApplicationService;
import com.janovel.domain.application.app.ApplicationStatuses;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.application.dto.ApplicationStatusChange;
import com.janovel.domain.application.dto.ApplicationStatusView;
import com.janovel.domain.application.dto.Deadline;
import com.janovel.domain.auth.app.DevAccount;
import com.janovel.domain.experience.app.Experiences;
import com.janovel.domain.experience.dto.ExperienceFields;
import com.janovel.domain.experience.dto.ExperienceWrite;
import com.janovel.domain.interview.app.InterviewPreparations;
import com.janovel.domain.interview.dto.InterviewPreparationWrite;
import com.janovel.domain.schedule.app.ScheduleItems;
import com.janovel.domain.schedule.dto.ScheduleItemWrite;
import com.janovel.domain.writing.app.WritingHistory;
import com.janovel.domain.writing.dto.DraftWrite;
import com.janovel.domain.writing.dto.SnapshotCreate;
import com.janovel.domain.writing.dto.VersionCreate;
import com.janovel.domain.writing.dto.VersionUpdate;
import jakarta.validation.Validator;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * 로컬 개발 계정에 지원 건이 하나도 없으면 `dev-seed/sample-workspace.json`의 예시 작업공간을 넣는다.
 * 화면과 같은 데이터가 되도록 API가 쓰는 서비스와 요청 검증을 그대로 거치고, 한 트랜잭션으로 넣어 중간에
 * 실패하면 아무것도 남기지 않는다. 실패는 되돌린 뒤 예외로 local 서버 시작을 멈춘다.
 * 개발 계정의 지원 건을 모두 지우면 다음 시작 때 예시를 다시 넣는다.
 */
@Profile("local")
@Component
public class DevSeed implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(DevSeed.class);
    private static final String SAMPLE = "dev-seed/sample-workspace.json";

    private final DevAccount devAccount;
    private final ApplicationService applications;
    private final ApplicationStatuses statuses;
    private final WritingHistory writing;
    private final Experiences experiences;
    private final JdbcClient jdbc;
    private final ScheduleItems schedule;
    private final InterviewPreparations interviews;
    private final Validator validator;
    private final JsonMapper json;
    private final TransactionTemplate transaction;

    public DevSeed(DevAccount devAccount, ApplicationService applications, ApplicationStatuses statuses,
                   WritingHistory writing, ScheduleItems schedule, InterviewPreparations interviews, Experiences experiences,
                   Validator validator, JsonMapper json, JdbcClient jdbc,
                   TransactionTemplate transaction) {
        this.devAccount = devAccount;
        this.applications = applications;
        this.statuses = statuses;
        this.writing = writing;
        this.experiences = experiences;
        this.jdbc = jdbc;
        this.schedule = schedule;
        this.interviews = interviews;
        this.validator = validator;
        this.json = json;
        this.transaction = transaction;
    }

    @Override
    public void run(ApplicationArguments args) {
        long userId = devAccount.findOrCreate();
        transaction.executeWithoutResult(status -> {
            if (!applications.findAllByUser(userId).isEmpty()) {
                return;
            }
            var sample = read();
            var statusIds = statuses.list(userId).stream()
                    .collect(Collectors.toMap(ApplicationStatusView::name, ApplicationStatusView::id));
            for (var application : sample.applications()) {
                if (!statusIds.containsKey(application.status())) {
                    throw new IllegalStateException("예시 지원 상태를 찾을 수 없습니다: " + application.status());
                }
            }
            // 목록은 최근 등록한 지원 건이 먼저라, 거꾸로 넣어야 JSON(브라우저 예시) 순서대로 보인다.
            sample.applications().reversed().forEach(application -> seed(userId, application, statusIds.get(application.status())));
            if (experiences.list(userId).isEmpty()) {
                for (var item : sample.experiences()) {
                    experiences.save(userId, item.clientId(), 0, valid(new ExperienceWrite(new ExperienceFields(
                            item.category(), item.title(), item.organization(), item.period(), item.situation(),
                            item.task(), item.action(), item.result(), item.content()))));
                }
            }
            jdbc.sql("""
                    INSERT INTO user_settings (user_id, target_role, writing_style, version)
                    VALUES (?, ?, ?, 1)
                    ON CONFLICT (user_id) DO NOTHING
                    """)
                    .params(userId, sample.settings().targetRole(), sample.settings().writingStyle()).update();
            log.info("개발 계정에 예시 지원 건 {}개를 넣었습니다.", sample.applications().size());
        });
    }

    private Sample read() {
        try (InputStream input = new ClassPathResource(SAMPLE).getInputStream()) {
            return json.readValue(input, Sample.class);
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }

    private void seed(long userId, SampleApplication sample, long statusId) {
        var detail = applications.register(userId, valid(new ApplicationRegistration(sample.company(), sample.role(),
                sample.deadline(), null, null, sample.sections(), sample.stages(),
                sample.questions().stream().map(question ->
                        new ApplicationRegistration.Question(question.prompt(), question.limit(), null)).toList())));
        if (statusId != detail.statusId()) {
            applications.changeStatus(userId, detail.id(), detail.version(), new ApplicationStatusChange(statusId));
        }
        for (int index = 0; index < sample.questions().size(); index++) {
            var history = sample.questions().get(index).writing();
            if (history != null) {
                write(userId, detail.questions().get(index).id(), history);
            }
        }
        for (var event : sample.events()) {
            schedule.save(userId, "event-" + UUID.randomUUID(), null, valid(new ScheduleItemWrite(detail.id(),
                    "event", event.type(), event.title(), event.date(), event.date(), event.time(), null, null,
                    event.note(), null, null, null, null, null)));
        }
        if (sample.interview() != null) {
            interviews.save(userId, detail.id(), null, valid(sample.interview()));
        }
    }

    /**
     * 첫 버전은 등록할 때 생긴 `기본` 버전의 이름을 바꿔 쓰고, 나머지는 빈 버전으로 만든다. 단계마다 작성 중인 글을
     * 저장하거나 그 글로 스냅샷을 남긴다. 새 버전이 현재 버전이 되므로 마지막 버전이 아닌 버전을 열 때만 따로 연다.
     */
    private void write(long userId, long questionId, SampleWriting sample) {
        var initial = writing.find(userId, questionId).versions().getFirst();
        long openId = 0;
        long activeId = 0;
        for (int index = 0; index < sample.versions().size(); index++) {
            var version = sample.versions().get(index);
            long versionId;
            long revision;
            if (index == 0) {
                writing.updateVersion(userId, initial.id(), valid(new VersionUpdate(version.name(), version.description())));
                versionId = initial.id();
                revision = initial.draft().revision();
            } else {
                var created = writing.createVersion(userId, questionId,
                        valid(new VersionCreate(version.name(), version.description(), null)));
                versionId = created.id();
                revision = created.draft().revision();
            }
            String body = "";
            for (var step : version.steps()) {
                if (step.draft() != null) {
                    body = step.draft();
                    revision = writing.saveDraft(userId, versionId, valid(new DraftWrite(body, revision))).revision();
                } else {
                    revision = writing.createSnapshot(userId, versionId, valid(new SnapshotCreate(body, revision,
                            step.snapshot().title(), step.snapshot().description()))).draft().revision();
                }
            }
            activeId = versionId;
            if (version.name().equals(sample.open())) {
                openId = versionId;
            }
        }
        if (openId == 0) {
            throw new IllegalStateException("예시 문항에 열 버전이 없습니다: " + sample.open());
        }
        if (openId != activeId) {
            writing.openVersion(userId, questionId, openId);
        }
    }

    private <T> T valid(T request) {
        var violations = validator.validate(Objects.requireNonNull(request));
        if (!violations.isEmpty()) {
            throw new IllegalStateException("예시 데이터가 요청 검증을 통과하지 못했습니다: " + violations.stream()
                    .map(violation -> violation.getPropertyPath() + " " + violation.getMessage())
                    .collect(Collectors.joining(", ")));
        }
        return request;
    }

    record SampleExperience(String clientId, String category, String title, String organization, String period,
                            String situation, String task, String action, String result, String content) {
    }

    record SampleSettings(String targetRole, String writingStyle) {
    }

    record Sample(List<SampleApplication> applications, List<SampleExperience> experiences, SampleSettings settings) {
    }

    record SampleApplication(String company, String role, Deadline deadline,
                             List<ApplicationRegistration.Section> sections, List<String> stages, String status,
                             List<SampleQuestion> questions, List<SampleEvent> events,
                             InterviewPreparationWrite interview) {

        SampleApplication {
            events = events == null ? List.of() : events;
        }
    }

    record SampleQuestion(String prompt, Integer limit, SampleWriting writing) {
    }

    record SampleWriting(List<SampleVersion> versions, String open) {
    }

    record SampleVersion(String name, String description, List<SampleStep> steps) {
    }

    /** 작성 중인 글 저장(`draft`) 또는 그 글로 스냅샷 남기기(`snapshot`) 중 하나 */
    record SampleStep(String draft, SampleSnapshot snapshot) {
    }

    record SampleSnapshot(String title, String description) {
    }

    record SampleEvent(String title, String type, LocalDate date, LocalTime time, String note) {
    }
}
