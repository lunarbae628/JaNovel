package com.janovel.domain.insight.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum InsightErrorCode implements ErrorCode {
    INSIGHT_SUBSCRIPTION_REQUIRED(HttpStatus.FORBIDDEN, "구독하면 인사이트를 볼 수 있어요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "If-Match에는 내 AI 인사이트의 버전 번호를 보내 주세요."),
    INSIGHT_CONFLICT(HttpStatus.CONFLICT, "새로 저장된 분석이 있어요. 내용을 확인한 뒤 다시 삭제해 주세요."),
    INSIGHT_NOT_DUE(HttpStatus.CONFLICT, "아직 다시 분석할 수 없어요."),
    INSIGHT_DAILY_LIMIT(HttpStatus.TOO_MANY_REQUESTS, "오늘 분석할 수 있는 횟수를 다 썼어요."),
    INSIGHT_MARKDOWN_BLANK(HttpStatus.BAD_REQUEST, "인사이트 내용을 입력해 주세요."),
    INSIGHT_MARKDOWN_TOO_LONG(HttpStatus.BAD_REQUEST, "인사이트는 30,000자까지 저장할 수 있어요."),
    INSIGHT_MARKDOWN_INVALID(HttpStatus.BAD_REQUEST, "인사이트에 저장할 수 없는 문자가 있어요.");

    private final HttpStatus status;
    private final String message;

    InsightErrorCode(HttpStatus status, String message) {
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
