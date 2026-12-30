package com.janovel.domain.interview.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;

public record InterviewResearch(List<Finding> findings) {
    @Schema(name = "InterviewFinding", description = "검색 출처가 확인된 공개 자료")
    public record Finding(@Schema(description = "company 회사, role 직무, review 후기") String type,
                          @Schema(description = "자료 제목") String title, @Schema(description = "확인한 내용") String point,
                          @Schema(description = "원문 링크") String url) {}
    @Schema(name = "InterviewResearchView", description = "면접 인사이트")
    public record View(@Schema(description = "none, running, ready, failed") String status,
                       @Schema(description = "완료된 조사 시각") OffsetDateTime researchedAt,
                       @Schema(description = "공개 조사 자료") List<Finding> findings) {}
    @Schema(description = "면접 질문에 활용할 공개 조사 결과")
    public record Summary(@Schema(description = "검색 출처를 확인한 항목 수") int count,
                          @Schema(description = "이미 진행 중인 조사가 있으면 true") boolean running) {}
}
