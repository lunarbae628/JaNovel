package com.janovel.domain.schedule.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

@Schema(description = "저장한 일정")
public record ScheduleItemView(
        @Schema(description = "화면이 정한 일정 식별자") String clientId,
        @Schema(description = "일정 버전. 저장할 때마다 1씩 오른다.") long version,
        @Schema(description = "연결된 지원 건 번호. 개인 일정은 null") Long applicationId,
        String kind, String type, String title,
        LocalDate startDate, LocalDate endDate, LocalTime startTime, LocalTime endTime,
        String color, String note, String repeat, LocalDate repeatUntil,
        List<LocalDate> completedDates, List<LocalDate> skippedDates,
        @Schema(description = "면접 유형. 직무, 인성, 임원, 직무·인성 중 하나. 지정하지 않았으면 null") String interviewType) {
}
