package com.janovel.domain.experience.api;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class ExperienceInboxControllerTests {
    private static final String INBOX = "/api/experience-inbox";
    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;

    private long row(long user) {
        return jdbc.sql("""
                INSERT INTO experience_inbox (user_id, category, title, action) VALUES (?, 'project', 'test', 'a')
                RETURNING id
                """).param(user).query(Long.class).single();
    }

    private MockHttpServletRequestBuilder select(MockHttpServletRequestBuilder request, long user, long... ids) {
        return request.header("Authorization", users.bearerFor(user)).contentType("application/json")
                .content("{\"ids\":" + java.util.Arrays.toString(ids) + "}");
    }

    @Test
    @DisplayName("내 경험에 같은 식별자가 있으면 선택한 묶음 전체를 받은 경험에 남긴다")
    void retainsRowsOnClientIdConflict() throws Exception {
        long user = users.create(), first = row(user), second = row(user);
        jdbc.sql("INSERT INTO experiences (user_id, client_id, category, title) VALUES (?, ?, 'skill', 'existing')")
                .params(user, "inbox-" + first).update();
        mvc.perform(select(post(INBOX + "/accept"), user, first, second)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("EXPERIENCE_CONFLICT"));
        mvc.perform(get(INBOX).header("Authorization", users.bearerFor(user)))
                .andExpect(jsonPath("$.length()").value(2));
        assertEquals(1, jdbc.sql("SELECT count(*) FROM experiences WHERE user_id = ?").param(user).query(Integer.class).single());
    }

    @Test
    @DisplayName("내 받은 경험만 보이고 선택 저장은 반복해도 한 건만 생긴다")
    void acceptsOwnedRowsOnce() throws Exception {
        long user = users.create(), other = users.create();
        long mine = row(user), theirs = row(other);
        mvc.perform(get(INBOX).header("Authorization", users.bearerFor(user))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value(mine))
                .andExpect(jsonPath("$[0].action").value("a")).andExpect(jsonPath("$[0].createdAt").isString());
        mvc.perform(select(post(INBOX + "/accept"), user, mine, theirs)).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(1)).andExpect(jsonPath("$.items[0].clientId").value("inbox-" + mine));
        mvc.perform(select(post(INBOX + "/accept"), user, mine, theirs)).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(0));
        mvc.perform(get(INBOX).header("Authorization", users.bearerFor(user))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        assertEquals(1, jdbc.sql("SELECT count(*) FROM experiences WHERE user_id = ?").param(user).query(Integer.class).single());
        long discarded = row(user);
        mvc.perform(select(delete(INBOX), user, discarded, theirs)).andExpect(status().isNoContent());
        mvc.perform(get(INBOX).header("Authorization", users.bearerFor(other))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(theirs));
        mvc.perform(get(INBOX).header("Authorization", users.bearerFor(user))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    @DisplayName("내 경험 한도에서 저장이 실패하면 받은 경험을 그대로 둔다")
    void retainsRowsAtLimit() throws Exception {
        long user = users.create(), id = row(user);
        jdbc.sql("""
                INSERT INTO experiences (user_id, client_id, category, title)
                SELECT ?, 'item-' || i, 'project', 'test' FROM generate_series(1, 1000) AS i
                """).param(user).update();
        mvc.perform(select(post(INBOX + "/accept"), user, id)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("EXPERIENCE_LIMIT_EXCEEDED"));
        mvc.perform(get(INBOX).header("Authorization", users.bearerFor(user))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(id));
    }

    @Test
    @DisplayName("받은 경험은 로그인이 필요하고 빈 선택과 잘못된 식별자는 거절한다")
    void requiresIdsAndLogin() throws Exception {
        long user = users.create();
        mvc.perform(get(INBOX)).andExpect(status().isUnauthorized());
        mvc.perform(select(delete(INBOX), user)).andExpect(status().isBadRequest());
        mvc.perform(select(post(INBOX + "/accept"), user, -1)).andExpect(status().isBadRequest());
    }
}
