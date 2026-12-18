package com.janovel.domain.insight.client;

import com.janovel.domain.insight.dto.PostingInsight;

/** 정리를 마친 인사이트와 만든 모델 이름. */
public record InsightReply(PostingInsight insight, String model) {
}
