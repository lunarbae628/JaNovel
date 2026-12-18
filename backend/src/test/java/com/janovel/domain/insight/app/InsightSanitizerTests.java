package com.janovel.domain.insight.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.janovel.domain.insight.dto.PostingInsight;
import com.janovel.domain.insight.dto.PostingInsight.Angle;
import com.janovel.domain.insight.dto.PostingInsight.Company;
import com.janovel.domain.insight.dto.PostingInsight.Point;
import com.janovel.domain.insight.dto.PostingInsight.Signal;
import com.janovel.domain.insight.dto.PostingInsight.Source;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class InsightSanitizerTests {

    private static final String URL = "https://a.com/news";

    private static Source source(String id, String url) {
        return new Source(id, "news", "제목", "발행처", "2026-12-01", url);
    }

    private static PostingInsight insight(String summary, List<Point> roleReality, List<Source> sources) {
        return new PostingInsight(summary,
                new Company(new Point("개요", List.of()), List.of()),
                roleReality, List.of(), List.of(), List.of(), List.of(), sources);
    }

    private static PostingInsight withRole(List<Point> roleReality) {
        return insight("요약", roleReality, List.of());
    }

    @Test
    @DisplayName("문장 안의 인라인 링크와 [S1, S2] 표기를 지운다")
    void stripsInlineLinksAndMarkers() {
        String raw = "인수했습니다. ([hankyung.com](https://a.com/x?utm_source=openai)) [S1, S2]";
        PostingInsight cleaned = InsightSanitizer.clean(insight(raw, List.of(), List.of()), Set.of());

        assertThat(cleaned.summary()).isEqualTo("인수했습니다.");
    }

    @Test
    @DisplayName("괄호 없는 링크와 javascript 링크, 단독 [S1] 표기도 지운다")
    void stripsBareLinks() {
        String raw = "앞 [제목](https://a.com/x) 중간 [x](javascript:alert(1)) 뒤 [S3]";
        PostingInsight cleaned = InsightSanitizer.clean(insight(raw, List.of(), List.of()), Set.of());

        assertThat(cleaned.summary()).isEqualTo("앞 중간 뒤");
    }

    @Test
    @DisplayName("괄호로 감싼 출처 표기를 지우고, 비거나 공백뿐인 주의 사항은 버린다")
    void stripsParenthesizedMarkersAndBlankCaveats() {
        PostingInsight raw = new PostingInsight("보입니다(S2·S3). 맞습니다 (S1, S2)", 
                new Company(new Point("개요 (S1)", List.of()), List.of()),
                List.of(), List.of(), List.of(), List.of(), List.of("[S1]", "  ", "남는 주의"), List.of());

        PostingInsight cleaned = InsightSanitizer.clean(raw, Set.of());

        assertThat(cleaned.summary()).isEqualTo("보입니다. 맞습니다");
        assertThat(cleaned.company().overview().point()).isEqualTo("개요");
        assertThat(cleaned.caveats()).containsExactly("남는 주의");
    }

    @Test
    @DisplayName("출처 URL의 utm 값을 지우고 javascript·ftp 출처는 버린다")
    void removesTrackingParamsAndUnsafeSources() {
        PostingInsight raw = insight("요약", List.of(), List.of(
                source("S1", "https://a.com/news?utm_source=openai&id=3"),
                source("S2", "javascript:alert(1)"),
                source("S3", "ftp://a.com/file")));
        Set<String> searched = Set.of("https://a.com/news?id=3", "javascript:alert(1)", "ftp://a.com/file");

        PostingInsight cleaned = InsightSanitizer.clean(raw, searched);

        assertThat(cleaned.sources()).extracting(Source::id).containsExactly("S1");
        assertThat(cleaned.sources().get(0).url()).isEqualTo("https://a.com/news?id=3");
    }

    @Test
    @DisplayName("검색 결과에 없는 URL의 출처와 그 id를 가리키던 sourceIds를 지우고, 끝의 슬래시와 utm 차이는 같은 주소로 본다")
    void dropsSourcesNotInSearchResults() {
        PostingInsight raw = insight("요약",
                List.of(new Point("사실", List.of("S1", "S2"))),
                List.of(source("S1", "https://a.com/news/?utm_medium=x"), source("S2", "https://made-up.com/x")));

        PostingInsight cleaned = InsightSanitizer.clean(raw, Set.of("https://a.com/news?utm_source=openai"));

        assertThat(cleaned.sources()).extracting(Source::id).containsExactly("S1");
        assertThat(cleaned.roleReality().get(0).sourceIds()).containsExactly("S1");
    }

    @Test
    @DisplayName("sources에 없는 sourceIds는 빠진다")
    void dropsUnknownSourceIds() {
        PostingInsight raw = insight("요약",
                List.of(new Point("사실", List.of("S1", "S9"))), List.of(source("S1", URL)));

        PostingInsight cleaned = InsightSanitizer.clean(raw, Set.of(URL));

        assertThat(cleaned.roleReality().get(0).sourceIds()).containsExactly("S1");
    }

    @Test
    @DisplayName("길이를 넘는 항목은 자르지 않고 버리며, 8개와 15개 제한을 지킨다")
    void dropsOverlongItemsWithoutTruncating() {
        List<Point> points = new ArrayList<>();
        points.add(new Point("가".repeat(1001), List.of()));
        points.add(new Point("가".repeat(1000), List.of()));
        for (int i = 0; i < 9; i++) {
            points.add(new Point("항목" + i, List.of()));
        }
        List<Source> sources = new ArrayList<>();
        Set<String> searched = new java.util.HashSet<>();
        for (int i = 1; i <= 17; i++) {
            sources.add(source("S" + i, "https://a.com/" + i));
            searched.add("https://a.com/" + i);
        }

        PostingInsight cleaned = InsightSanitizer.clean(insight("요약", points, sources), searched);

        assertThat(cleaned.roleReality()).hasSize(8);
        assertThat(cleaned.roleReality().get(0).point()).hasSize(1000);
        assertThat(cleaned.roleReality()).extracting(Point::point).noneMatch(p -> p.length() > 1000);
        assertThat(cleaned.sources()).hasSize(15).extracting(Source::id).doesNotContain("S16", "S17");
    }

    @Test
    @DisplayName("요약이 1,000자를 넘으면 IllegalArgumentException이다")
    void rejectsOverlongSummary() {
        PostingInsight raw = insight("가".repeat(1001), List.of(), List.of());

        assertThatThrownBy(() -> InsightSanitizer.clean(raw, Set.of()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("검색 결과가 비면 출처와 sourceIds는 비우되 문장은 남긴다")
    void dropsAllUnverifiedSourcesButKeepsText() {
        PostingInsight raw = insight("요약 문장",
                List.of(new Point("직무 문장", List.of("S1"))), List.of(source("S1", URL)));

        PostingInsight cleaned = InsightSanitizer.clean(raw, Set.of());

        assertThat(cleaned.sources()).isEmpty();
        assertThat(cleaned.summary()).isEqualTo("요약 문장");
        assertThat(cleaned.roleReality()).singleElement().satisfies(p -> {
            assertThat(p.point()).isEqualTo("직무 문장");
            assertThat(p.sourceIds()).isEmpty();
        });
    }

    @Test
    @DisplayName("필수 필드가 null이면 IllegalArgumentException이다")
    void rejectsMissingFields() {
        PostingInsight noSummary = insight(null, List.of(), List.of());
        PostingInsight noCompany = new PostingInsight("요약", null, List.of(), List.of(), List.of(), List.of(),
                List.of(), List.of());
        PostingInsight noSources = insight("요약", List.of(), null);

        assertThatThrownBy(() -> InsightSanitizer.clean(noSummary, Set.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> InsightSanitizer.clean(noCompany, Set.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> InsightSanitizer.clean(noSources, Set.of()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("신호와 역량 항목의 문장도 정리하고, 하나라도 길이를 넘으면 그 항목을 버린다")
    void cleansSignalsAndAngles() {
        PostingInsight raw = new PostingInsight("요약", new Company(new Point("개요 [S1]", List.of("S1")), List.of()),
                List.of(),
                List.of(new Signal("기준", "해석 ([a](https://a.com))", "인용", List.of("S1")),
                        new Signal("기준", "가".repeat(1001), "인용", List.of())),
                List.of(new Angle("역량", "방법 [S1]"), new Angle("가".repeat(1001), "방법")),
                List.of(), List.of("찾지 못함 [S2]"), List.of(source("S1", URL)));

        PostingInsight cleaned = InsightSanitizer.clean(raw, Set.of(URL));

        assertThat(cleaned.company().overview().point()).isEqualTo("개요");
        assertThat(cleaned.hiringSignals()).singleElement()
                .satisfies(s -> assertThat(s.reading()).isEqualTo("해석"));
        assertThat(cleaned.essayAngles()).singleElement()
                .satisfies(a -> assertThat(a.howToProve()).isEqualTo("방법"));
        assertThat(cleaned.caveats()).containsExactly("찾지 못함");
    }

    @Test
    @DisplayName("normalizeUrl은 utm 값과 끝의 슬래시만 지운다")
    void normalizesUrl() {
        assertThat(InsightSanitizer.normalizeUrl("https://a.com/x/?utm_source=a&utm_medium=b")).isEqualTo("https://a.com/x");
        assertThat(InsightSanitizer.normalizeUrl("https://a.com/x?id=1&utm_source=a")).isEqualTo("https://a.com/x?id=1");
        assertThat(InsightSanitizer.normalizeUrl("https://a.com/")).isEqualTo("https://a.com");
    }

    @Test
    @DisplayName("실제 시험 결과를 정리하면 본문 링크가 모두 사라지고 출처 id가 일관된다")
    void cleansRealSpikeOutput() throws IOException {
        PostingInsight raw;
        try (InputStream in = getClass().getResourceAsStream("/insight/echo-insight.json")) {
            raw = JsonMapper.builder().build().readValue(in, PostingInsight.class);
        }
        Set<String> searched = new java.util.HashSet<>();
        raw.sources().forEach(s -> searched.add(s.url()));

        PostingInsight cleaned = InsightSanitizer.clean(raw, searched);

        assertThat(cleaned.summary()).doesNotContain("](").doesNotContain("utm_source");
        List<String> texts = new ArrayList<>(List.of(cleaned.summary(), cleaned.company().overview().point()));
        cleaned.company().recent().forEach(p -> texts.add(p.point()));
        cleaned.roleReality().forEach(p -> texts.add(p.point()));
        cleaned.voices().forEach(p -> texts.add(p.point()));
        cleaned.hiringSignals().forEach(s -> texts.addAll(List.of(s.signal(), s.reading(), s.postingQuote())));
        cleaned.essayAngles().forEach(a -> texts.addAll(List.of(a.competency(), a.howToProve())));
        texts.addAll(cleaned.caveats());
        assertThat(texts).noneMatch(t -> java.util.regex.Pattern.compile("S\\d+").matcher(t).find());
        assertThat(cleaned.company().recent()).allSatisfy(p -> assertThat(p.point()).doesNotContain("]("));
        assertThat(cleaned.sources()).hasSameSizeAs(raw.sources());
        List<String> ids = cleaned.sources().stream().map(Source::id).toList();
        cleaned.roleReality().forEach(p -> assertThat(ids).containsAll(p.sourceIds()));
    }

    @Test
    @SuppressWarnings("unchecked")
    @DisplayName("jsonSchema는 모든 필드를 필수로 요구하는 strict 스키마다")
    void jsonSchemaIsStrict() {
        var schema = PostingInsight.jsonSchema();

        assertThat(schema.get("additionalProperties")).isEqualTo(false);
        assertThat((List<Object>) schema.get("required")).containsExactly("summary", "company", "roleReality",
                "hiringSignals", "essayAngles", "voices", "caveats", "sources");
    }
}
