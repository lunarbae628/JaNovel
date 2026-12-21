package com.janovel.domain.application.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum ApplicationErrorCode implements ErrorCode {
    APPLICATION_NOT_FOUND(HttpStatus.NOT_FOUND, "지원 건을 찾을 수 없어요."),
    APPLICATION_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 지원 건이에요. 최신 내용을 불러와 주세요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "If-Match에는 버전 번호를 보내 주세요."),
    STAGE_MISMATCH(HttpStatus.BAD_REQUEST, "이 지원 건의 전형 번호를 한 번씩만 보내 주세요."),
    STATUS_NOT_FOUND(HttpStatus.NOT_FOUND, "상태를 찾을 수 없어요."),
    STATUS_NOT_ASSIGNABLE(HttpStatus.BAD_REQUEST, "상태를 찾을 수 없어요.", "STATUS_NOT_FOUND"),
    STATUS_ORDER_MISMATCH(HttpStatus.BAD_REQUEST, "순서에는 지금 있는 상태를 빠짐없이 한 번씩 담아 주세요."),
    STATUS_MOVE_REQUIRED(HttpStatus.BAD_REQUEST, "지원 건을 옮길 다른 상태를 골라 주세요."),
    STATUS_LAST_ONE(HttpStatus.BAD_REQUEST, "마지막 상태는 지울 수 없어요."),
    STATUS_NAME_DUPLICATE(HttpStatus.CONFLICT, "이미 같은 이름의 상태가 있어요."),
    STATUS_LIMIT_EXCEEDED(HttpStatus.BAD_REQUEST, "상태는 30개까지 둘 수 있어요."),
    IMAGE_NOT_FOUND(HttpStatus.NOT_FOUND, "저장된 공고 이미지가 없어요."),
    IMAGE_TYPE_UNSUPPORTED(HttpStatus.BAD_REQUEST, "PNG, JPEG, WebP 이미지를 올려 주세요."),
    IMAGE_STORAGE_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "공고 이미지를 올리지 못했어요. 다시 시도해 주세요."),
    QUESTION_NOT_FOUND(HttpStatus.NOT_FOUND, "자소서 문항을 찾을 수 없어요."),
    EXPERIENCE_PLAN_TOO_LONG(HttpStatus.BAD_REQUEST, "추천할 자료가 너무 많아요. 문항에 쓸 경험을 직접 골라 주세요."),
    EXPERIENCE_PLAN_CONFLICT(HttpStatus.CONFLICT, "문항이나 경험 배치가 바뀌었어요. 최신 내용을 확인해 주세요."),
    QUESTION_SET_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 문항 목록이에요. 최신 내용을 불러와 주세요."),
    QUESTION_LIMIT_EXCEEDED(HttpStatus.CONFLICT, "자소서 문항은 30개까지 둘 수 있어요."),
    QUESTION_ORDER_MISMATCH(HttpStatus.BAD_REQUEST, "순서에는 지금 있는 문항을 빠짐없이 한 번씩 담아 주세요.");

    private final HttpStatus status;
    private final String message;
    private final String code;

    ApplicationErrorCode(HttpStatus status, String message) {
        this(status, message, null);
    }

    ApplicationErrorCode(HttpStatus status, String message, String code) {
        this.status = status;
        this.message = message;
        this.code = code == null ? name() : code;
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
        return code;
    }
}
