package com.janovel.domain.schedule.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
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
        @Schema(description = "개인 일정은 `event` 또는 `task`, 지원 건 일정은 `event`만 가능", example = "task") @NotNull @Pattern(regexp = "event|task") String kind,
        @Schema(description = "종류. `면접`, `과제`, `코딩테스트`, `기타`. 지원 건에서 생략하면 `기타`. `마감`은 기존 마감 일정을 수정할 때만 유지할 수 있다.", example = "면접")
        @Pattern(regexp = "면접|과제|코딩테스트|마감|기타") String type,
        @Schema(description = "제목. 앞뒤 공백을 제거한 뒤 1~200자", example = "기술 면접")
        @NotBlank @Size(max = 200) @Pattern(regexp = "[^\\x00]*") String title,
        @Schema(description = "시작일. 지원 건 일정만 날짜 없이 둘 수 있고, 그때는 종료일도 비운다.") LocalDate startDate,
        @Schema(description = "종료일. 시작일 이후") LocalDate endDate,
        @Schema(description = "시작 시각") LocalTime startTime,
        @Schema(description = "시작 시각이 있어야 하며 같은 날에는 시작 시각보다 이를 수 없다.") LocalTime endTime,
        @Schema(description = "색. `default`, `blue`, `purple`, `green`, `ochre`, `pink`. 생략하면 `default`")
        @Pattern(regexp = "default|blue|purple|green|ochre|pink") String color,
        @Schema(description = "메모. 최대 5,000자") @Size(max = 5000) @Pattern(regexp = "[^\\x00]*") String note,
        @Schema(description = "반복. `none`, `daily`, `weekly`. 생략하면 `none`. 반복은 하루짜리 개인 일정만 된다.")
        @Pattern(regexp = "none|daily|weekly") String repeat,
        @Schema(description = "반복 종료일") LocalDate repeatUntil,
        @Schema(description = "완료한 날짜. 최대 1,000개") @Size(max = 1000) List<@NotNull LocalDate> completedDates,
        @Schema(description = "건너뛴 날짜. 최대 1,000개") @Size(max = 1000) List<@NotNull LocalDate> skippedDates,
        @Schema(description = "지원 건 면접 유형. 기존 일정에서 생략하면 기존 값을 유지한다.", allowableValues = {"직무", "인성", "임원", "직무·인성"})
        @JsonInclude(JsonInclude.Include.NON_NULL) @Pattern(regexp = "직무|인성|임원|직무·인성") String interviewType) {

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
    @AssertTrue(message = "면접 유형은 지원 건에 연결된 면접 일정에만 설정할 수 있어요.")
    public boolean isInterviewTypeValid() {
        return interviewType == null || (applicationId != null && "면접".equals(type));
    }

    @JsonIgnore
    @Schema(hidden = true)
    @AssertTrue(message = "지원 건에 연결할 때는 kind에 event를 입력해 주세요. task는 개인 일정에만 쓸 수 있어요.")
    public boolean isApplicationKindValid() {
        return applicationId == null || "event".equals(kind);
    }

    @JsonIgnore
    @Schema(hidden = true)
    @AssertTrue(message = "종료 시각에는 시작 시각이 필요하고, 같은 날에는 시작 시각보다 이를 수 없어요.")
    public boolean isTimeRangeValid() {
        return endTime == null || (startTime != null
                && (!java.util.Objects.equals(startDate, endDate) || !endTime.isBefore(startTime)));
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
