package com.janovel.domain.interview.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

@Schema(description = "내 지원 건의 면접 요약. 질문·답변·기록 메모 본문은 포함하지 않는다.")
public record InterviewSummary(
        @Schema(description = "지원 건 서버 번호") long applicationId,
        @Schema(description = "예상 질문 수") long questionCount,
        @Schema(description = "최신순 연습 기록. 같은 시각이면 저장된 순서") List<PracticeRecord> records) {
    @Schema(description = "연습 기록 요약")
    public record PracticeRecord(
            @Schema(description = "기록 식별자") String id,
            @Schema(description = "연습 시각") Instant createdAt,
            @Schema(description = "연습 시간(초)") int duration,
            @Schema(description = "expected 또는 materials. 생략 가능") String mode) {}
}
