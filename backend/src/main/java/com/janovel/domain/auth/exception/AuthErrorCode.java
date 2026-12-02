package com.janovel.domain.auth.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum AuthErrorCode implements ErrorCode {
    AUTH_REQUIRED(HttpStatus.UNAUTHORIZED, "로그인이 필요해요."),
    AUTH_FORBIDDEN(HttpStatus.FORBIDDEN, "이 요청을 처리할 권한이 없어요."),
    AUTH_BUSY(HttpStatus.SERVICE_UNAVAILABLE, "로그인 요청이 많아요. 잠시 후 다시 시도해 주세요."),
    ORIGIN_NOT_ALLOWED(HttpStatus.FORBIDDEN, "허용되지 않은 요청 출처예요.");

    private final HttpStatus status;
    private final String message;

    AuthErrorCode(HttpStatus status, String message) {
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
