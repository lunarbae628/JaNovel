package com.janovel.domain.chat.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

public record WritingFeedback(List<Point> points, List<Check> checks) {
    public boolean hasValidContent(List<String> previousTitles) {
        return points != null && !points.isEmpty() && points.size() <= 4 && checks != null && checks.size() <= 4
                && points.stream().allMatch(point -> point != null && point.hasValidContent())
                && checks.stream().allMatch(check -> check != null && valid(check.title()))
                && checks.stream().map(Check::title).toList().equals(previousTitles);
    }

    public boolean quotesMatch(String body) {
        return points.stream().allMatch(point -> point.quoteMatches(body));
    }

    private static boolean valid(String text) {
        return text != null && !text.isBlank() && text.indexOf(0) < 0;
    }

    public record Point(
            @Schema(allowableValues = {"improve", "ask", "keep"}) String type,
            String title,
            @Schema(description = "본문에서 그대로 인용한 구절") String quote,
            String reason,
            @Schema(description = "추가 확인이 필요한 사실 한 가지") String question,
            @Schema(description = "선택 반영할 대체 구절") String suggestion) {
        boolean quoteMatches(String body) {
            int start = body.indexOf(quote);
            return start >= 0 && ("keep".equals(type) || start == body.lastIndexOf(quote));
        }

        boolean hasValidContent() {
            if (!valid(title) || !valid(reason) || !valid(quote)
                    || question == null || suggestion == null || type == null) return false;
            return switch (type) {
                case "ask" -> valid(question) && question.length() <= 500 && suggestion.isEmpty();
                case "keep" -> question.isEmpty() && suggestion.isEmpty();
                case "improve" -> question.isEmpty() && valid(suggestion) && !quote.equals(suggestion);
                default -> false;
            };
        }
    }

    public record Check(@Schema(description = "이전 피드백의 항목 제목") String title, boolean resolved) {}
}
