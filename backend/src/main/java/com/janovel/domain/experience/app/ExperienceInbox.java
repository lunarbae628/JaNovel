package com.janovel.domain.experience.app;

import com.janovel.domain.experience.dto.ExperienceFields;
import com.janovel.domain.experience.exception.ExperienceErrorCode;
import com.janovel.global.exception.CustomException;
import java.util.HashSet;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ExperienceInbox {
    private final JdbcClient jdbc;

    public ExperienceInbox(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private record Key(String category, String title, String period) {}

    @Transactional
    public int receive(long user, List<ExperienceFields> items) {
        jdbc.sql("SELECT id FROM users WHERE id = ? FOR UPDATE").param(user).query(Long.class).single();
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
