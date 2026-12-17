package com.janovel.domain.chat.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum ChatErrorCode implements ErrorCode {
    CHAT_CLEARED(HttpStatus.CONFLICT, "답을 기다리는 동안 대화를 지워서 이 답은 저장하지 않았어요."),
    CHAT_NOT_FOUND(HttpStatus.NOT_FOUND, "문항이나 대화 메시지를 찾을 수 없어요."),
    INVALID_REQUEST(HttpStatus.BAD_REQUEST, "요청 내용을 확인해 주세요."),
    CHAT_EXPERIENCE_TOO_LONG(HttpStatus.BAD_REQUEST, "고른 경험이 너무 길어 한 번에 보낼 수 없어요."),
    AI_MONTHLY_LIMIT_EXCEEDED(HttpStatus.TOO_MANY_REQUESTS, "이번 달 AI 사용 한도를 다 썼어요."),
    AI_DRAFT_LIMIT_EXCEEDED(HttpStatus.TOO_MANY_REQUESTS, "초안 생성 한도를 다 썼어요."),
    AI_DAILY_LIMIT_EXCEEDED(HttpStatus.TOO_MANY_REQUESTS, "오늘 AI 사용 한도를 다 썼어요."),
    WRITING_CHAT_FAILED(HttpStatus.BAD_GATEWAY, "AI가 답을 제대로 만들지 못했어요. 다시 보내 주세요."),
    WRITING_CHAT_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "AI 채팅에 연결할 수 없어요."),
    AI_BUSY(HttpStatus.SERVICE_UNAVAILABLE, "지금 사용자가 많아요. 잠시 후 다시 시도해 주세요."),
    WRITING_CHAT_TIMEOUT(HttpStatus.GATEWAY_TIMEOUT, "답변이 너무 오래 걸려 멈췄어요. 다시 보내 주세요.");

    private final HttpStatus status;
    private final String message;

    ChatErrorCode(HttpStatus status, String message) {
        this.status = status;
        this.message = message;
    }

    @Override
    public HttpStatus getStatus() {
        return status;
    }

    @Override
    public String getMessage() {
        return message;
    }

    @Override
    public String getCode() {
        return name();
    }
}
