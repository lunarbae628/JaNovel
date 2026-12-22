package com.janovel.domain.insight.app;

import com.janovel.domain.application.app.PostingCache;
import com.janovel.domain.application.app.PostingKeys;
import com.janovel.domain.application.app.PostingRoles;
import com.janovel.domain.application.dto.ImportedPosting;
import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.global.exception.CustomException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

/** 지원 건이 공유 인사이트와 전용 인사이트 중 어디에 대응하는지, 분석 입력과 입력 해시는 무엇인지 계산한다. */
@Service
public class InsightTargets {

    private final JdbcClient jdbc;
    private final PostingCache postings;
    private final JsonMapper json;

    public InsightTargets(JdbcClient jdbc, PostingCache postings, JsonMapper json) {
        this.jdbc = jdbc;
        this.postings = postings;
        this.json = json;
    }

    private record Application(long id, String company, String role, String sourceUrl, String sourceText,
                               LocalDate deadline) {
    }

    /** 남의 지원 건이면 `APPLICATION_NOT_FOUND`다. */
    public InsightTarget resolve(long userId, long applicationId) {
        Application application = load(userId, applicationId);
        return shared(application).orElseGet(() -> privateTarget(application));
    }

    /** 공유 원문이 뒤늦게 생겨도 전략은 화면에 표시한 조사 결과의 입력을 사용한다. */
    InsightTarget forStrategy(long userId, long applicationId, boolean shared) {
        return shared ? resolve(userId, applicationId) : privateTarget(load(userId, applicationId));
    }

    /** 조회용으로 공유 대상만 계산한다. */
    public Optional<InsightTarget> sharedFor(long userId, long applicationId) {
        return shared(load(userId, applicationId));
    }

    /** 작업기용이다. 원본 공고나 지원 건이 없으면 비어 있다. */
    public Optional<InsightTarget> forRow(long insightId) {
        record Row(String postingKey, String roleKey, Long applicationId) {
        }
        return jdbc.sql("SELECT posting_key, role_key, application_id FROM posting_insights WHERE id = :id")
                .param("id", insightId)
                .query((row, index) -> new Row(row.getString("posting_key"), row.getString("role_key"),
                        (Long) row.getObject("application_id")))
                .optional()
                .flatMap(row -> row.applicationId() == null
                        ? sharedTarget(row.postingKey(), row.roleKey())
                        : jdbc.sql("""
                                SELECT id, company, role, source_url, source_text, deadline_date FROM applications
                                WHERE id = :id
                                """)
                                .param("id", row.applicationId())
                                .query((result, index) -> application(result))
                                .optional()
                                .map(this::privateTarget));
    }

    private Application load(long userId, long applicationId) {
        return jdbc.sql("""
                SELECT id, company, role, source_url, source_text, deadline_date FROM applications
                WHERE id = :id AND user_id = :userId
                """)
                .param("id", applicationId)
                .param("userId", userId)
                .query((row, index) -> application(row))
                .optional()
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND));
    }

    private static Application application(java.sql.ResultSet row) throws java.sql.SQLException {
        return new Application(row.getLong("id"), row.getString("company"), row.getString("role"),
                row.getString("source_url"), row.getString("source_text"),
                row.getObject("deadline_date", LocalDate.class));
    }

    private Optional<InsightTarget> shared(Application application) {
        String roleKey = PostingRoles.roleKey(application.role());
        Optional<String> postingKey = linkKey(application.sourceUrl());
        if (postingKey.isEmpty() && application.deadline() != null) {
            postingKey = imageMatch(PostingRoles.companyKey(application.company()), roleKey, application.deadline());
        }
        return postingKey.flatMap(key -> sharedTarget(key, roleKey));
    }

    private Optional<String> linkKey(String sourceUrl) {
        if (sourceUrl == null || sourceUrl.isBlank()) {
            return Optional.empty();
        }
        try {
            return Optional.of(PostingKeys.key(sourceUrl));
        } catch (CustomException exception) {
            if (exception.getErrorCode() == PostingErrorCode.INVALID_POSTING_URL) {
                return Optional.empty();
            }
            throw exception;
        }
    }

    private Optional<String> imageMatch(String companyKey, String roleKey, LocalDate deadline) {
        return jdbc.sql("""
                SELECT posting_key FROM posting_insights
                WHERE posting_key IS NOT NULL AND payload IS NOT NULL
                  AND company_key = :companyKey AND role_key = :roleKey AND deadline = :deadline
                ORDER BY generated_at DESC NULLS LAST
                LIMIT 1
                """)
                .param("companyKey", companyKey)
                .param("roleKey", roleKey)
                .param("deadline", deadline)
                .query(String.class)
                .optional()
                .map(String::strip);
    }

    /** 공고 payload에서 그 직무를 찾아 공유 대상을 만든다. 공고나 직무가 없으면 비어 있다. */
    private Optional<InsightTarget> sharedTarget(String postingKey, String roleKey) {
        return postings.find(postingKey).flatMap(cached -> {
            ImportedPosting posting = cached.payload();
            List<ImportedPosting.Position> positions = posting.positions() == null ? List.of() : posting.positions();
            if (positions.isEmpty()) {
                if (!PostingRoles.roleKey(nullToEmpty(posting.role())).equals(roleKey)) {
                    return Optional.empty();
                }
                return Optional.of(sharedTarget(postingKey, roleKey, cached.inputHash(), posting, null));
            }
            return positions.stream()
                    .filter(position -> PostingRoles.roleKey(nullToEmpty(position.role())).equals(roleKey))
                    .findFirst()
                    .map(position -> sharedTarget(postingKey, roleKey, cached.inputHash(), posting, position));
        });
    }

    private static InsightTarget sharedTarget(String postingKey, String roleKey, String postingHash,
                                              ImportedPosting posting, ImportedPosting.Position position) {
        String company = nullToEmpty(posting.company());
        String role = position == null ? nullToEmpty(posting.role()) : nullToEmpty(position.role());
        String deadline = position != null && !nullToEmpty(position.deadline()).isBlank()
                ? position.deadline() : nullToEmpty(posting.deadline());
        List<ImportedPosting.Section> sections = new ArrayList<>(orEmpty(posting.sections()));
        List<String> stages = orEmpty(posting.stages());
        List<ImportedPosting.Question> questions = orEmpty(posting.questions());
        if (position != null) {
            sections.addAll(orEmpty(position.sections()));
            stages = pick(position.stages(), stages);
            questions = pick(position.questions(), questions);
        }
        var input = new InsightInput(company, role, deadline, sections, stages, questions,
                nullToEmpty(posting.sourceText()));
        return new InsightTarget(true, postingKey, roleKey, null, PostingRoles.companyKey(company),
                parseDate(deadline), sha256("posting:" + postingHash + ":" + roleKey), input);
    }

    private InsightTarget privateTarget(Application application) {
        var sections = jdbc.sql("""
                SELECT title, body FROM application_sections WHERE application_id = :id ORDER BY position
                """)
                .param("id", application.id())
                .query((row, index) -> new ImportedPosting.Section(row.getString("title"), row.getString("body")))
                .list();
        var stages = jdbc.sql("SELECT name FROM application_stages WHERE application_id = :id ORDER BY position")
                .param("id", application.id())
                .query(String.class)
                .list();
        String deadline = application.deadline() == null ? "" : application.deadline().toString();
        var input = new InsightInput(application.company(), application.role(), deadline, sections, stages,
                List.of(), nullToEmpty(application.sourceText()));
        String inputHash = sha256("application:" + json.writeValueAsString(input));
        return new InsightTarget(false, null, null, application.id(),
                PostingRoles.companyKey(application.company()), application.deadline(), inputHash, input);
    }

    private static <T> List<T> pick(List<T> own, List<T> common) {
        return own == null || own.isEmpty() ? common : own;
    }

    private static <T> List<T> orEmpty(List<T> values) {
        return values == null ? List.of() : values;
    }

    private static String nullToEmpty(String value) {
        return Objects.requireNonNullElse(value, "");
    }

    private static LocalDate parseDate(String value) {
        try {
            return value.isBlank() ? null : LocalDate.parse(value.strip());
        } catch (DateTimeParseException exception) {
            return null;
        }
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }
}
