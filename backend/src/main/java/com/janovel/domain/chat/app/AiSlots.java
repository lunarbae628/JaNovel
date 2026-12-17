package com.janovel.domain.chat.app;

import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.jobs.OperationLeases;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 문항 대화와 면접 키워드 추출이 함께 쓰는 서비스 전체 OpenAI 호출 자리. */
@Component
public class AiSlots {
    private final OperationLeases leases;
    private final int slots;
    private final Duration wait;

    public AiSlots(OperationLeases leases, @Value("${janovel.ai.concurrency.slots:16}") int slots,
                   @Value("${janovel.ai.concurrency.wait:PT15S}") Duration wait) {
        this.leases = leases;
        this.slots = slots;
        this.wait = wait;
    }

    /** 빈 자리를 설정한 시간까지 기다리고, 끝내 없으면 {@link ChatErrorCode#AI_BUSY}로 거절한다. */
    public OperationLeases.Lease acquire() {
        return leases.acquire("model:chat", slots, wait, ChatErrorCode.AI_BUSY);
    }
}
