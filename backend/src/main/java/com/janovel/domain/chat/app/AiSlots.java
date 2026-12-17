package com.janovel.domain.chat.app;

import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.jobs.OperationLeases;
import java.time.Duration;
import java.util.concurrent.Semaphore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 문항 대화와 면접 키워드 추출이 함께 쓰는 서비스 전체 OpenAI 호출 자리. */
@Component
public class AiSlots {
    private final OperationLeases leases;
    private final int slots;
    private final Duration wait;
    private final Semaphore waiting;

    public AiSlots(OperationLeases leases, @Value("${janovel.ai.concurrency.slots:16}") int slots,
                   @Value("${janovel.ai.concurrency.wait:PT15S}") Duration wait,
                   @Value("${janovel.ai.concurrency.max-waiting:32}") int maxWaiting) {
        if (slots < 1) throw new IllegalArgumentException("janovel.ai.concurrency.slots는 1 이상이어야 합니다.");
        if (maxWaiting < 0) throw new IllegalArgumentException("janovel.ai.concurrency.max-waiting은 0 이상이어야 합니다.");
        // 모델 응답(채팅 55초·면접 30초)과 저장까지 브라우저(80초·50초), 중복 방지(75초), 사용량 선점(90초) 안에 마친다.
        if (wait.isNegative() || wait.compareTo(Duration.ofSeconds(15)) > 0) {
            throw new IllegalArgumentException("janovel.ai.concurrency.wait는 0~15초여야 합니다.");
        }
        this.waiting = new Semaphore(maxWaiting);
        this.leases = leases;
        this.slots = slots;
        this.wait = wait;
    }

    /** 서버별 대기 건수나 설정한 대기 시간을 넘으면 {@link ChatErrorCode#AI_BUSY}로 거절한다. */
    public OperationLeases.Lease acquire() {
        return leases.acquire("model:chat", slots, wait, ChatErrorCode.AI_BUSY, waiting);
    }
}
