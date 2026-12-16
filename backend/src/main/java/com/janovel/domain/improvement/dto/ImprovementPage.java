package com.janovel.domain.improvement.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;

@Schema(description = "운영자가 보는 개선 요청 목록")
public record ImprovementPage(
        @Schema(description = "최신순 최대 30건") List<Item> items,
        @Schema(description = "전체 건수") long total,
        @Schema(description = "아직 열지 않은 건수") long unread,
        @Schema(description = "다음 요청의 before 값. 마지막이면 null") Long nextBefore) {

    @Schema(name = "ImprovementItem", description = "접수된 개선 요청")
    public record Item(
            @Schema(description = "접수 순번") long id,
            @Schema(description = "의견 본문") String content,
            @Schema(description = "접수 시각") OffsetDateTime createdAt,
            @Schema(description = "최초 열람 시각. 미열람이면 null") OffsetDateTime readAt) {}
}
