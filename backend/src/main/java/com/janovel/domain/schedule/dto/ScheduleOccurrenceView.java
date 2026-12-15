package com.janovel.domain.schedule.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "반복 일정 한 회차의 수정 결과")
public record ScheduleOccurrenceView(
        @Schema(description = "해당 날짜를 제외한 원본 반복 일정") ScheduleItemView original,
        @Schema(description = "별도로 저장한 일정") ScheduleItemView replacement) {
}
