package com.janovel.domain.admin.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.janovel.domain.chat.dto.AiLimits;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;

@Schema(description = "회원별 AI 한도와 사용량")
public record MemberQuota(
        @Schema(description = "선택한 회원") Member member,
        @Schema(description = "한국 집계 날짜") LocalDate day,
        @Schema(description = "현재 요금제") String plan,
        @Schema(types = {"string", "null"}, format = "date-time", description = "적용 종료 시각, null이면 기한 없음") OffsetDateTime endsAt,
        @Schema(description = "현재 요금제 지정의 설정 버전. 미지정이면 none, 사용량과 이벤트는 버전에 포함하지 않는다") String version,
        @Schema(description = "개인 설정. null은 요금제 기본값, -1은 무제한") AiLimits overrides,
        @Schema(description = "이벤트까지 반영한 한도. null은 무제한") AiLimits effective,
        @Schema(description = "유효한 진행 중 요청을 포함한 사용 횟수") AiLimits usage,
        @Schema(description = "선택할 수 있는 요금제") List<Plan> plans) {

    @Schema(name = "AdminMember", description = "회원 식별 정보")
    public record Member(long id, String name, String email) {}

    @Schema(name = "AdminMemberSearch", description = "회원 번호 또는 이름·이메일 검색어")
    public record Search(@NotBlank @Size(max = 254) @Pattern(regexp = "[^\\x00]*") String query) {}

    @Schema(name = "AdminAiPlan", description = "요금제와 기본 한도. null은 무제한")
    public record Plan(String name, AiLimits limits) {}

    @Schema(name = "AdminQuotaChange", description = "요금제와 전체 개인 설정. 각 항목은 null이면 요금제 기본값, -1이면 무제한, 0이면 차단한다.")
    public record Change(@NotBlank @Pattern(regexp = "[^\\x00]*") String plan, @NotNull @Valid Overrides overrides) {}

    @Schema(name = "AdminQuotaOverrides", description = "여섯 항목 모두 JSON 정수 또는 명시적인 null로 보낸다. null은 기본값, -1은 무제한, 0은 사용 불가")
    public record Overrides(
            @Schema(types = {"integer", "null"}, description = "월 전체")
            @JsonProperty(required = true) @JsonDeserialize(using = LimitValue.class)
            @Min(-1) @Max(2147483647) Integer monthly,
            @Schema(types = {"integer", "null"}, description = "월 초안")
            @JsonProperty(required = true) @JsonDeserialize(using = LimitValue.class)
            @Min(-1) @Max(2147483647) Integer monthlyDrafts,
            @Schema(types = {"integer", "null"}, description = "하루 전체")
            @JsonProperty(required = true) @JsonDeserialize(using = LimitValue.class)
            @Min(-1) @Max(2147483647) Integer daily,
            @Schema(types = {"integer", "null"}, description = "하루 초안")
            @JsonProperty(required = true) @JsonDeserialize(using = LimitValue.class)
            @Min(-1) @Max(2147483647) Integer dailyDrafts,
            @Schema(types = {"integer", "null"}, description = "하루 문항 대화")
            @JsonProperty(required = true) @JsonDeserialize(using = LimitValue.class)
            @Min(-1) @Max(2147483647) Integer dailyChats,
            @Schema(types = {"integer", "null"}, description = "하루 경험 정리")
            @JsonProperty(required = true) @JsonDeserialize(using = LimitValue.class)
            @Min(-1) @Max(2147483647) Integer dailyExperiences) {}

    // 빈 문자열이 null(개인 한도 해제)로 변환되기 전에 JSON 타입을 검사한다.
    static final class LimitValue extends ValueDeserializer<Integer> {
        @Override
        public Integer deserialize(JsonParser parser, DeserializationContext context) {
            if (!parser.hasToken(JsonToken.VALUE_NUMBER_INT)) {
                return context.reportInputMismatch(Integer.class, "한도는 정수 또는 null로 입력해 주세요.");
            }
            return parser.getIntValue();
        }
    }
}
