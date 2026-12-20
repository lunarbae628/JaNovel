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

    /** before·after는 앞뒤 단어를 1개부터 CONTEXT개까지 붙인 수정 전·후 문구다. */
    private record Edit(String original, String replacement, List<String> before, List<String> after) {}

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
        // 넓은 문맥을 먼저 본다. 이웃 문장이 바뀌었을 때도 수정 전후의 위치가 유일해야 한다.
        for (int k = edit.before().size() - 1; k >= 0; k--) {
            String before = edit.before().get(k), after = edit.after().get(k);
            if (matches(base, before) != 1 || matches(candidate, after) != 1) continue;
            Status status = status(before, after, current);
            if (status != Status.UNDECIDED) return status;
        }
        return Status.UNDECIDED;
    }

    private static Status status(String before, String after, String current) {
        int applied = matches(current, after), kept = matches(current, before);
        if (applied == 1 && kept == 0) return Status.APPLIED;
        if (kept == 1 && applied == 0) return Status.UNAPPLIED;
        if (applied != 1 || kept != 1) return Status.UNDECIDED;
        // 덧붙이거나 지우기만 한 구절은 한 문구가 다른 문구 안에 들어 있다. 이때는 긴 쪽이 현재 본문의 상태다.
        if (after.length() > before.length() && matches(after, before) == 1) return Status.APPLIED;
        if (before.length() > after.length() && matches(before, after) == 1) return Status.UNAPPLIED;
        return Status.UNDECIDED;
    }

    // 보여 줄 문구 기준으로 판단하도록 단어 뒤의 공백·줄바꿈은 빼고 센다.
    private static boolean unique(String text, String part) {
        String shown = part.strip();
        return !shown.isEmpty() && text.indexOf(shown) == text.lastIndexOf(shown);
    }

    // 단어 경계에서만 세고, 위치가 모호해지는 두 번째 일치에서 멈춘다.
    private static int matches(String text, String part) {
        if (part.isBlank()) return 0;
        int count = 0;
        for (int start = text.indexOf(part); start >= 0; start = text.indexOf(part, start + 1)) {
            int end = start + part.length();
            if (start > 0 && !Character.isWhitespace(text.charAt(start - 1))) continue;
            if (end < text.length() && !Character.isWhitespace(text.charAt(end - 1))
                    && !Character.isWhitespace(text.charAt(end))) continue;
            if (++count == 2) break;
        }
        return count;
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
        // 바뀐 구간을 모은 뒤 공백만 바뀐 구간은 빼고, 공통 단어 하나 이하로 붙어 있는 구간은 합친다.
        var ranges = new ArrayList<int[]>();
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
            int[] range = {head + startA, head + i, head + startB, head + j};
            if (String.join("", a.subList(range[0], range[1])).strip()
                    .equals(String.join("", b.subList(range[2], range[3])).strip())) continue;
            int[] last = ranges.isEmpty() ? null : ranges.getLast();
            if (last != null && range[0] - last[1] < CONTEXT) {
                last[1] = range[1];
                last[3] = range[3];
            } else {
                ranges.add(range);
            }
        }
        var result = new ArrayList<Edit>();
        for (int[] range : ranges) {
            int from = range[0], to = range[1];
            String original = String.join("", a.subList(from, to));
            String replacement = String.join("", b.subList(range[2], range[3]));
            var before = new ArrayList<String>();
            var after = new ArrayList<String>();
            for (int k = 1; k <= CONTEXT; k++) {
                String prefix = String.join("", a.subList(Math.max(0, from - k), from));
                String suffix = String.join("", a.subList(to, Math.min(a.size(), to + k)));
                // 문장 뒤에 글이 더 붙어도 같은 문맥으로 세도록 마지막 단어 뒤의 공백은 제외한다.
                before.add((prefix + original + suffix).stripTrailing());
                after.add((prefix + replacement + suffix).stripTrailing());
            }
            // 같은 표현이 본문 여러 곳에 있으면 어느 자리인지 알 수 있을 때까지 이웃 단어를 함께 보인다.
            int left = from, right = to;
            while (left > Math.max(0, from - CONTEXT) && !unique(base, String.join("", a.subList(left, right)))) left--;
            while (right < Math.min(a.size(), to + CONTEXT) && !unique(base, String.join("", a.subList(left, right)))) right++;
            String shownBefore = String.join("", a.subList(left, from)), shownAfter = String.join("", a.subList(to, right));
            result.add(new Edit((shownBefore + original + shownAfter).strip(), (shownBefore + replacement + shownAfter).strip(),
                    before, after));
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
