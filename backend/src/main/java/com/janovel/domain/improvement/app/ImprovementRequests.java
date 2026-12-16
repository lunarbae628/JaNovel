package com.janovel.domain.improvement.app;

import com.janovel.domain.improvement.dto.ImprovementPage;
import com.janovel.domain.improvement.dto.ImprovementWrite;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ImprovementRequests {
    private static final int PAGE_SIZE = 30;
    private final JdbcClient jdbc;

    public ImprovementRequests(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public void submit(ImprovementWrite write) {
        jdbc.sql("""
                INSERT INTO improvement_requests (request_id, content) VALUES (?, ?)
                ON CONFLICT (request_id) DO NOTHING
                """).params(write.requestId(), write.content().strip()).update();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ImprovementPage list(boolean unread, Long before) {
        var items = jdbc.sql("""
                SELECT id, content, created_at, read_at FROM improvement_requests
                WHERE id < ? AND (NOT ? OR read_at IS NULL)
                ORDER BY id DESC LIMIT ?
                """).params(before == null ? Long.MAX_VALUE : before, unread, PAGE_SIZE + 1)
                .query(ImprovementPage.Item.class).list();
        boolean more = items.size() > PAGE_SIZE;
        var page = more ? items.subList(0, PAGE_SIZE) : items;
        return jdbc.sql("SELECT count(*), count(*) FILTER (WHERE read_at IS NULL) FROM improvement_requests")
                .query((rs, row) -> new ImprovementPage(page, rs.getLong(1), rs.getLong(2),
                        more ? page.getLast().id() : null)).single();
    }

    @Transactional
    public void read(long id) {
        jdbc.sql("UPDATE improvement_requests SET read_at = now() WHERE id = ? AND read_at IS NULL")
                .param(id).update();
    }
}
