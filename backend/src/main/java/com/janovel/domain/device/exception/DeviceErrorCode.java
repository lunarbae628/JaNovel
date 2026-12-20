package com.janovel.domain.device.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum DeviceErrorCode implements ErrorCode {
    DEVICE_CODE_NOT_FOUND(HttpStatus.NOT_FOUND, "연결 코드를 찾을 수 없어요."),
    DEVICE_NOT_CONNECTED(HttpStatus.SERVICE_UNAVAILABLE, "Codex가 연결되어 있지 않아요."),
    DEVICE_BUSY(HttpStatus.CONFLICT, "Codex가 다른 답을 쓰고 있어요."),
    DEVICE_TIMEOUT(HttpStatus.GATEWAY_TIMEOUT, "Codex가 제때 답하지 않았어요."),
    DEVICE_REQUEST_NOT_FOUND(HttpStatus.NOT_FOUND, "요청을 찾을 수 없어요.");

    private final HttpStatus status;
    private final String message;

    DeviceErrorCode(HttpStatus status, String message) {
        this.status = status;
        this.message = message;
    }

    public HttpStatus getStatus() { return status; }
    public String getMessage() { return message; }
    public String getCode() { return name(); }
}
