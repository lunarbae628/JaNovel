package com.janovel.domain.admin.app;

import com.janovel.domain.admin.dto.MemberPage;
import com.janovel.domain.admin.dto.MemberQuota;
import com.janovel.domain.admin.dto.MemberQuota.Change;
import com.janovel.domain.admin.dto.MemberQuota.Member;
import com.janovel.domain.admin.dto.MemberQuota.Plan;
import com.janovel.domain.chat.app.AiQuota;
import com.janovel.domain.chat.dto.AiLimits;
import com.janovel.global.exception.CustomException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import static com.janovel.domain.admin.exception.MemberErrorCode.*;

@Service
public class AdminMembers {
    private static final int PAGE_SIZE = 20;
    private final JdbcClient jdbc;
    private final AiQuota quota;

    public AdminMembers(JdbcClient jdbc, AiQuota quota) {
        this.jdbc = jdbc;
        this.quota = quota;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public MemberPage list(Long before) {
        var items = jdbc.sql("""
                SELECT id, name, email FROM users
                WHERE :before::bigint IS NULL OR id < :before
                ORDER BY id DESC LIMIT :limit
                """).param("before", before).param("limit", PAGE_SIZE + 1).query(Member.class).list();
        boolean more = items.size() > PAGE_SIZE;
        var page = more ? items.subList(0, PAGE_SIZE) : items;
        long total = jdbc.sql("SELECT count(*) FROM users").query(Long.class).single();
        return new MemberPage(page, total, more ? page.getLast().id() : null);
    }

    public List<Member> search(String query) {
        if (query.matches("[0-9]+")) {
            try {
                return jdbc.sql("SELECT id, name, email FROM users WHERE id = ?")
                        .param(Long.parseLong(query)).query(Member.class).list();
            } catch (NumberFormatException tooLarge) {
                return List.of();
            }
        }
        return jdbc.sql("""
                SELECT id, name, email FROM users
                WHERE strpos(lower(email), lower(:query)) > 0 OR strpos(lower(name), lower(:query)) > 0
                ORDER BY (lower(email) = lower(:query)) DESC, id DESC LIMIT 20
                """).param("query", query).query(Member.class).list();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public MemberQuota get(long id) {
        var member = member(id, false);
        var now = now();
        return view(member, now, current(id, now, false));
    }

    @Transactional
    public MemberQuota change(long adminId, long id, String version, Change change) {
        if (version == null || version.isBlank()) throw new CustomException(INVALID_VERSION);
        // AI 횟수 확보와 같은 회원 행을 잠근 뒤 시각과 버전을 확인한다.
        var member = member(id, true);
        var now = now();
        var before = current(id, now, true);
        if (!version.equals(before.version()) && !version.equals("\"" + before.version() + "\"")) {
            throw new CustomException(MEMBER_QUOTA_CONFLICT);
        }
        var limits = change.overrides();
        int rows = jdbc.sql("""
                INSERT INTO user_ai_plans(user_id, plan, starts_at, ends_at, changed_by,
                    monthly_limit, monthly_draft_limit, daily_limit, daily_draft_limit, daily_chat_limit, daily_experience_limit)
                SELECT ?, name, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM ai_plans WHERE name = ?
                """).params(id, now, before.endsAt(), adminId, limits.monthly(), limits.monthlyDrafts(),
                limits.daily(), limits.dailyDrafts(), limits.dailyChats(), limits.dailyExperiences(), change.plan()).update();
        if (rows == 0) throw new CustomException(INVALID_PLAN);
        return view(member, now, current(id, now, false));
    }

    private Member member(long id, boolean lock) {
        return jdbc.sql("SELECT id, name, email FROM users WHERE id = ?" + (lock ? " FOR NO KEY UPDATE" : ""))
                .param(id).query(Member.class).optional().orElseThrow(() -> new CustomException(MEMBER_NOT_FOUND));
    }

    private OffsetDateTime now() {
        return jdbc.sql("SELECT clock_timestamp()").query(OffsetDateTime.class).single();
    }

    private Assignment current(long id, OffsetDateTime now, boolean lock) {
        // 지정 행 전체를 시간대와 무관한 바이너리로 비교해 시작 시각이 같은 SQL 수정도 감지한다.
        var active = AiQuota.ACTIVE_PLAN + (lock ? " FOR NO KEY UPDATE" : "");
        return jdbc.sql("""
                SELECT a.*, encode(sha256(record_send(a)), 'hex') AS version
                FROM (%s) a
                """.formatted(active)).param("user", id).param("now", now)
                .query((rs, index) -> new Assignment(rs.getString("plan"), rs.getObject("ends_at", OffsetDateTime.class),
                        rs.getString("version"), limits(rs)))
                .optional().orElseGet(() -> new Assignment("free", null, "none", new AiLimits(null,null,null,null,null,null)));
    }

    private MemberQuota view(Member member, OffsetDateTime now, Assignment current) {
        var day = now.atZoneSameInstant(ZoneId.of("Asia/Seoul")).toLocalDate();
        var plans = jdbc.sql("SELECT * FROM ai_plans ORDER BY monthly_price_krw, name")
                .query((rs, index) -> new Plan(rs.getString("name"), limits(rs))).list();
        return new MemberQuota(member, day, current.plan(), current.endsAt(), current.version(), current.overrides(),
                quota.limits(member.id(), now), quota.usage(member.id(), day, now), plans);
    }

    private AiLimits limits(ResultSet rs) throws SQLException {
        return new AiLimits(rs.getObject("monthly_limit", Integer.class), rs.getObject("monthly_draft_limit", Integer.class),
                rs.getObject("daily_limit", Integer.class), rs.getObject("daily_draft_limit", Integer.class),
                rs.getObject("daily_chat_limit", Integer.class), rs.getObject("daily_experience_limit", Integer.class));
    }

    private record Assignment(String plan, OffsetDateTime endsAt, String version, AiLimits overrides) {}
}
