package com.janovel.domain.insight.app;

import com.janovel.domain.application.dto.ImportedPosting;
import java.util.List;

/** 웹 검색 분석에 넘기는 공고 내용. */
public record InsightInput(String company, String role, String deadline, List<ImportedPosting.Section> sections,
                           List<String> stages, List<ImportedPosting.Question> questions, String sourceText) {
}
