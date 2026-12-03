package com.janovel.domain.application.app;

import com.janovel.domain.application.dto.ImportedPosting.Question;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

/**
 * 같은 공고·직무에 계정들이 낸 문항 세트 표를 모아, 서로 다른 계정 3명이 확인한 세트를 고른다.
 * 비교에만 정규화한 문구를 쓰고, 화면에는 그 세트를 지지한 가장 최근 표의 원문을 보여 준다.
 */
public final class QuestionConsensus {

    static final int REQUIRED = 3;

    private QuestionConsensus() {
    }

    public record Vote(long userId, List<Question> questions, Instant updatedAt) {
    }

    public record Confirmed(String setId, List<Question> questions) {
    }

    /** 앞뒤·연속 공백, 따옴표 종류, 끝의 마침표, 가운뎃점과 그 앞뒤 띄어쓰기 차이를 없앤다. */
    public static String normalizePrompt(String prompt) {
        String text = Normalizer.normalize(prompt, Normalizer.Form.NFC)
                .replaceAll("[“”＂]", "\"")
                .replaceAll("[‘’＇]", "'")
                .replaceAll("[·ㆍ‧•]", " ")
                .replaceAll("(?U)\\s+", " ")
                .strip();
        return text.replaceAll("[.。]+$", "").strip();
    }

    public static String setId(List<Question> questions) {
        var key = new StringBuilder();
        for (Question question : questions) {
            // 길이를 앞에 붙여 문구 안의 구분자와 섞이지 않게 한다.
            String prompt = normalizePrompt(question.prompt());
            key.append(prompt.length()).append(':').append(prompt).append('|')
                    .append(question.limit() == null ? "-" : question.limit()).append('\n');
        }
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(key.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    public static Optional<Confirmed> choose(List<Vote> votes, Map<String, Integer> objectionsBySetId) {
        var candidates = new LinkedHashMap<String, List<Question>>();
        for (Vote vote : votes) {
            candidates.putIfAbsent(setId(vote.questions()), vote.questions());
        }
        var confirmed = new ArrayList<Tally>();
        candidates.forEach((id, questions) -> {
            if (objectionsBySetId.getOrDefault(id, 0) >= REQUIRED) {
                return;
            }
            var supporters = votes.stream().filter(vote -> supports(vote.questions(), questions)).toList();
            long accounts = supporters.stream().map(Vote::userId).distinct().count();
            if (accounts >= REQUIRED) {
                Vote latest = supporters.stream().max(Comparator.comparing(Vote::updatedAt)).orElseThrow();
                confirmed.add(new Tally(id, questions, latest, accounts));
            }
        });
        return confirmed.stream()
                .max(Comparator.comparingLong(Tally::accounts)
                        .thenComparingLong(tally -> knownLimits(tally.questions()))
                        .thenComparing(tally -> tally.latest().updatedAt()))
                .map(tally -> new Confirmed(tally.id(), display(tally.latest().questions(), tally.questions())));
    }

    /** 문구가 같고, 문항마다 표의 제한이 비어 있거나 세트의 제한과 같으면 그 세트를 지지한다. */
    private static boolean supports(List<Question> vote, List<Question> set) {
        if (vote.size() != set.size()) {
            return false;
        }
        for (int index = 0; index < set.size(); index++) {
            Question mine = vote.get(index);
            Question theirs = set.get(index);
            if (!normalizePrompt(mine.prompt()).equals(normalizePrompt(theirs.prompt()))) {
                return false;
            }
            if (mine.limit() != null && !Objects.equals(mine.limit(), theirs.limit())) {
                return false;
            }
        }
        return true;
    }

    private static long knownLimits(List<Question> questions) {
        return questions.stream().filter(question -> question.limit() != null).count();
    }

    private static List<Question> display(List<Question> latest, List<Question> set) {
        var questions = new ArrayList<Question>();
        for (int index = 0; index < set.size(); index++) {
            questions.add(new Question(latest.get(index).prompt().strip(), set.get(index).limit()));
        }
        return List.copyOf(questions);
    }

    private record Tally(String id, List<Question> questions, Vote latest, long accounts) {
    }
}
