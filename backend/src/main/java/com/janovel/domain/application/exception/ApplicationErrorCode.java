package com.janovel.domain.application.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum ApplicationErrorCode implements ErrorCode {
    APPLICATION_NOT_FOUND(HttpStatus.NOT_FOUND, "지원 건을 찾을 수 없어요."),
    APPLICATION_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 지원 건이에요. 최신 내용을 불러와 주세요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "If-Match에는 버전 번호를 보내 주세요."),
    STAGE_MISMATCH(HttpStatus.BAD_REQUEST, "이 지원 건의 전형 번호를 한 번씩만 보내 주세요."),
    OUTCOME_MISMATCH(HttpStatus.BAD_REQUEST, "종료할 때 내 지원 결과 선택지만 고를 수 있어요."),
    IMAGE_NOT_FOUND(HttpStatus.NOT_FOUND, "저장된 공고 이미지가 없어요."),
    IMAGE_TYPE_UNSUPPORTED(HttpStatus.BAD_REQUEST, "PNG, JPEG, WebP 이미지를 올려 주세요."),
    IMAGE_STORAGE_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "공고 이미지를 올리지 못했어요. 다시 시도해 주세요."),
    QUESTION_NOT_FOUND(HttpStatus.NOT_FOUND, "자소서 문항을 찾을 수 없어요."),
    QUESTION_SET_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 문항 목록이에요. 최신 내용을 불러와 주세요."),
    QUESTION_LIMIT_EXCEEDED(HttpStatus.CONFLICT, "자소서 문항은 30개까지 둘 수 있어요."),
    QUESTION_ORDER_MISMATCH(HttpStatus.BAD_REQUEST, "순서에는 지금 있는 문항을 빠짐없이 한 번씩 담아 주세요.");

    private final HttpStatus status;
    private final String message;

    ApplicationErrorCode(HttpStatus status, String message) {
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
