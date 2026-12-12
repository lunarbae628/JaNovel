package com.janovel.domain.experience.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Objects;

@Schema(description = "직접 저장과 가져오기에 공통인 경험 항목 내용")
public record ExperienceFields(
        @Schema(description = "경험 분류") @NotBlank
        @Pattern(regexp = "experience|project|education|skill|certificate|award") String category,
        @Schema(description = "제목") @NotBlank @Size(max = 200) @Pattern(regexp = "[^\\x00]*") String title,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "기관") @Size(max = 200) @Pattern(regexp = "[^\\x00]*") String organization,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "기간") @Size(max = 100) @Pattern(regexp = "[^\\x00]*") String period,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "상황") @Size(max = 1000) @Pattern(regexp = "[^\\x00]*") String situation,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "역할·과제") @Size(max = 1000) @Pattern(regexp = "[^\\x00]*") String task,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "행동") @Size(max = 3000) @Pattern(regexp = "[^\\x00]*") String action,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "결과") @Size(max = 1000) @Pattern(regexp = "[^\\x00]*") String result,
        @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "내용") @Size(max = 4000) @Pattern(regexp = "[^\\x00]*") String content) {

    public ExperienceFields {
        organization = Objects.requireNonNullElse(organization, "");
        period = Objects.requireNonNullElse(period, "");
        situation = Objects.requireNonNullElse(situation, "");
        task = Objects.requireNonNullElse(task, "");
        action = Objects.requireNonNullElse(action, "");
        result = Objects.requireNonNullElse(result, "");
        content = Objects.requireNonNullElse(content, "");
    }

    @JsonIgnore
    @AssertTrue(message = "선택한 경험 분류에서 사용할 수 없는 칸이 있어요.")
    public boolean isCategoryFieldsValid() {
        if ("experience".equals(category) || "project".equals(category)) {
            return content.isEmpty();
        }
        return situation.isEmpty() && task.isEmpty() && action.isEmpty() && result.isEmpty();
    }
}
