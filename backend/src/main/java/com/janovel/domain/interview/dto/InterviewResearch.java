package com.janovel.domain.interview.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

public record InterviewResearch(List<Finding> findings) {
    public record Finding(String type, String title, String point, String url) {}
    @Schema(description = "면접 질문에 활용할 공개 조사 결과")
    public record Summary(@Schema(description = "검색 출처를 확인한 항목 수") int count) {}
}
