package com.janovel.domain.admin.api;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.app.AiQuota;
import com.janovel.domain.chat.dto.ChatSend;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
class AdminMemberControllerTests {
    private static final String MEMBERS = "/api/admin/members";
    private static final String CHANGE = """
            {"plan":"light","overrides":{"monthly":null,"monthlyDrafts":null,"daily":null,
            "dailyDrafts":-1,"dailyChats":1,"dailyExperiences":0}}
            """;
    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    @Autowired AiQuota quota;
    @Autowired JsonMapper json;
    long admin, member;
    String token, path;

    @BeforeEach
    void setup() {
        admin = users.create();
        member = users.create();
        jdbc.sql("UPDATE users SET role='ADMIN', email=? WHERE id=?").params("admin" + member + "@example.test", admin).update();
        jdbc.sql("UPDATE users SET email='member@example.test', name='달빛' WHERE id=?").param(member).update();
        token = users.bearerFor(admin);
        path = MEMBERS + "/" + member + "/quota";
    }

    @AfterEach
    void cleanup() {
        jdbc.sql("DELETE FROM users WHERE id IN (?,?)").params(admin, member).update();
    }

    private ResultActions search(String query) throws Exception {
        return mvc.perform(post(MEMBERS + "/search").header("Authorization", token)
                .contentType("application/json").content("{\"query\":\"" + query + "\"}"));
    }

    private String version(ResultActions result) throws Exception {
        var response = result.andExpect(status().isOk()).andReturn().getResponse();
        return json.readTree(response.getContentAsByteArray()).get("version").asString();
    }

    private ResultActions change(String version, String body) throws Exception {
        return mvc.perform(put(path).header("Authorization", token).header("If-Match", version)
                .contentType("application/json").content(body));
    }

    @Test
    @Transactional
    @DisplayName("검색 없이 최근 회원 20명을 보고 새 가입이 있어도 마지막 회원 번호부터 중복 없이 이어 본다")
    void listMembers() throws Exception {
        long first = users.create();
        for (int i = 0; i < 18; i++) users.create();
        long last = users.create();
        long total = jdbc.sql("SELECT count(*) FROM users").query(Long.class).single();
        mvc.perform(get(MEMBERS).header("Authorization", token))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.total").value(total)).andExpect(jsonPath("$.items.length()").value(20))
                .andExpect(jsonPath("$.items[0].id").value(last))
                .andExpect(jsonPath("$.items[19].id").value(first))
                .andExpect(jsonPath("$.nextBefore").value(first));
        users.create();
        mvc.perform(get(MEMBERS).param("before", Long.toString(first)).header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(member))
                .andExpect(jsonPath("$.items[0].name").value("달빛"))
                .andExpect(jsonPath("$.items[0].email").value("member@example.test"))
                .andExpect(jsonPath("$.items[0].accountId").doesNotExist())
                .andExpect(jsonPath("$.items[1].id").value(admin));
        mvc.perform(get(MEMBERS).param("before", "1").header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.nextBefore").value(org.hamcrest.Matchers.nullValue()));
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "-1", "abc"})
    @DisplayName("회원 목록의 잘못된 다음 조회 기준을 거절한다")
    void invalidCursor(String before) throws Exception {
        mvc.perform(get(MEMBERS).param("before", before).header("Authorization", token))
                .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("운영자만 이름·이메일·회원 번호로 검색하고 빈 검색이나 와일드카드로 회원 전체를 열 수 없다")
    void searchMembers() throws Exception {
        for (String query : new String[]{"달빛", "MEMBER@EXAMPLE.TEST", String.valueOf(member)}) {
            search(query).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                    .andExpect(jsonPath("$[0].id").value(member)).andExpect(jsonPath("$[0].name").value("달빛"))
                    .andExpect(jsonPath("$[0].email").value("member@example.test"))
                    .andExpect(jsonPath("$[0].accountId").doesNotExist());
        }
        search("  ").andExpect(status().isBadRequest());
        search("%").andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    @DisplayName("로그인하지 않거나 운영자 권한이 없거나 회수되면 회원 목록·검색·조회·저장을 모두 차단한다")
    void access() throws Exception {
        jdbc.sql("UPDATE users SET role='USER' WHERE id=?").param(admin).update();
        for (var request : new org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder[]{
                get(MEMBERS), post(MEMBERS + "/search"), get(path), put(path)}) {
            mvc.perform(request).andExpect(status().isUnauthorized());
            mvc.perform(request.header("Authorization", token)).andExpect(status().isForbidden());
        }
        token = users.bearerFor(member);
        change("\"none\"", CHANGE).andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("한 회원만 요금제와 개인 한도를 바꾸고 기존 사용·진행 중 예약을 유지하며 다음 AI 요청부터 제한한다")
    void quotaAndConflict() throws Exception {
        var chat = new ChatSend("new", "chat", "질문", null, null, null, null);
        quota.reserve(member, new ChatSend("pending", "draft", "초안", null, null, null, null));
        jdbc.sql("""
                INSERT INTO ai_quota_requests(user_id,client_id,feature,usage_day,expires_at)
                SELECT ?, key, 'chat', (now() AT TIME ZONE 'Asia/Seoul')::date, expiry
                FROM (VALUES ('old', now()-interval '1 minute'), ('done', null)) q(key,expiry)
                """).param(member).update();
        mvc.perform(get(path).header("Authorization", token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value("none")).andExpect(jsonPath("$.plan").value("free"))
                .andExpect(jsonPath("$.usage.dailyChats").value(1)).andExpect(jsonPath("$.usage.monthly").value(2))
                .andExpect(jsonPath("$.usage.dailyDrafts").value(1))
                .andExpect(jsonPath("$.effective.dailyChats").value(10))
                .andExpect(jsonPath("$.plans[?(@.name == 'light')].limits.dailyChats").value(30));
        String version = version(change("\"none\"", CHANGE)
                .andExpect(jsonPath("$.plan").value("light")).andExpect(jsonPath("$.usage.dailyChats").value(1))
                .andExpect(jsonPath("$.effective.dailyDrafts").value(org.hamcrest.Matchers.nullValue()))
                .andExpect(jsonPath("$.effective.dailyChats").value(1))
                .andExpect(jsonPath("$.effective.dailyExperiences").value(0)));
        change("\"none\"", CHANGE).andExpect(status().isConflict());
        assertEquals(ChatErrorCode.AI_DAILY_LIMIT_EXCEEDED,
                assertThrows(CustomException.class, () -> quota.reserve(member, chat)).getErrorCode());
        quota.reserve(admin, chat);
        change(version, CHANGE.replace("\"dailyChats\":1", "\"dailyChats\":null"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.effective.dailyChats").value(30));
        quota.reserve(member, chat);
    }

    @Test
    @DisplayName("잘못된 한도·알 수 없는 요금제·버전 누락을 거절하고 탈퇴한 회원은 404로 응답한다")
    void invalid() throws Exception {
        for (String value : new String[]{"-2", "1.5", "2147483648"}) {
            change("\"none\"", CHANGE.replace("\"dailyChats\":1", "\"dailyChats\":" + value))
                    .andExpect(status().isBadRequest());
        }
        change("\"none\"", CHANGE.replace("light", "absent")).andExpect(status().isBadRequest());
        change("\"none\"", CHANGE.replace("\"dailyChats\":1,", "")).andExpect(status().isBadRequest());
        mvc.perform(put(path).header("Authorization", token).contentType("application/json").content(CHANGE))
                .andExpect(status().isBadRequest());
        jdbc.sql("DELETE FROM users WHERE id=?").param(member).update();
        mvc.perform(get(path).header("Authorization", token)).andExpect(status().isNotFound());
        change("\"none\"", CHANGE).andExpect(status().isNotFound());
    }

    @ParameterizedTest
    @ValueSource(strings = {"monthly", "monthlyDrafts", "daily", "dailyDrafts", "dailyChats", "dailyExperiences"})
    @DisplayName("개인 한도 여섯 칸은 문자열과 소수 등을 거절하고 기존 횟수를 유지한다")
    void rejectsCoercion(String field) throws Exception {
        String revision = version(change("none", CHANGE));
        for (String invalid : new String[]{"\"\"", "\"7\"", "\"-1\"", "1.0", "1e0", "true", "[]", "{}"}) {
            String body = CHANGE.replaceFirst("\"" + field + "\":(null|-?[0-9]+)", "\"" + field + "\":" + invalid);
            change(revision, body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        mvc.perform(get(path).header("Authorization", token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(revision)).andExpect(jsonPath("$.effective.dailyChats").value(1));
    }

    @ParameterizedTest
    @ValueSource(strings = {"plan = 'pro'", "daily_chat_limit = 0", "ends_at = now() + interval '1 day'"})
    @DisplayName("기존 지정의 요금제·개인 한도·종료 시각을 직접 수정하면 이전 버전으로 덮어쓸 수 없다")
    void detectsInPlaceUpdate(String update) throws Exception {
        String revision = version(change("none", CHANGE));
        jdbc.sql("UPDATE user_ai_plans SET " + update + " WHERE user_id = ?").param(member).update();
        change("\"" + revision + "\"", CHANGE).andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("MEMBER_QUOTA_CONFLICT"));
        String latest = version(mvc.perform(get(path).header("Authorization", token)));
        assertNotEquals(revision, latest);
        change(latest, CHANGE).andExpect(status().isOk());
    }

    @Test
    @DisplayName("사용량이 바뀌면 설정 버전이 같아도 조건부 조회에 최신 횟수를 반환한다")
    void quotaVersionDoesNotValidateUsage() throws Exception {
        String revision = version(change("none", CHANGE));
        quota.reserve(member, new ChatSend("pending", "chat", "질문", null, null, null, null));
        mvc.perform(get(path).header("Authorization", token).header("If-None-Match", "\"" + revision + "\""))
                .andExpect(status().isOk()).andExpect(header().doesNotExist("ETag"))
                .andExpect(jsonPath("$.usage.dailyChats").value(1))
                .andExpect(jsonPath("$.version").value(revision));
        change(revision, CHANGE).andExpect(status().isOk()).andExpect(header().doesNotExist("ETag"));
    }

    @Test
    @DisplayName("회원 한도 명세는 지정 종료 시각에 날짜와 null을 모두 허용한다")
    void nullableExpiry() throws Exception {
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andExpect(jsonPath("$.components.schemas.MemberQuota.properties.endsAt.type")
                        .value(org.hamcrest.Matchers.containsInAnyOrder("string", "null")))
                .andExpect(jsonPath("$.components.schemas.MemberQuota.properties.endsAt.format").value("date-time"));
    }

    @Test
    @DisplayName("기간 지정의 종료 시각을 유지하고 전체 이벤트 혜택과 향후 예약을 보존한다")
    void eventsAndExpiry() throws Exception {
        jdbc.sql("""
                INSERT INTO user_ai_plans(user_id, plan, starts_at, ends_at)
                VALUES (?, 'pro', now()-interval '1 day', now()+interval '1 day'), (?, 'operator', now()+interval '3 days', null)
                """).params(member, member).update();
        long event = jdbc.sql("""
                INSERT INTO ai_events(name, starts_at, ends_at, daily_chat_limit)
                VALUES ('시험', now()-interval '1 day', now()+interval '1 day', 5) RETURNING id
                """).query(Long.class).single();
        try {
            String version = version(mvc.perform(get(path).header("Authorization", token))
                    .andExpect(jsonPath("$.plan").value("pro")));
            change(version, CHANGE).andExpect(status().isOk()).andExpect(jsonPath("$.endsAt").isNotEmpty())
                    .andExpect(jsonPath("$.effective.dailyChats").value(5))
                    .andExpect(jsonPath("$.overrides.dailyChats").value(1))
                    .andExpect(jsonPath("$.effective.dailyExperiences").value(org.hamcrest.Matchers.nullValue()));
            assertEquals(1, jdbc.sql("SELECT count(DISTINCT ends_at) FROM user_ai_plans WHERE user_id=?")
                    .param(member).query(Integer.class).single());
            assertEquals(1, jdbc.sql("SELECT count(*) FROM user_ai_plans WHERE user_id=? AND starts_at > now()")
                    .param(member).query(Integer.class).single());
        } finally {
            jdbc.sql("DELETE FROM ai_events WHERE id=?").param(event).update();
        }
    }
}
