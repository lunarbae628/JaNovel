package com.janovel.domain.admin.app;

import com.janovel.domain.admin.dto.AdminDashboard;
import com.janovel.domain.admin.dto.AiUsageReport;
import com.janovel.domain.improvement.dto.ImprovementPage;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import org.springframework.jdbc.core.DataClassRowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class AdminReports {
    private static final ZoneId KOREA = ZoneId.of("Asia/Seoul");
    private final JdbcClient jdbc;

    public AdminReports(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public AdminDashboard dashboard(int days) {
        var today = LocalDate.now(KOREA);
        var start = today.minusDays(days - 1);
        var from = midnight(start);
        var until = midnight(today.plusDays(1));
        var members = jdbc.sql("SELECT count(*) FROM users").query(Long.class).single();
        var month = jdbc.sql("""
                SELECT count(*) AS calls, count(*) - count(cost_microusd) AS unpriced, sum(cost_microusd) AS cost_microusd
                FROM ai_usage WHERE called_at >= ? AND called_at < ?
                """).params(midnight(today.withDayOfMonth(1)), until).query(AdminDashboard.Month.class).single();
        var daily = jdbc.sql("""
                WITH dates AS (SELECT :start + i AS day FROM generate_series(0, :days - 1) AS i),
                registrations AS (
                    SELECT (created_at AT TIME ZONE 'Asia/Seoul')::date AS day, count(*) AS signups
                    FROM users WHERE created_at >= :from AND created_at < :until GROUP BY 1
                ), usage_by_day AS (
                    SELECT (called_at AT TIME ZONE 'Asia/Seoul')::date AS day, count(DISTINCT user_id) AS users,
                           count(*) AS calls, count(*) FILTER (WHERE status = 'failed') AS failed,
                           count(*) FILTER (WHERE status = 'timeout') AS timeouts,
                           count(*) - count(cost_microusd) AS unpriced, sum(cost_microusd) AS cost_microusd
                    FROM ai_usage WHERE called_at >= :from AND called_at < :until GROUP BY 1
                )
                SELECT day AS date, coalesce(signups, 0) AS signups, coalesce(users, 0) AS users,
                       coalesce(calls, 0) AS calls, coalesce(failed, 0) AS failed, coalesce(timeouts, 0) AS timeouts,
                       coalesce(unpriced, 0) AS unpriced, cost_microusd
                FROM dates LEFT JOIN registrations USING(day) LEFT JOIN usage_by_day USING(day) ORDER BY day
                """).param("start", start).param("days", days).param("from", from).param("until", until)
                .query(AdminDashboard.Day.class).list();
        var features = jdbc.sql("""
                SELECT feature AS name, count(*) AS calls FROM ai_usage WHERE called_at >= ? AND called_at < ?
                GROUP BY feature ORDER BY calls DESC, feature
                """).params(from, until).query(AdminDashboard.Feature.class).list();
        var unread = jdbc.sql("SELECT count(*) FROM improvement_requests WHERE read_at IS NULL").query(Long.class).single();
        var recent = jdbc.sql("""
                SELECT id, content, created_at, read_at FROM improvement_requests ORDER BY id DESC LIMIT 5
                """).query(ImprovementPage.Item.class).list();
        return new AdminDashboard(members, month, daily, features, unread, recent);
    }

    public AiUsageReport usage(int days) {
        var today = LocalDate.now(KOREA);
        var start = today.minusDays(days - 1);
        var from = midnight(start);
        var until = midnight(today.plusDays(1));
        var mapper = DataClassRowMapper.newInstance(AiUsageReport.Stats.class);
        var groups = new HashMap<String, List<AiUsageReport.Stats>>();
        jdbc.sql("""
                SELECT CASE WHEN feature IS NOT NULL THEN 'feature' WHEN model IS NOT NULL THEN 'model' ELSE 'total' END AS kind,
                       coalesce(feature, model) AS name, count(*) AS calls,
                       count(*) FILTER (WHERE status = 'failed') AS failed,
                       count(*) FILTER (WHERE status = 'timeout') AS timeouts,
                       count(*) FILTER (WHERE status = 'incomplete') AS incomplete,
                       count(*) - count(cost_microusd) AS unpriced, sum(cost_microusd) AS cost_microusd,
                       round(avg(duration_ms)) AS average_ms,
                       round(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)) AS p95_ms,
                       sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
                       sum(cached_tokens) AS cached_tokens, sum(cache_write_tokens) AS cache_write_tokens
                FROM ai_usage WHERE called_at >= ? AND called_at < ?
                GROUP BY GROUPING SETS ((), (feature), (model)) ORDER BY calls DESC, name
                """).params(from, until)
                .query(rs -> {
                    groups.computeIfAbsent(rs.getString("kind"), key -> new ArrayList<>()).add(mapper.mapRow(rs, rs.getRow()));
                });
        var ranking = jdbc.sql("""
                WITH totals AS (
                    SELECT user_id, count(*) AS calls, count(*) - count(cost_microusd) AS unpriced,
                           sum(cost_microusd) AS cost_microusd
                    FROM ai_usage WHERE called_at >= ? AND called_at < ? AND user_id IS NOT NULL GROUP BY user_id
                ), ranked AS (
                    SELECT *, row_number() OVER (ORDER BY calls DESC, user_id) AS call_rank,
                           CASE WHEN cost_microusd IS NOT NULL THEN
                               row_number() OVER (ORDER BY cost_microusd DESC NULLS LAST, user_id) END AS cost_rank
                    FROM totals
                )
                SELECT * FROM ranked WHERE call_rank <= 10 OR cost_rank <= 10 ORDER BY call_rank
                """).params(from, until).query(AiUsageReport.Member.class).list();
        return new AiUsageReport(start, today, groups.get("total").getFirst(),
                groups.getOrDefault("feature", List.of()), groups.getOrDefault("model", List.of()), ranking);
    }

    private static OffsetDateTime midnight(LocalDate day) {
        return day.atStartOfDay(KOREA).toOffsetDateTime();
    }
}
