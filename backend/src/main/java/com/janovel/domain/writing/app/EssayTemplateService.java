package com.janovel.domain.writing.app;

import com.janovel.domain.writing.dto.EssayTemplate;
import com.janovel.domain.writing.dto.EssayTemplate.Item;
import java.sql.Types;
import java.util.List;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Profile("local")
@Service
public class EssayTemplateService {

    private final JdbcClient jdbc;

    public EssayTemplateService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public EssayTemplate find(long userId) {
        List<Item> items = jdbc.sql("""
                SELECT item.prompt, item.draft_body, item.char_limit
                FROM user_essay_template_items item
                WHERE item.user_id = :userId
                ORDER BY item.position
                """)
                .param("userId", userId)
                .query((row, index) -> new Item(row.getString("prompt"), row.getString("draft_body"),
                        row.getObject("char_limit", Integer.class)))
                .list();
        return new EssayTemplate(items);
    }

    @Transactional
    public void replace(long userId, List<Item> items) {
        jdbc.sql("SELECT id FROM users WHERE id = :userId FOR UPDATE")
                .param("userId", userId)
                .query(Long.class)
                .single();

        jdbc.sql("DELETE FROM user_essay_template_items WHERE user_id = :userId")
                .param("userId", userId)
                .update();
        for (int index = 0; index < items.size(); index++) {
            Item item = items.get(index);
            jdbc.sql("""
                    INSERT INTO user_essay_template_items (user_id, position, prompt, draft_body, char_limit)
                    VALUES (:userId, :position, :prompt, :draftBody, :charLimit)
                    """)
                    .param("userId", userId)
                    .param("position", index + 1)
                    .param("prompt", item.prompt().strip())
                    .param("draftBody", item.draftBody())
                    .param("charLimit", item.limit(), Types.INTEGER)
                    .update();
        }
    }
}
