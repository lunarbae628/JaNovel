package com.janovel.domain.insight.app;

import com.janovel.domain.insight.dto.PostingInsight;
import java.util.List;

/** 웹 검색이 끝난 뒤 별도의 비공개 요청에만 사용한다. */
public record StrategyInput(String company, String role, PostingInsight analysis, List<Experience> experiences) {
    public record Experience(String title, List<String> details) {}
}
