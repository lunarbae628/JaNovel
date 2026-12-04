package com.janovel.domain.application.dto;

import com.janovel.domain.application.entity.Application;
import com.janovel.domain.application.model.ApplicationStatus;
import com.janovel.domain.writing.entity.QuestionSet;
import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "지원 건 목록 항목")
public record ApplicationSummary(long id, String company, String role, ApplicationStatus status,
                                 @Schema(description = "마감. 모르면 `null`") Deadline deadline,
                                 @Schema(description = "마지막으로 연 문항 번호. 없으면 첫 문항을 연다.", nullable = true) Long lastQuestionId,
                                 @Schema(description = "지원 건 버전. 고칠 때 `If-Match`로 보낸다.") long version,
                                 @Schema(description = "문항 묶음 버전. 문항 목록을 고칠 때 `If-Match`로 보낸다.") long questionSetVersion) {

    public static ApplicationSummary from(Application application, QuestionSet questionSet) {
        return new ApplicationSummary(
                application.getId(),
                application.getCompany(),
                application.getRole(),
                application.getStatus(),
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
