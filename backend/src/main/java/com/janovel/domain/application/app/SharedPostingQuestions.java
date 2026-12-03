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
    private static final List<String> SARAMIN_VIEW_PATHS = List.of("/zf_user/jobs/relay/view", "/zf_user/jobs/view");
    private static final Set<String> AD_CLICK_PARAMS = Set.of("gclid", "fbclid", "msclkid");

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public SharedPostingQuestions(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /** 서로 다른 계정 3명이 확인했고 다름 표시가 3건 미만인 세트를 찾는다. */
    public Optional<Confirmed> find(String url, String role) {
        String postingKey = fingerprint(normalizeUrl(url));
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
        String postingUrl = normalizeUrl(url);
        jdbc.sql("""
                INSERT INTO shared_posting_question_votes (posting_key, posting_url, role_key, user_id, questions)
                VALUES (:postingKey, :postingUrl, :roleKey, :userId, CAST(:questions AS jsonb))
                ON CONFLICT (posting_key, role_key, user_id)
                DO UPDATE SET questions = EXCLUDED.questions, posting_url = EXCLUDED.posting_url, updated_at = now()
                """)
                .param("postingKey", fingerprint(postingUrl))
                .param("postingUrl", postingUrl)
                .param("roleKey", normalizeRole(role))
                .param("userId", userId)
                .param("questions", json.writeValueAsString(questions))
                .update();
    }

    /** 고친 세트로 그 계정의 표를 옮기고, 보여 준 세트에 그 계정의 다름 표시를 한 번 남긴다. */
    @Transactional
    public void report(long userId, String url, String role, String shownSetId, List<Question> corrected) {
        vote(userId, url, role, corrected);
        jdbc.sql("""
                INSERT INTO shared_posting_question_objections (posting_key, role_key, set_id, user_id)
                VALUES (:postingKey, :roleKey, :setId, :userId)
                ON CONFLICT DO NOTHING
                """)
                .param("postingKey", fingerprint(normalizeUrl(url)))
                .param("roleKey", normalizeRole(role))
                .param("setId", shownSetId)
                .param("userId", userId)
                .update();
    }

    private String normalizeUrl(String value) {
        URI url;
        try {
            url = URI.create(value.strip());
            PostingPageClient.validate(url);
        } catch (IllegalArgumentException exception) {
            throw new CustomException(INVALID_POSTING_URL, exception);
        }

        String host = url.getHost().toLowerCase(Locale.ROOT).replaceFirst("\\.$", "");
        String rawPath = url.getRawPath().isEmpty() ? "/" : url.getRawPath();
        boolean saramin = host.equals("www.saramin.co.kr") && SARAMIN_VIEW_PATHS.contains(rawPath);
        String path = saramin ? SARAMIN_VIEW_PATHS.get(0) : rawPath;
        String query = url.getRawQuery() == null ? "" : Arrays.stream(url.getRawQuery().split("&"))
                .filter(parameter -> !parameter.isEmpty() && !isTrackingParameter(host, path, saramin, parameter))
                .collect(Collectors.joining("&"));
        String fragment = url.getRawFragment();
        if (saramin && fragment != null && fragment.matches("seq=\\d+")) {
            fragment = null;
        }
        if (path.equals("/") && query.isEmpty() && (fragment == null || fragment.isEmpty())) {
            throw new CustomException(INVALID_POSTING_URL);
        }
        return url.getScheme().toLowerCase(Locale.ROOT) + "://" + host + path
                + (query.isEmpty() ? "" : "?" + query)
                + (fragment == null || fragment.isEmpty() ? "" : "#" + fragment);
    }

    private boolean isTrackingParameter(String host, String path, boolean saramin, String parameter) {
        String key = parameter.split("=", 2)[0].toLowerCase(Locale.ROOT);
        if (key.startsWith("utm_") || AD_CLICK_PARAMS.contains(key)) {
            return true;
        }
        if (saramin) {
            return !key.equals("rec_idx");
        }
        if (host.equals("www.jobkorea.co.kr") && path.matches("/Recruit/GI_Read/\\d+")) {
            return Set.of("oem_code", "logpath", "stext", "listno", "sc").contains(key);
        }
        return false;
    }

    private String normalizeRole(String role) {
        return Normalizer.normalize(role, Normalizer.Form.NFC).strip()
                .replaceAll("(?U)\\s+", " ").toLowerCase(Locale.ROOT);
    }

    private String fingerprint(String url) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(url.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }




}
