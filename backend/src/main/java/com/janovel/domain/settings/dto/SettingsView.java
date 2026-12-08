package com.janovel.domain.settings.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "계정의 AI 개인 설정")
public record SettingsView(
        @Schema(description = "희망 직무") String targetRole,
        @Schema(description = "문체 선호") String writingStyle,
        @Schema(description = "설정 버전. 저장한 설정이 없으면 0", minimum = "0") long version) {
}
