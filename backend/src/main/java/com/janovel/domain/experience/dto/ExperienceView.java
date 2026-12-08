package com.janovel.domain.experience.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;

@Schema(description = "저장한 내 경험")
public record ExperienceView(
        String clientId, String category, String title, String organization, String period, String situation,
        String task, String action, String result, String content, long version, OffsetDateTime createdAt, OffsetDateTime updatedAt) {
}
