package com.janovel.domain.application.app;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.janovel.domain.application.app.QuestionConsensus.Vote;
import com.janovel.domain.application.dto.ImportedPosting.Question;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class QuestionConsensusTests {

    private static final Instant T0 = Instant.parse("2026-12-03T00:00:00Z");

    private static List<Question> set(Object... promptAndLimit) {
        var questions = new ArrayList<Question>();
        for (int i = 0; i < promptAndLimit.length; i += 2) {
            questions.add(new Question((String) promptAndLimit[i], (Integer) promptAndLimit[i + 1]));
        }
        return questions;
    }

    private static Vote vote(long userId, List<Question> questions) {
        return new Vote(userId, questions, T0.plusSeconds(userId));
    }

    @Test
    @DisplayName("서로 다른 계정 3명이 같은 세트를 넣어야 확인된다")
    void needsThreeAccounts() {
        var questions = set("지원 동기를 쓰세요.", 700);
        assertTrue(QuestionConsensus.choose(List.of(vote(1, questions), vote(2, questions)), Map.of()).isEmpty());
        var confirmed = QuestionConsensus.choose(
                List.of(vote(1, questions), vote(2, questions), vote(3, questions)), Map.of());
        assertTrue(confirmed.isPresent());
        assertEquals(questions, confirmed.get().questions());
        assertEquals(64, confirmed.get().setId().length());
    }

    @Test
    @DisplayName("공백·따옴표·끝 마침표·가운뎃점 차이는 같은 세트로 본다")
    void ignoresFormattingDifferences() {
        String base = QuestionConsensus.setId(set("지원 동기·포부를 쓰세요.", 700));
        assertEquals(base, QuestionConsensus.setId(set("  지원  동기 ㆍ 포부를 쓰세요", 700)));
        assertEquals(base, QuestionConsensus.setId(set("지원 동기 포부를 쓰세요。", 700)));
        assertEquals(QuestionConsensus.setId(set("“회사”를 고른 이유", 500)),
                QuestionConsensus.setId(set("\"회사\"를 고른 이유", 500)));
        assertNotEquals(QuestionConsensus.setId(set("지원동기", 700)), QuestionConsensus.setId(set("지원 동기", 700)));
    }

    @Test
    @DisplayName("문항 순서나 제한이 다르면 다른 세트다")
    void orderAndLimitMatter() {
        var first = set("지원 동기", 700, "협업 경험", 500);
        assertNotEquals(QuestionConsensus.setId(first), QuestionConsensus.setId(set("협업 경험", 500, "지원 동기", 700)));
        assertNotEquals(QuestionConsensus.setId(first), QuestionConsensus.setId(set("지원 동기", 1000, "협업 경험", 500)));
        var mixed = List.of(vote(1, first), vote(2, first), vote(3, set("지원 동기", 1000, "협업 경험", 500)));
        assertTrue(QuestionConsensus.choose(mixed, Map.of()).isEmpty());
    }

    @Test
    @DisplayName("제한을 비운 표는 제한이 있는 세트로 센다")
    void blankLimitSupportsKnownLimit() {
        var known = set("지원 동기", 700);
        var blank = set("지원 동기", null);
        var confirmed = QuestionConsensus.choose(List.of(vote(1, known), vote(2, known), vote(3, blank)), Map.of());
        assertTrue(confirmed.isPresent());
        assertEquals(700, confirmed.get().questions().getFirst().limit());
        // 제한이 있는 표는 제한을 비운 세트를 지지하지 않으므로, 빈 제한 세트가 아니라 700자 세트가 확인된다.
        var mostlyBlank = QuestionConsensus.choose(List.of(vote(1, blank), vote(2, blank), vote(3, known)), Map.of());
        assertEquals(QuestionConsensus.setId(known), mostlyBlank.orElseThrow().setId());
        var other = set("지원 동기", 500);
        assertTrue(QuestionConsensus.choose(List.of(vote(1, known), vote(2, other), vote(3, blank)), Map.of()).isEmpty());
    }

    @Test
    @DisplayName("다름 표시가 3건인 세트는 고르지 않는다")
    void objectionsHideSet() {
        var questions = set("지원 동기", 700);
        var votes = List.of(vote(1, questions), vote(2, questions), vote(3, questions));
        String id = QuestionConsensus.setId(questions);
        assertTrue(QuestionConsensus.choose(votes, Map.of(id, 3)).isEmpty());
        assertTrue(QuestionConsensus.choose(votes, Map.of(id, 2)).isPresent());
    }

    @Test
    @DisplayName("표가 옮겨 가면 확인된 세트가 바뀐다")
    void moreVotesWin() {
        var oldSet = set("지원 동기", 700);
        var newSet = set("지원 동기와 포부", 700);
        var votes = List.of(vote(1, oldSet), vote(2, oldSet), vote(3, oldSet),
                vote(4, newSet), vote(5, newSet), vote(6, newSet), vote(7, newSet));
        assertEquals(QuestionConsensus.setId(newSet), QuestionConsensus.choose(votes, Map.of()).orElseThrow().setId());
    }

    @Test
    @DisplayName("표 수가 같으면 제한이 더 많이 확인된 세트, 그다음 최근 표가 있는 세트를 고른다")
    void tieBreakers() {
        var known = set("지원 동기", 700, "협업 경험", 500);
        var unknown = set("입사 후 목표", null, "협업 경험", null);
        var byLimits = List.of(vote(1, known), vote(2, known), vote(3, known),
                vote(4, unknown), vote(5, unknown), vote(6, unknown));
        assertEquals(QuestionConsensus.setId(known), QuestionConsensus.choose(byLimits, Map.of()).orElseThrow().setId());
        var other = set("입사 후 목표", 700, "협업 경험", 500);
        var byRecent = List.of(vote(1, known), vote(2, known), vote(3, known),
                vote(4, other), vote(5, other), vote(6, other));
        assertEquals(QuestionConsensus.setId(other), QuestionConsensus.choose(byRecent, Map.of()).orElseThrow().setId());
    }

    @Test
    @DisplayName("보여 줄 문구는 그 세트를 지지한 가장 최근 표의 원문이다")
    void showsLatestOriginalText() {
        var votes = List.of(vote(1, set("지원 동기.", 700)), vote(2, set("지원  동기", 700)), vote(3, set("지원 동기", 700)));
        assertEquals("지원 동기", QuestionConsensus.choose(votes, Map.of()).orElseThrow().questions().getFirst().prompt());
    }
}
