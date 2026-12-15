package com.janovel.domain.schedule.exception;

import com.janovel.global.exception.ErrorCode;
import org.springframework.http.HttpStatus;

public enum ScheduleErrorCode implements ErrorCode {
    SCHEDULE_CONFLICT(HttpStatus.CONFLICT, "다른 곳에서 먼저 바뀐 일정이에요. 최신 내용을 불러와 주세요."),
    SCHEDULE_SKIP_LIMIT(HttpStatus.BAD_REQUEST, "반복 일정에서 건너뛸 수 있는 날짜는 최대 1,000개예요."),
    SCHEDULE_APPLICATION_FIXED(HttpStatus.BAD_REQUEST, "일정의 지원 건은 바꿀 수 없어요."),
    SCHEDULE_DEADLINE_RESERVED(HttpStatus.BAD_REQUEST, "지원 마감은 공고에서 설정해 주세요."),
    INVALID_VERSION(HttpStatus.BAD_REQUEST, "If-Match에는 일정 버전 번호를 보내 주세요.");

    private final HttpStatus status;
    private final String message;

    ScheduleErrorCode(HttpStatus status, String message) {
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
