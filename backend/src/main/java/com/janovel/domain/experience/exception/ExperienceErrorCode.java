package com.janovel.domain.experience.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum ExperienceErrorCode implements ErrorCode {
    EXPERIENCE_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 경험이에요. 최신 내용을 불러와 주세요."),
    EXPERIENCE_NOT_FOUND(HttpStatus.NOT_FOUND, "경험 항목을 찾을 수 없어요."),
    EXPERIENCE_INBOX_FULL(HttpStatus.BAD_REQUEST, "JaNovel에서 받은 경험을 먼저 정리해 주세요."),
    EXPERIENCE_LIMIT_EXCEEDED(HttpStatus.BAD_REQUEST, "내 경험은 1,000개까지 둘 수 있어요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "If-Match에는 경험 버전 번호를 보내 주세요.");

    private final HttpStatus status;
    private final String message;

    ExperienceErrorCode(HttpStatus status, String message) {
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
