package com.janovel.domain.context.dto;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.util.Objects;

@Schema(description = "맥락 항목 저장 요청")
public record ContextItemWrite(
        @JsonUnwrapped @Valid @NotNull ContextItemFields fields,
        @Schema(description = "처음 저장한 출처") @Pattern(regexp = "direct|chatgpt|claude|other") String source) {

    public ContextItemWrite {
        source = Objects.requireNonNullElse(source, "direct");
    }
}
