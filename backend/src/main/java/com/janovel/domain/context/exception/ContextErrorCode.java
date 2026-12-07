package com.janovel.domain.context.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum ContextErrorCode implements ErrorCode {
    CONTEXT_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 맥락이에요. 최신 내용을 불러와 주세요."),
    CONTEXT_NOT_FOUND(HttpStatus.NOT_FOUND, "맥락 항목을 찾을 수 없어요."),
    CONTEXT_LIMIT_EXCEEDED(HttpStatus.BAD_REQUEST, "내 맥락은 500개까지 둘 수 있어요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "If-Match에는 맥락 버전 번호를 보내 주세요.");

    private final HttpStatus status;
    private final String message;

    ContextErrorCode(HttpStatus status, String message) {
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
