package com.janovel.domain.application.dto;

import com.janovel.domain.application.entity.Application;
import com.janovel.domain.application.entity.ApplicationStage;
import com.janovel.domain.application.model.ApplicationStatus;
import com.janovel.domain.writing.entity.QuestionSet;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

@Schema(description = "지원 건 목록 항목")
public record ApplicationSummary(long id, String company, String role, ApplicationStatus status,
                                 @Schema(description = "현재 전형 번호", nullable = true) Long currentStageId,
                                 @Schema(description = "종료 결과 선택지 번호", nullable = true) Long outcomeOptionId,
                                 @Schema(description = "채용 전형. 등록한 순서") List<ApplicationDetail.Stage> stages,
                                 @Schema(description = "등록한 자소서 문항 수") int questionCount,
                                 @Schema(description = "마감. 모르면 `null`") Deadline deadline,
                                 @Schema(description = "마지막으로 연 문항 번호. 없으면 첫 문항을 연다.", nullable = true) Long lastQuestionId,
                                 @Schema(description = "지원 건 버전. 고칠 때 `If-Match`로 보낸다.") long version,
                                 @Schema(description = "문항 묶음 버전. 문항 목록을 고칠 때 `If-Match`로 보낸다.") long questionSetVersion) {

    public static ApplicationSummary from(Application application, QuestionSet questionSet,
                                          List<ApplicationStage> stages, int questionCount) {
        return new ApplicationSummary(
                application.getId(),
                application.getCompany(),
                application.getRole(),
                application.getStatus(),
                application.getCurrentStageId(),
                application.getOutcomeOptionId(),
                stages.stream().map(stage -> new ApplicationDetail.Stage(stage.getId(), stage.getName())).toList(),
                questionCount,
                deadlineOf(application),
                questionSet.getLastQuestionId(),
                application.getVersion(),
                questionSet.getVersion()
        );
    }

    static Deadline deadlineOf(Application application) {
        if (application.getDeadlineKind() == null) {
            return null;
        }
        return new Deadline(application.getDeadlineKind(), application.getDeadlineDate(),
                application.getDeadlineTime(), application.getDeadlineTitle(), application.getDeadlineNote(),
                application.getDeadlineColor());
    }
}
