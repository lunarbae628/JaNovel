package com.janovel.domain.interview.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum InterviewErrorCode implements ErrorCode {
    INVALID_PORTFOLIO(HttpStatus.BAD_REQUEST, "포트폴리오 PDF를 확인해 주세요."),
    PORTFOLIO_STORAGE_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "포트폴리오 파일을 저장하지 못했어요."),
    INVALID_RESUME(HttpStatus.BAD_REQUEST, "이력서 PDF와 본문을 확인해 주세요."),
    RESUME_STORAGE_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "이력서 파일을 저장하지 못했어요."),
    INTERVIEW_CANCELLED(HttpStatus.CONFLICT, "질문 생성을 취소했어요."),
    INTERVIEW_MATERIAL_CHANGED(HttpStatus.CONFLICT, "면접 자료가 바뀌었어요. 내용을 확인한 뒤 다시 시도해 주세요."),
    INVALID_INTERVIEW_ROUND(HttpStatus.BAD_REQUEST, "이 지원 건의 면접 일정을 선택해 주세요."),
    QUESTION_LIMIT_EXCEEDED(HttpStatus.BAD_REQUEST, "면접 질문은 지원 건마다 200개까지 저장할 수 있어요."),
    INTERVIEW_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 면접 준비예요. 최신 내용을 불러와 주세요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "If-Match에는 면접 준비 버전 번호를 보내 주세요."),
    INTERVIEW_QUESTION_NOT_FOUND(HttpStatus.NOT_FOUND, "면접 질문을 찾을 수 없어요."),
    INVALID_RECORDING_VERSION(HttpStatus.BAD_REQUEST, "If-Match에 녹음 버전을 보내 주세요."),
    RECORDING_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 녹음이 바뀌었어요. 최신 녹음을 확인해 주세요."),
    RECORDING_NOT_FOUND(HttpStatus.NOT_FOUND, "녹음이 없어요."),
    RECORDING_TYPE_UNSUPPORTED(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "webm, ogg, mp4 녹음만 올릴 수 있어요."),
    RECORDING_TOO_LARGE(HttpStatus.CONTENT_TOO_LARGE, "녹음은 10MB까지 올릴 수 있어요."),
    STORAGE_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "녹음을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.");

    private final HttpStatus status;
    private final String message;

    InterviewErrorCode(HttpStatus status, String message) {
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
