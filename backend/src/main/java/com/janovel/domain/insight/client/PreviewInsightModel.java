package com.janovel.domain.insight.client;

import com.janovel.domain.insight.app.InsightInput;
import com.janovel.domain.insight.app.StrategyInput;
import com.janovel.domain.insight.dto.ApplicationStrategy.Advice;
import com.janovel.domain.insight.dto.ApplicationStrategy.Evidence;
import com.janovel.domain.insight.dto.PostingInsight;
import com.janovel.domain.insight.dto.PostingInsight.Angle;
import com.janovel.domain.insight.dto.PostingInsight.Company;
import com.janovel.domain.insight.dto.PostingInsight.Point;
import com.janovel.domain.insight.dto.PostingInsight.Signal;
import com.janovel.domain.insight.dto.PostingInsight.Source;
import java.util.List;

/** 키 없이 `local`에서 화면을 확인하기 위한 고정 예시. 웹 검색을 하지 않는다. */
public class PreviewInsightModel implements InsightModel {

    static final String MODEL = "preview";

    @Override
    public Advice advise(long userId, StrategyInput input) {
        var example = input.experiences().getFirst();
        var text = example.details().getFirst();
        return new Advice("예시 전략이에요. 문제를 어떻게 파악하고 해결했는지 보여 주세요.",
                List.of("동료와 함께 일할 때 의견을 조율한 기준을 설명해 보세요."),
                "조율한 뒤 어떤 변화가 생겼는지 확인해 보세요.", "처음 겪은 어려움과 바뀐 결과를 연결해 보세요.",
                "다른 방법도 있었는지, 왜 그 방법을 택했는지 준비해 보세요.",
                List.of(new Evidence(example.title(), text.substring(0, Math.min(120, text.length())))));
    }

    @Override
    public InsightReply analyze(Long userId, InsightInput input) {
        var insight = new PostingInsight(
                "예시 분석이에요. 실제 웹 검색 없이 고정된 내용을 보여 줘요.",
                new Company(new Point("회사 개요 예시예요.", List.of("S1")),
                        List.of(new Point("최근 변화 예시예요.", List.of("S1")))),
                List.of(new Point("공고에 없는 실제 업무 예시예요.", List.of("S1"))),
                List.of(new Signal("협업", "함께 일하는 방식을 중요하게 본다고 읽혀요. 추정이에요.",
                        "원활한 커뮤니케이션", List.of("S1"))),
                List.of(new Angle("문제 해결", "직접 맡아 끝까지 해결한 경험으로 보여 주세요.")),
                List.of(new Point("현직자 인터뷰 예시예요.", List.of("S1"))),
                List.of("예시라서 실제 출처를 확인하지 않았어요."),
                List.of(new Source("S1", "other", "예시 출처", "JaNovel", "", "https://example.com/preview")));
        return new InsightReply(insight, MODEL);
    }
}
