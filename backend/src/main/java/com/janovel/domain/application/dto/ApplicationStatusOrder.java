package com.janovel.domain.application.dto;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import java.util.ArrayList;
import java.util.List;
import tools.jackson.databind.JsonNode;

@Schema(description = "계정의 지원 상태 순서 변경 요청")
public record ApplicationStatusOrder(
        @Schema(description = "새 순서대로 나열한 내 상태 번호 전부") @NotNull List<@NotNull Long> ids) {

    @JsonCreator
    public static ApplicationStatusOrder fromJson(@JsonProperty("ids") JsonNode ids) {
        if (ids == null || ids.isNull()) {
            return new ApplicationStatusOrder(null);
        }
        if (!ids.isArray()) {
            throw new IllegalArgumentException("ids must be an array");
        }
        var parsed = new ArrayList<Long>();
        for (var id : ids) {
            parsed.add(StrictId.parse(id));
        }
        return new ApplicationStatusOrder(parsed);
    }
}
