package com.janovel.domain.application.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

@Schema(description = "계정의 지원 상태 추가·수정 요청")
public record ApplicationStatusInput(
        @Schema(description = "표시 이름. 앞뒤 공백을 뺀 1~30자")
        @NotBlank @Pattern(regexp = "[^\\x00]{1,30}") String name,
        @Schema(description = "색", allowableValues = {"gray", "blue", "purple", "green", "ochre", "pink", "red"})
        @NotNull @Pattern(regexp = "gray|blue|purple|green|ochre|pink|red") String color,
        @Schema(description = "묶음", allowableValues = {"not_started", "in_progress", "done"})
        @NotNull @Pattern(regexp = "not_started|in_progress|done") String group) {

    public ApplicationStatusInput {
        if (name != null) {
            name = name.strip();
        }
    }
}
