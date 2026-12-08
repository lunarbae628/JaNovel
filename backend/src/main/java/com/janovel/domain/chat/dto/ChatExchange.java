package com.janovel.domain.chat.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "한 번의 요청에서 저장한 사용자 메시지와 AI 답변")
public record ChatExchange(ChatMessageView user, ChatMessageView assistant) {
}
