package com.janovel.domain.insight.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import java.util.Map;

@Schema(description = "지원자 본인만 보는 전략. 공고 조사와 별도로 처리한다.")
public record ApplicationStrategy(
        @Schema(description = "empty는 내용이 있는 경험이 없음, none은 미생성, stale은 자료 변경",
                allowableValues = {"empty", "none", "queued", "running", "done", "failed", "stale"}) String state,
        @Schema(description = "현재 자료로 만든 전략. 완료 전에는 null") Advice result) {

    public record Advice(
            @Schema(description = "지원 방향 한 문장") String direction,
            @Schema(description = "회사가 보는 기준에 비춰 강조할 강점과 이유") List<String> strengths,
            @Schema(description = "보완할 점") String gap,
            @Schema(description = "자소서에서 풀어낼 방향") String writing,
            @Schema(description = "면접에서 준비할 내용") String interview,
            @Schema(description = "본인 경험 원문에서 확인한 근거") List<Evidence> evidence) {}

    public record Evidence(@Schema(description = "경험 제목") String title,
                           @Schema(description = "경험에서 인용한 구절") String quote) {}

    public static Map<String, Object> jsonSchema() {
        var text = Map.of("type", "string");
        var evidence = Map.of("type", "object", "additionalProperties", false,
                "required", List.of("title", "quote"), "properties", Map.of("title", text, "quote", text));
        return Map.of("type", "object", "additionalProperties", false,
                "required", List.of("direction", "strengths", "gap", "writing", "interview", "evidence"),
                "properties", Map.of("direction", text, "gap", text, "writing", text, "interview", text,
                        "strengths", Map.of("type", "array", "items", text),
                        "evidence", Map.of("type", "array", "items", evidence)));
    }
}
