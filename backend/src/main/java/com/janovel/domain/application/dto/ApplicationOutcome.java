package com.janovel.domain.application.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "지원 결과 선택지")
public record ApplicationOutcome(
        @Schema(description = "결과 선택지 번호") long id,
        @Schema(description = "화면에 표시하는 결과 이름") String name) {
}
