package com.janovel.domain.settings.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

@Schema(description = "개인 설정 전체 저장 요청")
public record SettingsWrite(
        @Schema(description = "희망 직무. 비우려면 빈 문자열을 보낸다")
        @NotNull @Size(max = 1000) @Pattern(regexp = "[^\\x00]*") String targetRole,
        @Schema(description = "문체 선호. 비우려면 빈 문자열을 보낸다")
        @NotNull @Size(max = 2000) @Pattern(regexp = "[^\\x00]*") String writingStyle) {
}
