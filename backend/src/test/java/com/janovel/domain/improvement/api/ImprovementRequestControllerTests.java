package com.janovel.domain.improvement.api;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.auth.app.AuthSessions;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
@Transactional
class ImprovementRequestControllerTests {
    private static final String SEND = "/api/improvement-requests";
    private static final String LIST = "/api/admin/improvement-requests";
    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @Autowired AuthSessions sessions;

    private ResultActions submit(String token, UUID requestId, String content) throws Exception {
        return mvc.perform(post(SEND).header("Authorization", token).contentType("application/json")
                .content(json.writeValueAsString(java.util.Map.of("requestId", requestId, "content", content))));
    }

    private void setRole(long id, String role) {
        jdbc.sql("UPDATE users SET role = ? WHERE id = ?").params(role, id).update();
    }

    @Test
    @DisplayName("로그인이 필요하고 빈 글과 잘못된 문자는 거절하며 같은 요청을 다시 보내도 한 건만 받는다")
    void submitOnce() throws Exception {
        mvc.perform(post(SEND)).andExpect(status().isUnauthorized());
        mvc.perform(get(LIST)).andExpect(status().isUnauthorized());
        String token = users.bearer();
        UUID key = UUID.randomUUID();
        for (String invalid : new String[]{"", " \n\u00a0\ufeff", "x\0", "가".repeat(1001)}) {
            submit(token, key, invalid).andExpect(status().isBadRequest());
        }
        String text = "가".repeat(1000);
        submit(token, key, text).andExpect(status().isNoContent());
        submit(token, key, text).andExpect(status().isNoContent());
        assertEquals(text, jdbc.sql("SELECT content FROM improvement_requests WHERE request_id = ?")
                .param(key).query(String.class).single());
    }

    @Test
    @DisplayName("Spring Security가 운영자 경로 전체에서 라우팅과 입력 검증보다 먼저 권한을 확인한다")
    void protectsAdminPathsBeforeMvc() throws Exception {
        long id = users.create();
        String token = users.bearerFor(id);
        for (String path : new String[]{"/api/admin", "/api/admin/other/export", LIST + "?before=0"}) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
            mvc.perform(get(path).header("Authorization", token)).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.error").value("AUTH_FORBIDDEN"));
        }
        setRole(id, "ADMIN");
        mvc.perform(get(LIST).param("before", "0").header("Authorization", token))
                .andExpect(status().isBadRequest());
        mvc.perform(get(LIST).header("Authorization", users.bearer())).andExpect(status().isForbidden());
        jdbc.sql("DELETE FROM users WHERE id = ?").param(id).update();
        mvc.perform(get(LIST).header("Authorization", token)).andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("AI 운영 요금제만으로는 열람할 수 없고 기존 토큰으로도 권한 회수를 즉시 적용한다")
    void enforcePermissionOnEveryRequest() throws Exception {
        long id = users.create();
        String token = users.bearerFor(id);
        jdbc.sql("INSERT INTO user_ai_plans(user_id, plan) VALUES (?, 'operator')").param(id).update();
        var session = sessions.start(id);
        assertEquals("USER", json.valueToTree(session.session()).at("/user/role").asString());
        submit(users.bearer(), UUID.randomUUID(), "  알림을 받고 싶어요.  ").andExpect(status().isNoContent());
        long row = jdbc.sql("SELECT max(id) FROM improvement_requests").query(Long.class).single();
        String read = LIST + "/" + row + "/read";
        for (String role : new String[]{"USER", "ADMIN", "USER"}) {
            setRole(id, role);
            session = sessions.refresh(session.rawToken()).orElseThrow();
            assertEquals(role, json.valueToTree(session.session()).at("/user/role").asString());
            if (role.equals("USER")) {
                mvc.perform(get(LIST).header("Authorization", token)).andExpect(status().isForbidden());
                mvc.perform(put(read).header("Authorization", token)).andExpect(status().isForbidden());
                continue;
            }
            mvc.perform(get(LIST).header("Authorization", token)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[0].content").value("알림을 받고 싶어요."))
                    .andExpect(jsonPath("$.items[0].userId").doesNotExist())
                    .andExpect(jsonPath("$.items[0].email").doesNotExist())
                    .andExpect(jsonPath("$.items[0].requestId").doesNotExist());
            mvc.perform(put(read).header("Authorization", token)).andExpect(status().isNoContent());
            var saved = jdbc.sql("SELECT read_at FROM improvement_requests WHERE id = ?").param(row);
            assertNotNull(saved.query(OffsetDateTime.class).single());
            // 한 트랜잭션 안에서는 now()가 고정되므로 이전 열람 시각을 별도로 둔다.
            var first = OffsetDateTime.parse("2026-01-01T00:00:00Z");
            jdbc.sql("UPDATE improvement_requests SET read_at = ? WHERE id = ?").params(first, row).update();
            mvc.perform(put(read).header("Authorization", token)).andExpect(status().isNoContent());
            assertEquals(first, saved.query(OffsetDateTime.class).single());
            mvc.perform(get(LIST + "?unread=true").header("Authorization", token))
                    .andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.unread").value(0));
        }
    }

    @Test
    @DisplayName("최신 30건을 읽고 새 의견이 와도 다음 페이지의 경계가 바뀌지 않는다")
    void pagination() throws Exception {
        long id = users.create();
        setRole(id, "ADMIN");
        String token = users.bearerFor(id);
        jdbc.sql("""
                INSERT INTO improvement_requests (request_id, content)
                SELECT gen_random_uuid(), '제안 ' || i FROM generate_series(1, 31) AS i
                """).update();
        String body = mvc.perform(get(LIST).header("Authorization", token))
                .andExpect(jsonPath("$.items.length()").value(30))
                .andExpect(jsonPath("$.items[0].content").value("제안 31"))
                .andExpect(jsonPath("$.total").value(31)).andReturn().getResponse().getContentAsString();
        long before = json.readTree(body).get("nextBefore").asLong();
        submit(token, UUID.randomUUID(), "추가 의견").andExpect(status().isNoContent());
        mvc.perform(get(LIST).param("before", Long.toString(before)).header("Authorization", token))
                .andExpect(jsonPath("$.items.length()").value(1)).andExpect(jsonPath("$.items[0].content").value("제안 1"))
                .andExpect(jsonPath("$.nextBefore").doesNotExist());
    }

    @Test
    @DisplayName("의견 전송은 계정별로 60초 동안 열 번으로 제한한다")
    void limit() throws Exception {
        String token = users.bearer();
        for (int i = 0; i < 10; i++) submit(token, UUID.randomUUID(), "의견").andExpect(status().isNoContent());
        submit(token, UUID.randomUUID(), "의견").andExpect(status().isTooManyRequests());
        submit(users.bearer(), UUID.randomUUID(), "의견").andExpect(status().isNoContent());
    }
}
