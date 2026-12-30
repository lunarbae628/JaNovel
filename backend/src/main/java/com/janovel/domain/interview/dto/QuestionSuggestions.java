package com.janovel.domain.interview.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.time.Instant;

@Schema(description = "저장 전 면접 예상 질문")
public record QuestionSuggestions(@Schema(description = "검토할 질문 후보") List<Item> questions) {
    @Schema(name = "InterviewQuestionSuggestion", description = "예상 질문과 확인할 역량, 자료에서 인용한 근거")
    public record Item(@Schema(description = "면접 질문") String prompt,
                       @Schema(description = "면접관이 확인할 내용") String intent,
                       @Schema(description = "posting, essay, resume, portfolio, insight, strategy, company, role, review 중 하나") String source,
                       @Schema(description = "자료 원문의 연속된 문구") String quote,
                       @Schema(description = "답변을 더 깊이 확인할 꼬리 질문") String followUp,
                       @Schema(description = "공개 자료 제목") String title,
                       @Schema(description = "검색으로 확인된 출처 링크") String url) {}

    @Schema(name = "InterviewSuggestionRequest", description = "이번 질문 생성에 쓸 자료")
    public record Request(@Schema(description = "면접 일정 식별자. 일정이 없을 때만 생략")
                          @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String roundId,
                          @Schema(description = "지정한 제출본을 포함할지 여부") @NotNull Boolean useSubmissions,
                          @Schema(description = "선택한 이력서 버전. 생략하면 이력서 제외") @Positive Long resumeVersion,
                          @Schema(description = "선택한 포트폴리오 버전. 생략하면 포트폴리오 제외") @Positive Long portfolioVersion,
                          @Schema(description = "질문 ID별로 화면에서 확인한 제출본 수정 시각") @jakarta.validation.constraints.Size(max = 30) Map<Long,Instant> submissionVersions,
                          @Schema(description = "생성 취소에 사용할 식별자") UUID requestId) {}
}
