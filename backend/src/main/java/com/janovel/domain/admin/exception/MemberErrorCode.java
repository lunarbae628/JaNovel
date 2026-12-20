package com.janovel.domain.admin.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum MemberErrorCode implements ErrorCode {
    MEMBER_NOT_FOUND(HttpStatus.NOT_FOUND, "회원을 찾을 수 없어요."),
    INVALID_PLAN(HttpStatus.BAD_REQUEST, "요금제를 다시 선택해 주세요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "조회한 한도 버전이 필요해요."),
    MEMBER_QUOTA_CONFLICT(HttpStatus.CONFLICT, "회원 한도가 바뀌었어요. 다시 불러와 주세요.");

    private final HttpStatus status;
    private final String message;

    MemberErrorCode(HttpStatus status, String message) {
        this.status = status;
        this.message = message;
    }

    @Override public HttpStatus getStatus() { return status; }
    @Override public String getMessage() { return message; }
    @Override public String getCode() { return name(); }
}
