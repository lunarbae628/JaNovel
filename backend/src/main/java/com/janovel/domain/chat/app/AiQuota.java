package com.janovel.domain.chat.app;

import com.janovel.domain.chat.dto.AiLimits;
import com.janovel.domain.chat.dto.ChatSend;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Component
public class AiQuota {
    private static final ZoneId KOREA = ZoneId.of("Asia/Seoul");
    private final JdbcClient jdbc;

    public AiQuota(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public long reserve(long userId, ChatSend request) {
        // 두 서버가 같은 사용자의 마지막 자리를 동시에 내주지 않도록 집계와 확보만 직렬화한다.
        jdbc.sql("SELECT id FROM users WHERE id = ? FOR NO KEY UPDATE").param(userId)
                .query(Long.class).optional().orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
        var now = jdbc.sql("SELECT clock_timestamp()").query(OffsetDateTime.class).single();
        var day = now.atZoneSameInstant(KOREA).toLocalDate();
        jdbc.sql("DELETE FROM ai_quota_requests WHERE user_id = ? AND expires_at <= ?").params(userId, now).update();

        var limits = limits(userId, now);
        var used = usage(userId, day, now);
        if (reached(used.monthly(), limits.monthly())) {
            throw new CustomException(ChatErrorCode.AI_MONTHLY_LIMIT_EXCEEDED);
        }
        if ("draft".equals(request.kind()) && (reached(used.monthlyDrafts(), limits.monthlyDrafts())
                || reached(used.dailyDrafts(), limits.dailyDrafts()))) {
            throw new CustomException(ChatErrorCode.AI_DRAFT_LIMIT_EXCEEDED);
        }
        if (reached(used.daily(), limits.daily())
                || ("chat".equals(request.kind()) && reached(used.dailyChats(), limits.dailyChats()))
                || ("experience".equals(request.kind()) && reached(used.dailyExperiences(), limits.dailyExperiences()))) {
            throw new CustomException(ChatErrorCode.AI_DAILY_LIMIT_EXCEEDED);
        }
        return jdbc.sql("""
                INSERT INTO ai_quota_requests(user_id,client_id,feature,usage_day,expires_at)
                VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id
                """).params(userId, request.clientId(), request.kind(), day, now.plusSeconds(90))
                .query(Long.class).optional().orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
    }

    private static boolean reached(int used, Integer limit) {
        return limit != null && used >= limit;
    }

    public static final String ACTIVE_PLAN = """
            SELECT * FROM user_ai_plans WHERE user_id = :user
              AND starts_at <= :now AND (ends_at IS NULL OR :now < ends_at)
            ORDER BY starts_at DESC LIMIT 1
            """;

    public AiLimits limits(long userId, OffsetDateTime now) {
        // 개인 설정은 해당 요금제에만 적용한다. 이후 전체 이벤트 중 가장 넉넉한 값을 쓴다.
        return jdbc.sql("""
                WITH assignment AS (%s)
                SELECT nullif(coalesce(a.monthly_limit, p.monthly_limit), -1) AS monthly,
                       nullif(coalesce(a.monthly_draft_limit, p.monthly_draft_limit), -1) AS monthly_drafts,
                       nullif(coalesce(a.daily_limit, p.daily_limit), -1) AS daily,
                       nullif(coalesce(a.daily_draft_limit, p.daily_draft_limit), -1) AS daily_drafts,
                       nullif(coalesce(a.daily_chat_limit, p.daily_chat_limit), -1) AS daily_chats,
                       nullif(coalesce(a.daily_experience_limit, p.daily_experience_limit), -1) AS daily_experiences
                FROM ai_plans p LEFT JOIN assignment a ON true WHERE p.name = coalesce(a.plan, 'free')
                UNION ALL
                SELECT monthly_limit, monthly_draft_limit, daily_limit,
                       daily_draft_limit, daily_chat_limit, daily_experience_limit
                FROM ai_events WHERE starts_at <= :now AND :now < ends_at
                """.formatted(ACTIVE_PLAN)).param("user", userId).param("now", now)
                .query(AiLimits.class).list().stream().reduce(AiLimits::mergeEvent).orElseThrow();
    }

    public AiLimits usage(long userId, LocalDate day, OffsetDateTime now) {
        return jdbc.sql("""
                SELECT count(*) AS monthly, count(*) FILTER (WHERE feature = 'draft') AS monthly_drafts,
                       count(*) FILTER (WHERE usage_day = :day) AS daily,
                       count(*) FILTER (WHERE usage_day = :day AND feature = 'draft') AS daily_drafts,
                       count(*) FILTER (WHERE usage_day = :day AND feature = 'chat') AS daily_chats,
                       count(*) FILTER (WHERE usage_day = :day AND feature = 'experience') AS daily_experiences
                FROM ai_quota_requests WHERE user_id = :user AND usage_day BETWEEN :first AND :day
                  AND (expires_at IS NULL OR expires_at > :now)
                """).param("user", userId).param("first", day.withDayOfMonth(1)).param("day", day)
                .param("now", now).query(AiLimits.class).single();
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void confirm(long id) {
        int updated = jdbc.sql("""
                UPDATE ai_quota_requests SET expires_at = NULL WHERE id = ? AND expires_at > clock_timestamp()
                """).param(id).update();
        if (updated == 0) throw new CustomException(ChatErrorCode.WRITING_CHAT_TIMEOUT);
    }

    public void release(long id) {
        jdbc.sql("DELETE FROM ai_quota_requests WHERE id = ? AND expires_at IS NOT NULL").param(id).update();
    }
}
