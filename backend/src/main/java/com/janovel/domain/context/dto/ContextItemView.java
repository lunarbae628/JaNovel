package com.janovel.domain.context.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;

@Schema(description = "저장한 내 맥락")
public record ContextItemView(
        String clientId, String category, String title, String organization, String period, String role,
        String content, String result, String source, long version, OffsetDateTime createdAt, OffsetDateTime updatedAt) {
}
