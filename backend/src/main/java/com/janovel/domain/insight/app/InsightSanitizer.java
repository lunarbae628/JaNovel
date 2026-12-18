package com.janovel.domain.insight.app;

import com.janovel.domain.insight.dto.PostingInsight;
import com.janovel.domain.insight.dto.PostingInsight.Angle;
import com.janovel.domain.insight.dto.PostingInsight.Company;
import com.janovel.domain.insight.dto.PostingInsight.Point;
import com.janovel.domain.insight.dto.PostingInsight.Signal;
import com.janovel.domain.insight.dto.PostingInsight.Source;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * 모델이 돌려준 인사이트를 저장하기 전에 정리한다. 문장 안 링크·출처 표기를 지우고, 검색 결과에 없는 출처를 버리며,
 * 길이 제한을 넘는 항목은 자르지 않고 버린다.
 */
public final class InsightSanitizer {

    static final int MAX_TEXT = 1000;
    static final int MAX_ITEMS = 8;
    static final int MAX_SOURCES = 15;

    private static final Pattern WRAPPED_LINK = Pattern.compile("\\(\\s*\\[[^\\]]*\\]\\((?:[^()]|\\([^()]*\\))*\\)\\s*\\)");
    private static final Pattern INLINE_LINK = Pattern.compile("\\[[^\\]]*\\]\\((https?|javascript|ftp)(?:[^()]|\\([^()]*\\))*\\)");
    private static final Pattern MARKER = Pattern.compile("\\[S\\d+(\\s*,\\s*S\\d+)*\\]");
    private static final Pattern PAREN_MARKER = Pattern.compile("\\(\\s*S\\d+(\\s*[,·]\\s*S\\d+)*\\s*\\)");
    private static final Pattern SPACES = Pattern.compile("[ \\t]{2,}");
    private static final Pattern SPACE_BEFORE_PUNCT = Pattern.compile("\\s+([.,!?])");

    private InsightSanitizer() {
    }

    /** 필수 필드가 `null`이거나 요약·개요가 길이 제한을 넘으면 `IllegalArgumentException`이다. */
    public static PostingInsight clean(PostingInsight raw, Set<String> searchedUrls) {
        require(raw != null, "인사이트가 없습니다");
        require(raw.summary() != null && raw.company() != null && raw.company().overview() != null
                && raw.company().recent() != null && raw.roleReality() != null && raw.hiringSignals() != null
                && raw.essayAngles() != null && raw.voices() != null && raw.caveats() != null
                && raw.sources() != null, "필수 필드가 없습니다");

        Set<String> searched = (searchedUrls == null ? Set.<String>of() : searchedUrls).stream()
                .filter(Objects::nonNull).map(InsightSanitizer::normalizeUrl).collect(Collectors.toSet());
        List<Source> sources = cleanSources(raw.sources(), searched);
        Set<String> ids = sources.stream().map(Source::id).collect(Collectors.toSet());

        String summary = text(raw.summary());
        require(summary != null && !summary.isBlank(), "요약이 비어 있습니다");
        Point overview = point(raw.company().overview(), ids);
        require(overview != null, "회사 개요가 비어 있거나 너무 깁니다");

        return new PostingInsight(
                summary,
                new Company(overview, items(raw.company().recent(), p -> point(p, ids))),
                items(raw.roleReality(), p -> point(p, ids)),
                items(raw.hiringSignals(), s -> signal(s, ids)),
                items(raw.essayAngles(), InsightSanitizer::angle),
                items(raw.voices(), p -> point(p, ids)),
                items(raw.caveats(), c -> {
                    String text = text(c);
                    return text == null || text.isBlank() ? null : text;
                }),
                sources);
    }

    /** 비교용 주소다. `utm_*` 쿼리를 지우고 끝의 `/`를 지운다. */
    public static String normalizeUrl(String url) {
        String value = url.strip();
        String fragment = "";
        int hash = value.indexOf('#');
        if (hash >= 0) {
            fragment = value.substring(hash);
            value = value.substring(0, hash);
        }
        String query = "";
        int question = value.indexOf('?');
        if (question >= 0) {
            String kept = java.util.Arrays.stream(value.substring(question + 1).split("&"))
                    .filter(param -> !param.isEmpty())
                    .filter(param -> !param.toLowerCase(Locale.ROOT).startsWith("utm_"))
                    .collect(Collectors.joining("&"));
            query = kept.isEmpty() ? "" : "?" + kept;
            value = value.substring(0, question);
        }
        while (value.endsWith("/")) {
            value = value.substring(0, value.length() - 1);
        }
        return value + query + fragment;
    }

    private static List<Source> cleanSources(List<Source> raw, Set<String> searched) {
        List<Source> kept = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Source source : raw) {
            if (source == null || source.id() == null || source.url() == null || !isHttp(source.url())) {
                continue;
            }
            String url = normalizeUrl(source.url());
            String title = text(source.title());
            String publisher = text(source.publisher());
            String date = text(source.date());
            if (!searched.contains(url) || !seen.add(source.id()) || title == null || publisher == null
                    || date == null || url.length() > MAX_TEXT) {
                continue;
            }
            String kind = PostingInsight.SOURCE_KINDS.contains(source.kind()) ? source.kind() : "other";
            kept.add(new Source(source.id(), kind, title, publisher, date, url));
            if (kept.size() == MAX_SOURCES) {
                break;
            }
        }
        return List.copyOf(kept);
    }

    private static boolean isHttp(String url) {
        try {
            URI uri = new URI(url.strip());
            String scheme = uri.getScheme();
            return ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) && uri.getHost() != null;
        } catch (URISyntaxException e) {
            return false;
        }
    }

    private static Point point(Point raw, Set<String> ids) {
        if (raw == null) {
            return null;
        }
        String text = text(raw.point());
        return text == null || text.isBlank() ? null : new Point(text, sourceIds(raw.sourceIds(), ids));
    }

    private static Signal signal(Signal raw, Set<String> ids) {
        if (raw == null) {
            return null;
        }
        String signal = text(raw.signal());
        String reading = text(raw.reading());
        String quote = text(raw.postingQuote());
        if (signal == null || reading == null || quote == null || signal.isBlank()) {
            return null;
        }
        return new Signal(signal, reading, quote, sourceIds(raw.sourceIds(), ids));
    }

    private static Angle angle(Angle raw) {
        if (raw == null) {
            return null;
        }
        String competency = text(raw.competency());
        String howToProve = text(raw.howToProve());
        if (competency == null || howToProve == null || competency.isBlank()) {
            return null;
        }
        return new Angle(competency, howToProve);
    }

    private static List<String> sourceIds(List<String> raw, Set<String> ids) {
        if (raw == null) {
            return List.of();
        }
        return raw.stream().filter(ids::contains).distinct().limit(MAX_ITEMS).toList();
    }

    /** 변환 결과가 `null`인 항목(길이 초과 등)을 버리고 앞의 8개만 남긴다. */
    private static <T, R> List<R> items(List<T> raw, Function<T, R> clean) {
        return raw.stream().map(item -> item == null ? null : clean.apply(item)).filter(Objects::nonNull)
                .limit(MAX_ITEMS).toList();
    }

    /** 링크·출처 표기를 지운 문장. 1,000자를 넘거나 `null`이면 `null`이다. */
    private static String text(String raw) {
        if (raw == null) {
            return null;
        }
        String text = WRAPPED_LINK.matcher(raw).replaceAll("");
        text = INLINE_LINK.matcher(text).replaceAll("");
        text = MARKER.matcher(text).replaceAll("");
        text = PAREN_MARKER.matcher(text).replaceAll("");
        text = SPACES.matcher(text).replaceAll(" ");
        text = SPACE_BEFORE_PUNCT.matcher(text).replaceAll("$1").strip();
        return text.length() > MAX_TEXT ? null : text;
    }

    private static void require(boolean ok, String message) {
        if (!ok) {
            throw new IllegalArgumentException(message);
        }
    }
}
