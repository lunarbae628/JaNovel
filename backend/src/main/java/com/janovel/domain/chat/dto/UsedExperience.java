package com.janovel.domain.chat.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "글에 사용한 경험의 클라이언트 ID와 당시 제목")
public record UsedExperience(String id, String title) {
}
