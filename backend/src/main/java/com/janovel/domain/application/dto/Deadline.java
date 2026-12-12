package com.janovel.domain.application.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.janovel.domain.application.model.DeadlineKind;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.time.LocalTime;

@Schema(description = "지원 마감. `fixed`는 날짜가 필수이고 나머지 종류는 날짜와 시각을 넣지 않는다.")
public record Deadline(
        @Schema(description = "마감 종류", implementation = String.class,
                allowableValues = {"fixed", "rolling", "until_filled", "always_open"}) @NotNull DeadlineKind kind,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "마감 날짜", example = "2026-12-16") LocalDate date,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "마감 시각. 날짜가 있을 때만 쓴다.", type = "string", pattern = "^([01][0-9]|2[0-3]):[0-5][0-9]$",
                example = "23:59") @JsonFormat(pattern = "HH:mm") LocalTime time,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "일정 제목. `fixed`일 때만 쓴다.", maxLength = 200) @Size(max = 200) String title,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "일정 메모. `fixed`일 때만 쓴다.", maxLength = 5000) @Size(max = 5000) String note,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "일정 색. `fixed`일 때만 쓴다.",
                allowableValues = {"default", "blue", "purple", "green", "ochre", "pink"})
        @Pattern(regexp = "default|blue|purple|green|ochre|pink") String color) {

    @JsonIgnore
    @AssertTrue
    public boolean isConsistent() {
        if (kind == DeadlineKind.FIXED) {
            return date != null;
        }
        return date == null && time == null && title == null && note == null && color == null;
    }
}
