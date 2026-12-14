package com.janovel.domain.chat.app;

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
        var used = usage(userId, day, request.kind());
        if (used.monthly() >= limits.monthly()) {
            throw new CustomException(ChatErrorCode.AI_MONTHLY_LIMIT_EXCEEDED);
        }
        if ("draft".equals(request.kind()) && (used.monthlyDrafts() >= limits.monthlyDrafts()
                || used.featureToday() >= limits.dailyDrafts())) {
            throw new CustomException(ChatErrorCode.AI_DRAFT_LIMIT_EXCEEDED);
        }
        if (used.daily() >= limits.daily()
                || ("chat".equals(request.kind()) && used.featureToday() >= limits.dailyChats())
                || ("experience".equals(request.kind()) && used.featureToday() >= limits.dailyExperiences())) {
            throw new CustomException(ChatErrorCode.AI_DAILY_LIMIT_EXCEEDED);
        }
        return jdbc.sql("""
                INSERT INTO ai_quota_requests(user_id,client_id,feature,usage_day,expires_at)
                VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id
                """).params(userId, request.clientId(), request.kind(), day, now.plusSeconds(90))
                .query(Long.class).optional().orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
    }

    // NULL(무제한)이 하나라도 있으면 유한한 값보다 우선한다.
    private Limits limits(long userId, OffsetDateTime now) {
        return jdbc.sql("""
                WITH active AS (
                    SELECT monthly_limit, monthly_draft_limit, daily_limit,
                           daily_draft_limit, daily_chat_limit, daily_experience_limit
                    FROM ai_plans WHERE name = coalesce((
                        SELECT plan FROM user_ai_plans WHERE user_id = :user
                          AND starts_at <= :now AND (ends_at IS NULL OR :now < ends_at)
                        ORDER BY starts_at DESC LIMIT 1), 'free')
                    UNION ALL
                    SELECT monthly_limit, monthly_draft_limit, daily_limit,
                           daily_draft_limit, daily_chat_limit, daily_experience_limit
                    FROM ai_events WHERE starts_at <= :now AND :now < ends_at
                )
                SELECT max(coalesce(monthly_limit, :unlimited)) AS monthly,
                       max(coalesce(monthly_draft_limit, :unlimited)) AS monthly_drafts,
                       max(coalesce(daily_limit, :unlimited)) AS daily,
                       max(coalesce(daily_draft_limit, :unlimited)) AS daily_drafts,
                       max(coalesce(daily_chat_limit, :unlimited)) AS daily_chats,
                       max(coalesce(daily_experience_limit, :unlimited)) AS daily_experiences
                FROM active HAVING count(*) > 0
                """).param("user", userId).param("now", now).param("unlimited", Integer.MAX_VALUE)
                .query(Limits.class).single();
    }

    private Usage usage(long userId, LocalDate day, String kind) {
        return jdbc.sql("""
                SELECT count(*) AS monthly, count(*) FILTER (WHERE feature = 'draft') AS monthly_drafts,
                       count(*) FILTER (WHERE usage_day = :day) AS daily,
                       count(*) FILTER (WHERE usage_day = :day AND feature = :kind) AS feature_today
                FROM ai_quota_requests WHERE user_id = :user AND usage_day BETWEEN :first AND :day
                """).param("user", userId).param("first", day.withDayOfMonth(1)).param("day", day)
                .param("kind", kind).query(Usage.class).single();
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

    private record Limits(int monthly, int monthlyDrafts, int daily, int dailyDrafts, int dailyChats, int dailyExperiences) {}
    private record Usage(long monthly, long monthlyDrafts, long daily, long featureToday) {}
}
