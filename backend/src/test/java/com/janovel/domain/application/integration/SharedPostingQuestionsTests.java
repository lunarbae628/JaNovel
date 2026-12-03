package com.janovel.domain.application.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.app.QuestionConsensus;
import com.janovel.domain.application.app.SharedPostingQuestions;
import com.janovel.domain.application.dto.ImportedPosting.Question;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@Transactional
class SharedPostingQuestionsTests {

    private static final String POSTING = "https://careers.example.com/postings/17?round=1#/jobs/42";
    private static final List<Question> ORIGINAL = List.of(new Question("지원 동기를 알려 주세요.", null),
            new Question("협업 경험을 알려 주세요.", 800));
    private static final List<Question> CORRECTION = List.of(new Question("지원 동기와 목표를 알려 주세요.", 500));

    @Autowired
    private SharedPostingQuestions shared;

    @Autowired
    private TestUsers users;

    @Autowired
    private JdbcTemplate jdbc;

    private void votes(String url, String role, List<Question> questions, int accounts) {
        for (int index = 0; index < accounts; index++) {
            shared.vote(users.create(), url, role, questions);
        }
    }

    @Test
    @DisplayName("서로 다른 3명이 넣은 세트를 같은 공고·직무로 찾고 순서와 미확인 제한을 보존한다")
    void findsConfirmedSet() {
        votes(POSTING, "백엔드 개발", ORIGINAL, 2);
        assertTrue(shared.find(POSTING, "백엔드 개발").isEmpty());
        votes(POSTING, "백엔드 개발", ORIGINAL, 1);
        var found = shared.find("https://CAREERS.example.com:443/postings/17?round=1&utm_source=search#/jobs/42",
                " 백엔드  개발 ").orElseThrow();
        assertEquals(ORIGINAL, found.questions());
        assertEquals(QuestionConsensus.setId(ORIGINAL), found.setId());
    }

    @Test
    @DisplayName("같은 계정이 여러 번 저장해도 한 표로 센다")
    void countsOneVotePerAccount() {
        long user = users.create();
        for (int index = 0; index < 3; index++) {
            shared.vote(user, POSTING, "백엔드", ORIGINAL);
        }
        votes(POSTING, "백엔드", ORIGINAL, 1);
        assertTrue(shared.find(POSTING, "백엔드").isEmpty());
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM shared_posting_question_votes", Integer.class));
    }

    @Test
    @DisplayName("다시 저장하면 그 계정의 표가 새 세트로 옮겨 간다")
    void movesVote() {
        long user = users.create();
        shared.vote(user, POSTING, "백엔드", ORIGINAL);
        votes(POSTING, "백엔드", ORIGINAL, 2);
        shared.vote(user, POSTING, "백엔드", CORRECTION);
        assertTrue(shared.find(POSTING, "백엔드").isEmpty());
    }

    @Test
    @DisplayName("사람인 공고는 사용자별 추적 값이 달라도 공고 번호가 같으면 같은 문항을 가져온다")
    void matchesSaraminPostingByRecruitmentId() {
        votes("https://www.saramin.co.kr/zf_user/jobs/relay/view?isMypage=no&rec_idx=1000001"
                + "&recommend_ids=AAA&relayNonce=111&gz=1#seq=0", "백엔드", ORIGINAL, 3);
        assertEquals(ORIGINAL, shared.find("https://www.saramin.co.kr/zf_user/jobs/view?rec_idx=1000001"
                + "&relayNonce=222&view_type=list", "백엔드").orElseThrow().questions());
        assertTrue(shared.find("https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=1000002", "백엔드").isEmpty());
    }

    @Test
    @DisplayName("모집 직무와 회차 쿼리 및 해시 경로가 다르면 문항을 가져오지 않는다")
    void separatesPostingScopes() {
        votes(POSTING, "백엔드", ORIGINAL, 3);
        assertTrue(shared.find(POSTING, "프론트엔드").isEmpty());
        assertTrue(shared.find(POSTING.replace("round=1", "round=2"), "백엔드").isEmpty());
        assertTrue(shared.find(POSTING.replace("/42", "/43"), "백엔드").isEmpty());
    }

    @Test
    @DisplayName("제보하면 고친 세트로 표를 옮기고 보여 준 세트에 다름을 남기며 같은 계정의 다름은 한 번만 센다")
    void reportMovesVoteAndObjectsOnce() {
        votes(POSTING, "백엔드", ORIGINAL, 4);
        String shown = shared.find(POSTING, "백엔드").orElseThrow().setId();
        long reporter = users.create();
        for (int index = 0; index < 3; index++) {
            shared.report(reporter, POSTING, "백엔드", shown, CORRECTION);
        }
        assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM shared_posting_question_objections", Integer.class));
        assertEquals(shown, shared.find(POSTING, "백엔드").orElseThrow().setId());
        shared.report(users.create(), POSTING, "백엔드", shown, CORRECTION);
        shared.report(users.create(), POSTING, "백엔드", shown, CORRECTION);
        assertEquals(CORRECTION, shared.find(POSTING, "백엔드").orElseThrow().questions());
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @DisplayName("같은 계정의 표가 동시에 들어와도 한 행만 남긴다")
    void keepsOneRowWhenSameAccountRaces() throws Exception {
        String url = POSTING.replace("/17", "/" + UUID.randomUUID());
        long user = users.create();
        var ready = new CountDownLatch(2);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> {
                ready.countDown();
                assertTrue(ready.await(5, TimeUnit.SECONDS));
                shared.vote(user, url, "백엔드", ORIGINAL);
                return null;
            });
            var second = executor.submit(() -> {
                ready.countDown();
                assertTrue(ready.await(5, TimeUnit.SECONDS));
                shared.vote(user, url, "백엔드", CORRECTION);
                return null;
            });
            first.get(5, TimeUnit.SECONDS);
            second.get(5, TimeUnit.SECONDS);
            assertEquals(1, jdbc.queryForObject(
                    "SELECT count(*) FROM shared_posting_question_votes WHERE posting_url = ?", Integer.class, url));
        } finally {
            jdbc.update("DELETE FROM shared_posting_question_votes WHERE posting_url = ?", url);
            jdbc.update("DELETE FROM users WHERE id = ?", user);
        }
    }

    @Test
    @DisplayName("끝 마침표만 지운 제보는 같은 세트라 다름을 남기지 않는다")
    void reportWithOnlyTrailingPeriodRemovedIsNotObjection() {
        votes(POSTING, "백엔드", ORIGINAL, 3);
        String shown = shared.find(POSTING, "백엔드").orElseThrow().setId();
        var sameSet = List.of(new Question("지원 동기를 알려 주세요", null), new Question("협업 경험을 알려 주세요", 800));
        shared.report(users.create(), POSTING, "백엔드", shown, sameSet);
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM shared_posting_question_objections", Integer.class));
    }
}
