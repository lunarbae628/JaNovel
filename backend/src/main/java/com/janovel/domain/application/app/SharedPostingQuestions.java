package com.janovel.domain.application.app;

import static com.janovel.domain.application.exception.PostingErrorCode.INVALID_POSTING_URL;

import com.janovel.domain.application.app.QuestionConsensus.Confirmed;
import com.janovel.domain.application.app.QuestionConsensus.Vote;
import com.janovel.domain.application.client.PostingPageClient;
import com.janovel.domain.application.dto.ImportedPosting.Question;
import com.janovel.global.exception.CustomException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Service
public class SharedPostingQuestions {

    private static final TypeReference<List<Question>> QUESTIONS = new TypeReference<>() {};

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public SharedPostingQuestions(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /** 서로 다른 계정 3명이 확인했고 다름 표시가 3건 미만인 세트를 찾는다. */
    public Optional<Confirmed> find(String url, String role) {
        String postingKey = PostingKeys.key(url);
        String roleKey = normalizeRole(role);
        var votes = jdbc.sql("""
                SELECT user_id, questions, updated_at FROM shared_posting_question_votes
                WHERE posting_key = :postingKey AND role_key = :roleKey
                """)
                .param("postingKey", postingKey)
                .param("roleKey", roleKey)
                .query((row, index) -> new Vote(row.getLong("user_id"),
                        json.readValue(row.getString("questions"), QUESTIONS),
                        row.getObject("updated_at", OffsetDateTime.class).toInstant()))
                .list();
        var objections = new HashMap<String, Integer>();
        jdbc.sql("""
                SELECT set_id, count(*) AS accounts FROM shared_posting_question_objections
                WHERE posting_key = :postingKey AND role_key = :roleKey
                GROUP BY set_id
                """)
                .param("postingKey", postingKey)
                .param("roleKey", roleKey)
                .query((row, index) -> objections.put(row.getString("set_id"), row.getInt("accounts")))
                .list();
        return QuestionConsensus.choose(votes, objections);
    }

    /** 그 계정의 표를 넣거나 새 세트로 옮긴다. 계정마다 공고·직무당 한 표다. */
    public void vote(long userId, String url, String role, List<Question> questions) {
        String postingUrl = PostingKeys.normalizeUrl(url);
        jdbc.sql("""
                INSERT INTO shared_posting_question_votes (posting_key, posting_url, role_key, user_id, questions)
                VALUES (:postingKey, :postingUrl, :roleKey, :userId, CAST(:questions AS jsonb))
                ON CONFLICT (posting_key, role_key, user_id)
                DO UPDATE SET questions = EXCLUDED.questions, posting_url = EXCLUDED.posting_url, updated_at = now()
                """)
                .param("postingKey", PostingKeys.fingerprint(postingUrl))
                .param("postingUrl", postingUrl)
                .param("roleKey", normalizeRole(role))
                .param("userId", userId)
                .param("questions", json.writeValueAsString(questions))
                .update();
    }

    /** 고친 세트로 그 계정의 표를 옮기고, 보여 준 세트와 다른 세트면 그 계정의 다름 표시를 한 번 남긴다. */
    @Transactional
    public void report(long userId, String url, String role, String shownSetId, List<Question> corrected) {
        vote(userId, url, role, corrected);
        if (QuestionConsensus.setId(corrected).equals(shownSetId)) {
            // 공백·마침표처럼 비교에서 무시하는 차이만 고쳤으면 같은 세트라 다름이 아니다.
            return;
        }
        jdbc.sql("""
                INSERT INTO shared_posting_question_objections (posting_key, role_key, set_id, user_id)
                VALUES (:postingKey, :roleKey, :setId, :userId)
                ON CONFLICT DO NOTHING
                """)
                .param("postingKey", PostingKeys.key(url))
                .param("roleKey", normalizeRole(role))
                .param("setId", shownSetId)
                .param("userId", userId)
                .update();
    }

    private String normalizeRole(String role) {
        return Normalizer.normalize(role, Normalizer.Form.NFC).strip()
                .replaceAll("(?U)\\s+", " ").toLowerCase(Locale.ROOT);
    }



}
