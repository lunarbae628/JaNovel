package com.janovel.domain.chat.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "내 경험으로 저장할 수 있는 후보")
public record ExperienceCandidate(String key, String category, String title, String organization, String period,
                                  String situation, String task, String action, String result, String content) {
}
