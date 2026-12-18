package com.janovel.domain.insight.client;

/** 인사이트 모델 호출 실패. 메시지는 내부 로그용이며 사용자에게 보여 주지 않는다. */
public class InsightModelException extends RuntimeException {

    public InsightModelException(String message) {
        super(message);
    }

    public InsightModelException(String message, Throwable cause) {
        super(message, cause);
    }
}
