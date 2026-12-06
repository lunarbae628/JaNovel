package com.janovel.domain.application.dto;

import com.janovel.domain.application.entity.Application;
import com.janovel.domain.application.entity.ApplicationSection;
import com.janovel.domain.application.entity.ApplicationStage;
import com.janovel.domain.writing.entity.EssayQuestion;
import com.janovel.domain.writing.entity.QuestionSet;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

@Schema(description = "지원 건 상세")
public record ApplicationDetail(
        @Schema(description = "지원 건 번호") long id,
        @Schema(description = "회사명") String company,
        @Schema(description = "직무") String role,
        @Schema(description = "이 계정의 지원 상태 번호") long statusId,
        @Schema(description = "마감. 모르면 `null`") Deadline deadline,
        @Schema(description = "공고 주소. 없으면 `null`") String sourceUrl,
        @Schema(description = "공고 원문. 없으면 `null`") String sourceText,
        @Schema(description = "공고 이미지가 연결돼 있는지") boolean hasImage,
        @Schema(description = "공고 항목. 등록한 순서") List<Section> sections,
        @Schema(description = "채용 전형. 등록한 순서") List<Stage> stages,
        @Schema(description = "자소서 문항. 등록한 순서") List<Question> questions,
        @Schema(description = "마지막으로 연 문항 번호. 없으면 첫 문항을 연다.", nullable = true) Long lastQuestionId,
        @Schema(description = "지원 건 버전. 고칠 때 `If-Match`로 보낸다.") long version,
        @Schema(description = "문항 묶음 버전. 문항 목록을 고칠 때 `If-Match`로 보낸다.") long questionSetVersion) {

    public static ApplicationDetail of(Application application, QuestionSet questionSet, List<ApplicationSection> sections,
                                       List<ApplicationStage> stages, List<EssayQuestion> questions) {
        return new ApplicationDetail(application.getId(), application.getCompany(), application.getRole(),
                application.getStatusId(),
                ApplicationSummary.deadlineOf(application), application.getSourceUrl(),
                application.getSourceText(), application.getSourceImageFileId() != null,
                sections.stream().map(section -> new Section(section.getId(), section.getTitle(), section.getBody()))
                        .toList(),
                stages.stream().map(stage -> new Stage(stage.getId(), stage.getName())).toList(),
                questions.stream().map(Question::from).toList(), questionSet.getLastQuestionId(),
                application.getVersion(), questionSet.getVersion());
    }

    @Schema(name = "ApplicationSection", description = "공고 항목")
    public record Section(long id, String title, String body) {
    }

    @Schema(name = "ApplicationQuestion", description = "자소서 문항")
    public record Question(long id, String prompt,
                           @Schema(description = "글자 수 제한. 모르면 `null`", nullable = true) Integer limit) {
        public static Question from(EssayQuestion question) {
            return new Question(question.getId(), question.getPrompt(), question.getCharLimit());
        }
    }

    @Schema(name = "ApplicationStage", description = "채용 전형")
    public record Stage(long id, String name) {
    }
}
