package com.janovel.domain.context.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Objects;

@Schema(description = "맥락 항목 저장 요청")
public record ContextItemWrite(
        @Schema(description = "맥락 분류") @NotBlank
        @Pattern(regexp = "experience|project|education|skill|certificate|award|style|goal") String category,
        @Schema(description = "제목") @NotBlank @Size(max = 200) @Pattern(regexp = "[^\\x00]*") String title,
        @Schema(description = "기관") @Size(max = 200) @Pattern(regexp = "[^\\x00]*") String organization,
        @Schema(description = "기간") @Size(max = 100) @Pattern(regexp = "[^\\x00]*") String period,
        @Schema(description = "역할") @Size(max = 200) @Pattern(regexp = "[^\\x00]*") String role,
        @Schema(description = "내용") @Size(max = 4000) @Pattern(regexp = "[^\\x00]*") String content,
        @Schema(description = "결과") @Size(max = 1000) @Pattern(regexp = "[^\\x00]*") String result,
        @Schema(description = "처음 저장한 출처") @Pattern(regexp = "direct|chatgpt|claude|other") String source) {

    public ContextItemWrite {
        organization = Objects.requireNonNullElse(organization, "");
        period = Objects.requireNonNullElse(period, "");
        role = Objects.requireNonNullElse(role, "");
        content = Objects.requireNonNullElse(content, "");
        result = Objects.requireNonNullElse(result, "");
        source = Objects.requireNonNullElse(source, "direct");
    }
}
