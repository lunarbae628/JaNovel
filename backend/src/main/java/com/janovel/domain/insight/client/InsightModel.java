package com.janovel.domain.insight.client;

import com.janovel.domain.insight.app.InsightInput;

public interface InsightModel {

    /**
     * 웹 검색으로 공고 인사이트를 만든다. 공유 분석은 요청자가 탈퇴한 뒤에도 이어지므로 `userId`는 `null`일 수 있다.
     *
     * @throws InsightModelException 호출이나 응답 처리에 실패했을 때
     */
    InsightReply analyze(Long userId, InsightInput input);
}
