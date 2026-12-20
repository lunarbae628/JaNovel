package com.janovel.domain.insight.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** JaNovel 인사이트. 모든 필드가 필수이고, 찾지 못한 항목은 빈 배열이다. */
@Schema(description = "JaNovel 공고 인사이트. 모든 필드가 필수이며 찾지 못한 항목은 빈 배열이다.")
public record PostingInsight(
        @Schema(description = "한 문단 요약") String summary,
        @Schema(description = "회사 개요와 최근 변화") Company company,
        @Schema(description = "공고에 없는, 이 직무가 실제로 하는 일") List<Point> roleReality,
        @Schema(description = "공고 문구에서 읽은 실제 평가 기준") List<Signal> hiringSignals,
        @Schema(description = "어떤 역량을 어떤 종류의 경험으로 증명할지") List<Angle> essayAngles,
        @Schema(description = "현직자·대표 인터뷰, 합격 후기에서 나온 일하는 방식") List<Point> voices,
        @Schema(description = "찾지 못한 것, 확인이 필요한 것") List<String> caveats,
        @Schema(description = "검색으로 확인한 출처 목록") List<Source> sources) {

    public static final List<String> SOURCE_KINDS =
            List.of("official", "news", "interview", "techblog", "job_info", "posting", "other");

    @Schema(description = "근거 출처를 가리키는 한 문장")
    public record Point(
            @Schema(description = "내용") String point,
            @Schema(description = "근거 출처 id 목록", example = "[\"S1\"]") List<String> sourceIds) {
    }

    @Schema(description = "회사 개요와 최근 변화")
    public record Company(
            @Schema(description = "회사 개요") Point overview,
            @Schema(description = "최근 변화") List<Point> recent) {
    }

    @Schema(description = "공고 문구에서 읽은 평가 기준")
    public record Signal(
            @Schema(description = "회사가 중요하게 보는 기준") String signal,
            @Schema(description = "그렇게 읽은 이유") String reading,
            @Schema(description = "공고에서 짧게 인용한 문구") String postingQuote,
            @Schema(description = "근거 출처 id 목록") List<String> sourceIds) {
    }

    @Schema(description = "자기소개서에서 증명할 역량")
    public record Angle(
            @Schema(description = "역량") String competency,
            @Schema(description = "어떤 종류의 경험으로 증명할지") String howToProve) {
    }

    @Schema(description = "검색으로 확인한 출처")
    public record Source(
            @Schema(description = "출처 id", example = "S1") String id,
            @Schema(description = "종류", allowableValues = {"official", "news", "interview", "techblog",
                    "job_info", "posting", "other"}) String kind,
            @Schema(description = "제목") String title,
            @Schema(description = "발행처") String publisher,
            @Schema(description = "날짜") String date,
            @Schema(description = "http(s) 주소") String url) {
    }

    /** OpenAI strict 응답 스키마. 시험 코드(`posting-insight-spike/insight.py`)의 스키마와 같다. */
    public static Map<String, Object> jsonSchema() {
        Map<String, Object> point = obj(
                List.of("point", "sourceIds"),
                "point", string(),
                "sourceIds", array(string()));
        Map<String, Object> source = obj(
                List.of("id", "kind", "title", "publisher", "date", "url"),
                "id", string(),
                "kind", Map.of("type", "string", "enum", SOURCE_KINDS),
                "title", string(),
                "publisher", string(),
                "date", string(),
                "url", string());
        return obj(
                List.of("summary", "company", "roleReality", "hiringSignals", "essayAngles", "voices",
                        "caveats", "sources"),
                "summary", string(),
                "company", obj(List.of("overview", "recent"), "overview", point, "recent", array(point)),
                "roleReality", array(point),
                "hiringSignals", array(obj(
                        List.of("signal", "reading", "postingQuote", "sourceIds"),
                        "signal", string(),
                        "reading", string(),
                        "postingQuote", string(),
                        "sourceIds", array(string()))),
                "essayAngles", array(obj(
                        List.of("competency", "howToProve"),
                        "competency", string(),
                        "howToProve", string())),
                "voices", array(point),
                "caveats", array(string()),
                "sources", array(source));
    }

    private static Map<String, Object> string() {
        return Map.of("type", "string");
    }

    private static Map<String, Object> array(Map<String, Object> items) {
        return Map.of("type", "array", "items", items);
    }

    private static Map<String, Object> obj(List<String> required, Object... propertyPairs) {
        Map<String, Object> properties = new LinkedHashMap<>();
        for (int i = 0; i < propertyPairs.length; i += 2) {
            properties.put((String) propertyPairs[i], propertyPairs[i + 1]);
        }
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "object");
        schema.put("additionalProperties", false);
        schema.put("required", required);
        schema.put("properties", properties);
        return schema;
    }
}
