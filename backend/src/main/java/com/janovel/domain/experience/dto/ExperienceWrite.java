package com.janovel.domain.experience.dto;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;

@Schema(description = "경험 항목 저장 요청")
public record ExperienceWrite(
        @JsonUnwrapped @Valid @NotNull ExperienceFields fields) {
}
