package com.janovel.domain.settings.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum SettingsErrorCode implements ErrorCode {
    SETTINGS_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 설정이에요. 최신 내용을 불러와 주세요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "If-Match에는 개인 설정 버전 번호를 보내 주세요.");

    private final HttpStatus status;
    private final String message;

    SettingsErrorCode(HttpStatus status, String message) {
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
