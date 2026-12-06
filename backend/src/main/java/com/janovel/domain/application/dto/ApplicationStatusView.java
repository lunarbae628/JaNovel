package com.janovel.domain.application.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "계정의 지원 상태 항목")
public record ApplicationStatusView(
        @Schema(description = "상태 번호") long id,
        @Schema(description = "표시 이름") String name,
        @Schema(description = "색", allowableValues = {"gray", "blue", "purple", "green", "ochre", "pink", "red"}) String color,
        @Schema(description = "묶음", allowableValues = {"not_started", "in_progress", "done"}) String group,
        @Schema(description = "이 상태를 쓰는 지원 건 수") int applicationCount) {
}
