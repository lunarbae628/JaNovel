package com.janovel.domain.plan.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

@Schema(description = "조회한 두 버전과 현재 화면의 모든 문항")
public record PlanWrite(
        @NotNull @PositiveOrZero Long version,
        @NotNull @PositiveOrZero Long questionSetVersion,
        @NotNull @Size(max = 30) List<@NotNull @Valid Selection> questions) {

    @Schema(name = "ExperienceSelection", description = "문항에 사용할 경험. 비울 때는 빈 배열")
    public record Selection(@NotNull @Positive Long questionId,
            @NotNull @Size(max = 1000) List<@NotBlank @Size(max = 100) @Pattern(regexp = "[^\\x00]*") String> experienceIds,
            @Schema(description = "기존 추천을 유지할 때 그 문항의 추천 ID, 직접 선택은 null") UUID recommendationId) {}
}
