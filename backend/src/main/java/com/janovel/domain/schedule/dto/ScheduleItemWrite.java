package com.janovel.domain.schedule.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

@Schema(description = "일정 저장 요청. 같은 `clientId`로 보내면 통째로 바꾼다.")
public record ScheduleItemWrite(
        @Schema(description = "연결할 지원 건 번호. 개인 일정은 생략한다. 한 번 정하면 바꿀 수 없다.") Long applicationId,
        @Schema(description = "`event` 또는 `task`", example = "task") @NotNull @Pattern(regexp = "event|task") String kind,
        @Schema(description = "종류. 생략하거나 `면접`, `과제`, `코딩테스트`, `마감`, `기타`", example = "면접")
        @Pattern(regexp = "면접|과제|코딩테스트|마감|기타") String type,
        @Schema(description = "제목. 앞뒤 공백을 제거한 뒤 1~200자", example = "기술 면접")
        @NotBlank @Size(max = 200) @Pattern(regexp = "[^\\x00]*") String title,
        @Schema(description = "시작일. 지원 건 일정만 날짜 없이 둘 수 있고, 그때는 종료일도 비운다.") LocalDate startDate,
        @Schema(description = "종료일. 시작일 이후") LocalDate endDate,
        @Schema(description = "시작 시각") LocalTime startTime,
        @Schema(description = "종료 시각") LocalTime endTime,
        @Schema(description = "색. `default`, `blue`, `purple`, `green`, `ochre`, `pink`. 생략하면 `default`")
        @Pattern(regexp = "default|blue|purple|green|ochre|pink") String color,
        @Schema(description = "메모. 최대 5,000자") @Size(max = 5000) @Pattern(regexp = "[^\\x00]*") String note,
        @Schema(description = "반복. `none`, `daily`, `weekly`. 생략하면 `none`. 반복은 하루짜리 개인 일정만 된다.")
        @Pattern(regexp = "none|daily|weekly") String repeat,
        @Schema(description = "반복 종료일") LocalDate repeatUntil,
        @Schema(description = "완료한 날짜. 최대 1,000개") @Size(max = 1000) List<@NotNull LocalDate> completedDates,
        @Schema(description = "건너뛴 날짜. 최대 1,000개") @Size(max = 1000) List<@NotNull LocalDate> skippedDates) {

    public ScheduleItemWrite {
        title = title == null ? null : title.strip();
        color = color == null ? "default" : color;
        note = note == null ? "" : note;
        repeat = repeat == null ? "none" : repeat;
        completedDates = completedDates == null ? List.of() : completedDates;
        skippedDates = skippedDates == null ? List.of() : skippedDates;
    }

    @JsonIgnore
    @Schema(hidden = true)
    @AssertTrue
    public boolean isDateRuleValid() {
        if ((startDate == null) != (endDate == null)) {
            return false;
        }
        if (startDate == null && applicationId == null) {
            return false;
        }
        if (startDate != null && endDate.isBefore(startDate)) {
            return false;
        }
        if (!"none".equals(repeat) && (startDate == null || !startDate.equals(endDate))) {
            return false;
        }
        return applicationId == null || "none".equals(repeat);
    }
}
