package com.janovel.domain.schedule.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

@Schema(description = "반복에서 한 날짜를 제외하고 그 자리에 만들 일정")
public record ScheduleOccurrenceWrite(
        @Schema(description = "새 일정 식별자") @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String replacementId,
        @Schema(description = "반복 없는 개인 일정") @NotNull @Valid ScheduleItemWrite replacement) {

    @JsonIgnore
    @Schema(hidden = true)
    @AssertTrue
    public boolean isSinglePersonalItem() {
        return replacement == null || (replacement.applicationId() == null && replacement.type() == null
                && "none".equals(replacement.repeat()) && replacement.repeatUntil() == null
                && replacement.skippedDates().isEmpty());
    }
}
