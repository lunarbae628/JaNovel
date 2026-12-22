package com.janovel.domain.insight.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;

@Schema(description = "지원 건의 인사이트. JaNovel 인사이트와 내 AI 인사이트를 함께 준다.")
public record InsightView(
        @Schema(description = "JaNovel 인사이트") Janovel janovel,
        @Schema(description = "내 AI 인사이트. 없으면 null", nullable = true) Mine mine) {

    @Schema(description = "JaNovel 인사이트. 결과가 있으면서 분석 중이면 `state`는 진행 상태이고 `result`가 함께 온다.")
    public record Janovel(
            @Schema(description = "상태. 구독하지 않으면 `locked`", allowableValues = {"locked", "none", "queued",
                    "running", "done", "failed"}) String state,
            @Schema(description = "여러 구독자가 공유하는 인사이트인지") boolean shared,
            @Schema(description = "결과를 만든 뒤 공고 내용이 바뀌었는지") boolean inputChanged,
            @Schema(description = "지금 다시 분석을 요청할 수 있는지") boolean refreshable,
            @Schema(description = "결과를 만든 시각", nullable = true) OffsetDateTime generatedAt,
            @Schema(description = "결과를 만든 모델", nullable = true) String model,
            @Schema(description = "분석 결과. 없거나 구독하지 않으면 null", nullable = true) PostingInsight result,
            @Schema(description = "공유 결과에 포함되지 않는 내 지원 전략. 유효한 조사 결과가 없으면 null") ApplicationStrategy strategy) {
    }

    @Schema(description = "사용자 AI가 MCP로 저장한 마크다운 인사이트")
    public record Mine(
            @Schema(description = "마크다운 원문") String markdown,
            @Schema(description = "마지막 저장 시각") OffsetDateTime updatedAt,
            @Schema(description = "내 AI 인사이트 삭제 시 If-Match로 보낼 버전") long version) {
    }
}
