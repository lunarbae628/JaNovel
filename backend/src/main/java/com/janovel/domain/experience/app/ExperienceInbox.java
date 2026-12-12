package com.janovel.domain.experience.app;

import com.janovel.domain.experience.dto.ExperienceFields;
import com.janovel.domain.experience.dto.ExperienceImportWrite;
import com.janovel.domain.experience.dto.ExperienceInboxView;
import com.janovel.domain.experience.exception.ExperienceErrorCode;
import com.janovel.global.exception.CustomException;
import java.util.HashSet;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ExperienceInbox {
    private static final String COLUMNS = """
            id, category, title, organization, period, situation, task, action, result, content, created_at
            """;
    private static final String DELETE_SELECTED =
            "DELETE FROM experience_inbox WHERE user_id = :user AND id IN (:ids)";
    private final JdbcClient jdbc;
    private final Experiences experiences;

    public ExperienceInbox(JdbcClient jdbc, Experiences experiences) {
        this.jdbc = jdbc;
        this.experiences = experiences;
    }

    private record Key(String category, String title, String period) {}

    public List<ExperienceInboxView> list(long user) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM experience_inbox WHERE user_id = ? ORDER BY id DESC")
                .param(user).query(ExperienceInboxView.class).list();
    }

    @Transactional
    public ExperienceImportWrite.Result accept(long user, List<Long> ids) {
        lockAccount(user);
        var items = jdbc.sql(DELETE_SELECTED + " RETURNING " + COLUMNS)
                .param("user", user).param("ids", ids).query(ExperienceInboxView.class).list()
                .stream().map(ExperienceInboxView::toImportItem).toList();
        if (items.isEmpty()) return new ExperienceImportWrite.Result(0, 0, List.of());
        var result = experiences.importItems(user, new ExperienceImportWrite(items));
        if (result.skipped() > 0) throw new CustomException(ExperienceErrorCode.EXPERIENCE_CONFLICT);
        return result;
    }

    public void discard(long user, List<Long> ids) {
        jdbc.sql(DELETE_SELECTED).param("user", user).param("ids", ids).update();
    }

    private void lockAccount(long user) {
        jdbc.sql("SELECT id FROM users WHERE id = ? FOR UPDATE").param(user).query(Long.class).single();
    }

    @Transactional
    public int receive(long user, List<ExperienceFields> items) {
        lockAccount(user);
        var existing = jdbc.sql("SELECT category, title, period FROM experience_inbox WHERE user_id = ?")
                .param(user).query(Key.class).list();
        var keys = new HashSet<>(existing);
        var added = items.stream().filter(f -> keys.add(new Key(f.category(), f.title(), f.period()))).toList();
        if (existing.size() + added.size() > 1000) {
            throw new CustomException(ExperienceErrorCode.EXPERIENCE_INBOX_FULL);
        }
        for (var f : added) {
            jdbc.sql("""
                    INSERT INTO experience_inbox (user_id, category, title, organization, period,
                        situation, task, action, result, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """).params(user, f.category(), f.title(), f.organization(), f.period(), f.situation(),
                            f.task(), f.action(), f.result(), f.content()).update();
        }
        return added.size();
    }
}
