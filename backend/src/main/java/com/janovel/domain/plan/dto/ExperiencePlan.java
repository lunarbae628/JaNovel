package com.janovel.domain.plan.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import java.util.UUID;

@Schema(description = "지원 건의 자소서 경험 배치")
public record ExperiencePlan(
        @Schema(description = "배치 버전. 최초 0") long version,
        @Schema(description = "문항 묶음 버전") long questionSetVersion,
        @Schema(description = "배치 저장·건너뛰기 또는 작성 이력이 있는지") boolean started,
        @Schema(description = "문항 순서대로 고른 경험") List<Row> questions) {

    @Schema(name = "ExperiencePlanRow", description = "한 문항에 배치한 경험")
    public record Row(long questionId, String prompt, Integer charLimit,
            @Schema(description = "저장한 본문·스냅샷·제출본 유무") boolean hasWriting,
            @Schema(description = "경험의 clientId 목록") List<String> experienceIds,
            @Schema(description = "유지한 추천과 그 근거. 직접 고른 경험만 있으면 null") Recommendation recommendation) {}

    @Schema(name = "ExperienceRecommendation", description = "한 문항의 추천과 자료에서 확인한 인용문")
    public record Recommendation(UUID id, long questionId, String experienceId,
            String reason, String postingQuote, String insight, String experienceQuote) {}

    @Schema(name = "ExperienceSuggestions", description = "아직 배치에 반영하지 않은 추천")
    public record Suggestions(List<Recommendation> recommendations) {}
}
