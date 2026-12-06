package com.janovel.domain.application.dto;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import tools.jackson.databind.JsonNode;

@Schema(description = "지원 건의 상태 변경 요청")
public record ApplicationStatusChange(
        @Schema(description = "이 계정의 상태 번호", requiredMode = Schema.RequiredMode.REQUIRED) long statusId) {

    @JsonCreator
    public static ApplicationStatusChange fromJson(@JsonProperty("statusId") JsonNode statusId) {
        Long id = StrictId.parse(statusId);
        if (id == null) {
            throw new IllegalArgumentException("statusId is required");
        }
        return new ApplicationStatusChange(id);
    }
}
