package com.janovel.domain.experience.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;

@Schema(description = "AI에서 받아 사용자의 선택을 기다리는 경험")
public record ExperienceInboxView(long id, String category, String title, String organization, String period,
        String situation, String task, String action, String result, String content, OffsetDateTime createdAt) {

    public ExperienceImportWrite.Item toImportItem() {
        var fields = new ExperienceFields(category, title, organization, period, situation, task, action, result, content);
        return new ExperienceImportWrite.Item("inbox-" + id, fields);
    }
}
