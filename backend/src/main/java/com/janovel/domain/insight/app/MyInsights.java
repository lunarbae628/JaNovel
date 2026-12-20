package com.janovel.domain.insight.app;

import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.insight.dto.InsightView;
import com.janovel.domain.insight.exception.InsightErrorCode;
import com.janovel.global.exception.CustomException;
import java.time.OffsetDateTime;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/** 사용자 AI가 MCP로 저장한 마크다운 인사이트. 지원 건마다 하나이고 다시 저장하면 덮어쓴다. */
@Service
public class MyInsights {

    static final int MAX_LENGTH = 30_000;

    private final JdbcClient jdbc;

    public MyInsights(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 지원 건 주인의 인사이트를 찾는다. 남의 지원 건이면 없는 것으로 본다. */
    public Optional<InsightView.Mine> find(long userId, long applicationId) {
        return jdbc.sql("""
                SELECT markdown, updated_at, (extract(epoch FROM updated_at) * 1000000)::bigint AS version
                FROM user_posting_insights
                WHERE application_id = :applicationId AND user_id = :userId
                """)
                .param("applicationId", applicationId)
                .param("userId", userId)
                .query((row, index) -> new InsightView.Mine(row.getString("markdown"),
                        row.getObject("updated_at", OffsetDateTime.class), row.getLong("version")))
                .optional();
    }

    /**
     * 웹과 MCP가 같은 규칙으로 저장한다. 공백을 뺀 길이가 1자 이상이고 원문이 30,000자 이하이며 NUL 문자가 없어야 한다.
     * 거절하면 기존 인사이트를 그대로 둔다. 남의 지원 건이면 `APPLICATION_NOT_FOUND`다.
     */
    public OffsetDateTime save(long userId, long applicationId, String markdown) {
        validate(markdown);
        return jdbc.sql("""
                INSERT INTO user_posting_insights (application_id, user_id, markdown, updated_at)
                SELECT id, user_id, :markdown, clock_timestamp() FROM applications WHERE id = :applicationId AND user_id = :userId
                ON CONFLICT (application_id) DO UPDATE SET markdown = EXCLUDED.markdown,
                    updated_at = greatest(clock_timestamp(), user_posting_insights.updated_at + interval '1 microsecond')
                RETURNING updated_at
                """)
                .param("applicationId", applicationId)
                .param("userId", userId)
                .param("markdown", markdown)
                .query((row, index) -> row.getObject("updated_at", OffsetDateTime.class))
                .optional()
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND));
    }

    /** 저장 시각을 마이크로초 단위의 버전으로 비교한다. 이미 없어도 성공한다. 남의 지원 건이면 `APPLICATION_NOT_FOUND`다. */
    public void delete(long userId, long applicationId, long version) {
        boolean owned = jdbc.sql("SELECT EXISTS (SELECT 1 FROM applications WHERE id = :id AND user_id = :userId)")
                .param("id", applicationId)
                .param("userId", userId)
                .query(Boolean.class).single();
        if (!owned) {
            throw new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND);
        }
        int deleted = jdbc.sql("""
                DELETE FROM user_posting_insights
                WHERE application_id = :id AND user_id = :userId
                  AND (extract(epoch FROM updated_at) * 1000000)::bigint = :version
                """)
                .param("id", applicationId)
                .param("userId", userId)
                .param("version", version)
                .update();
        if (deleted == 0 && find(userId, applicationId).isPresent()) {
            throw new CustomException(InsightErrorCode.INSIGHT_CONFLICT);
        }
    }

    static void validate(String markdown) {
        if (markdown == null || markdown.isBlank()) {
            throw new CustomException(InsightErrorCode.INSIGHT_MARKDOWN_BLANK);
        }
        if (markdown.indexOf('\u0000') >= 0) {
            throw new CustomException(InsightErrorCode.INSIGHT_MARKDOWN_INVALID);
        }
        if (markdown.codePointCount(0, markdown.length()) > MAX_LENGTH) {
            throw new CustomException(InsightErrorCode.INSIGHT_MARKDOWN_TOO_LONG);
        }
    }
}
