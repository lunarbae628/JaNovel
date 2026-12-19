package com.janovel.domain.chat.app;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 이전 대화에 다시 보낼 AI 수정안을 현재 본문과 비교해, 구절마다 반영 여부를 붙인 문구로 만든다.
 * 미반영은 거절이 아니므로 상태만 알리고 판단은 모델에 맡긴다.
 */
final class ProposalHistory {

    private static final Pattern TOKEN = Pattern.compile("\\s+|\\S+\\s*");
    private static final int MAX_TOKENS = 1_500;
    private static final int CONTEXT = 2;
    private static final int SHORT = 30;

    enum Status {
        APPLIED("반영됨", "현재 본문에 반영됨"),
        UNAPPLIED("미반영", "현재 본문에 미반영"),
        UNDECIDED("판단 보류", "판단 보류");

        final String label;
        final String header;

        Status(String label, String header) {
            this.label = label;
            this.header = header;
        }
    }

    private record Edit(String original, String replacement, String before, String after) {}

    private ProposalHistory() {}

    static String describe(String base, String candidate, String current, boolean latest) {
        if (base == null || base.isEmpty()) return candidate;
        List<Edit> edits = edits(tokens(base), tokens(candidate));
        if (edits == null) return previousEdit(base, candidate);
        if (edits.isEmpty()) return candidate;
        String now = current == null ? "" : current;
        List<Status> statuses = edits.stream().map(edit -> status(edit, base, candidate, now)).toList();
        boolean same = statuses.stream().distinct().count() == 1;
        if (!latest && same && statuses.getFirst() == Status.UNAPPLIED) {
            Edit first = edits.getFirst();
            return "이전 수정 제안 " + edits.size() + "곳(현재 본문에 미반영): “" + shorten(first.original())
                    + "” → “" + shorten(first.replacement()) + "”";
        }
        var text = new StringBuilder("수정 제안(").append(same ? statuses.getFirst().header : "현재 본문 기준").append("):");
        for (int i = 0; i < edits.size(); i++) {
            text.append("\n- ");
            if (!same) text.append('[').append(statuses.get(i).label).append("] ");
            text.append('“').append(edits.get(i).original()).append("” → “").append(edits.get(i).replacement()).append('”');
        }
        return text.toString();
    }

    private static Status status(Edit edit, String base, String candidate, String current) {
        if (current.equals(candidate)) return Status.APPLIED;
        if (current.equals(base)) return Status.UNAPPLIED;
        // 같은 문맥이 여러 곳에 있거나 직접 다시 고친 구절은 단정하지 않는다.
        boolean after = occursOnce(current, edit.after()), before = occursOnce(current, edit.before());
        if (after && !before) return Status.APPLIED;
        if (before && !after) return Status.UNAPPLIED;
        return Status.UNDECIDED;
    }

    // 보여 줄 문구 기준으로 판단하도록 단어 뒤의 공백·줄바꿈은 빼고 센다.
    private static boolean unique(String text, String part) {
        String shown = part.strip();
        return !shown.isEmpty() && text.indexOf(shown) == text.lastIndexOf(shown);
    }

    private static boolean occursOnce(String text, String part) {
        int first = text.indexOf(part);
        return !part.isBlank() && first >= 0 && first == text.lastIndexOf(part);
    }

    private static List<String> tokens(String text) {
        var result = new ArrayList<String>();
        Matcher matcher = TOKEN.matcher(text);
        while (matcher.find()) result.add(matcher.group());
        return result;
    }

    // 앞뒤 공통 단어를 걷어 낸 가운데를 단어 단위 최장 공통 부분열로 나누고, 앞뒤 단어를 붙여 현재 본문에서 찾을 문구를 만든다.
    // 가운데가 너무 길면 비교하지 않는다(null).
    private static List<Edit> edits(List<String> a, List<String> b) {
        String base = String.join("", a);
        int head = 0;
        while (head < a.size() && head < b.size() && a.get(head).equals(b.get(head))) head++;
        int endA = a.size(), endB = b.size();
        while (endA > head && endB > head && a.get(endA - 1).equals(b.get(endB - 1))) {
            endA--;
            endB--;
        }
        int n = endA - head, m = endB - head;
        if (n > MAX_TOKENS || m > MAX_TOKENS) return null;
        int[][] lcs = new int[n + 1][m + 1];
        for (int i = n - 1; i >= 0; i--) {
            for (int j = m - 1; j >= 0; j--) {
                lcs[i][j] = a.get(head + i).equals(b.get(head + j)) ? lcs[i + 1][j + 1] + 1
                        : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
            }
        }
        var result = new ArrayList<Edit>();
        int i = 0, j = 0;
        while (i < n || j < m) {
            if (i < n && j < m && a.get(head + i).equals(b.get(head + j))) {
                i++;
                j++;
                continue;
            }
            int startA = i, startB = j;
            while ((i < n || j < m) && !(i < n && j < m && a.get(head + i).equals(b.get(head + j)))) {
                if (j >= m || (i < n && lcs[i + 1][j] >= lcs[i][j + 1])) i++;
                else j++;
            }
            int from = head + startA, to = head + i;
            String prefix = String.join("", a.subList(Math.max(0, from - CONTEXT), from));
            String suffix = String.join("", a.subList(to, Math.min(a.size(), to + CONTEXT)));
            String original = String.join("", a.subList(from, to));
            String replacement = String.join("", b.subList(head + startB, head + j));
            // 같은 표현이 본문 여러 곳에 있으면 어느 자리인지 알 수 있을 때까지 이웃 단어를 함께 보인다.
            int left = from, right = to;
            while (left > Math.max(0, from - CONTEXT) && !unique(base, String.join("", a.subList(left, right)))) left--;
            while (right < Math.min(a.size(), to + CONTEXT) && !unique(base, String.join("", a.subList(left, right)))) right++;
            String shownBefore = String.join("", a.subList(left, from)), shownAfter = String.join("", a.subList(to, right));
            result.add(new Edit((shownBefore + original + shownAfter).strip(), (shownBefore + replacement + shownAfter).strip(),
                    prefix + original + suffix, prefix + replacement + suffix));
        }
        return result;
    }

    private static String shorten(String text) {
        return text.length() > SHORT ? text.substring(0, SHORT) + "…" : text;
    }

    // 비교할 수 없을 만큼 긴 본문은 수정 전후에 공통인 앞뒤만 생략해 보낸다.
    static String previousEdit(String before, String after) {
        int start = 0, left = before.length(), right = after.length();
        while (start < left && start < right && before.charAt(start) == after.charAt(start)) start++;
        while (left > start && right > start && before.charAt(left - 1) == after.charAt(right - 1)) {
            left--;
            right--;
        }
        // 어미나 단어 일부만 잘려서 다음 요청에 전달되지 않게 양쪽을 공백까지 넓힌다.
        while (start > 0 && !Character.isWhitespace(before.charAt(start - 1))) start--;
        while (left < before.length() && !Character.isWhitespace(before.charAt(left))) {
            left++;
            right++;
        }
        String original = before.substring(start, left);
        // 반복된 표현이나 삽입 위치를 구분할 수 없으면 수정안 전체를 보낸다.
        if (original.isEmpty() || before.indexOf(original) != before.lastIndexOf(original)) return after;
        String edit = "수정 제안: “" + original + "” → “" + after.substring(start, right) + "”";
        return edit.length() < after.length() ? edit : after;
    }
}
