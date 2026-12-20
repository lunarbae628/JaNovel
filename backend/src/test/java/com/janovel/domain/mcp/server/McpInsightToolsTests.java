package com.janovel.domain.mcp.server;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.time.OffsetDateTime;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

@SpringBootTest(properties = "janovel.auth.frontend-url=https://ja.example/")
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpInsightToolsTests extends McpRpcSupport {
    private static final String MISSING = "연결할 때 이 작업을 허용하지 않았어요. 사용 중인 AI에서 JaNovel을 다시 연결하고 필요한 작업을 선택해 주세요.";

    @Autowired JdbcClient jdbc;
    @Autowired com.janovel.domain.application.app.ApplicationService applications;

    @Test
    @DisplayName("공고를 읽고 마크다운을 저장하면 웹 조회에 같은 글이 나오고 다시 저장해도 한 행만 유지한다")
    void readsPostingAndSavesMarkdown() throws Exception {
        long user = users.create();
        long id = application(user, "소담식품", "마케팅");
        String token = connect(user, "insights.write").access();

        var posting = success(token, "get_application_posting", Map.of("applicationId", id));
        assertEquals("소담식품", posting.get("company").asString());
        assertEquals("마케팅", posting.get("role").asString());
        assertEquals("https://example.org/post", posting.get("sourceUrl").asString());

        var first = success(token, "save_posting_insight", Map.of("applicationId", id, "markdown", "# 인사이트\n본문"));
        assertEquals(id, first.get("applicationId").asLong());
        assertEquals("https://ja.example/write/" + id + "?panel=insight", first.get("url").asString());
        assertEquals("# 인사이트\n본문", mine(user, id).get("markdown").asString());

        var second = success(token, "save_posting_insight", Map.of("applicationId", id, "markdown", "# 인사이트\n본문"));
        assertEquals(1, jdbc.sql("SELECT count(*) FROM user_posting_insights WHERE application_id = ?")
                .param(id).query(Integer.class).single());
        assertTrue(OffsetDateTime.parse(second.get("updatedAt").asString())
                .isAfter(OffsetDateTime.parse(first.get("updatedAt").asString())));
    }

    @Test
    @DisplayName("인사이트 권한으로 마감 종류와 일시는 읽어도 개인 일정 제목·메모·색은 읽지 못한다")
    void exposesOnlyPostingDeadline() throws Exception {
        long user = users.create();
        long id = application(user, "소담식품", "마케팅");
        jdbc.sql("""
                UPDATE applications SET deadline_kind = 'fixed', deadline_date = '2026-12-24',
                    deadline_time = '15:30', deadline_title = '개인 일정', deadline_note = '비공개 메모',
                    deadline_color = 'pink' WHERE id = ?
                """).param(id).update();

        String token = connect(user, "insights.write").access();
        var posting = success(token, "get_application_posting", Map.of("applicationId", id));
        assertEquals(json.readTree("""
                {"kind":"fixed","date":"2026-12-24","time":"15:30"}
                """), posting.get("deadline"));
    }

    @Test
    @DisplayName("공고 인사이트 권한이 없는 토큰은 두 도구 모두 다시 연결 안내 오류를 받는다")
    void requiresInsightsScope() throws Exception {
        long user = users.create();
        long id = application(user, "a", "b");
        String token = connect(user, "postings.add").access();
        for (var tool : java.util.List.of("get_application_posting", "save_posting_insight")) {
            var result = call(token, tool, Map.of("applicationId", id, "markdown", "x"));
            assertTrue(result.path("isError").asBoolean(false));
            assertEquals(MISSING, text(result));
        }
        assertTrue(mine(user, id).path("markdown").isMissingNode() || mine(user, id).isNull());
    }

    @Test
    @DisplayName("공백뿐인 글과 30001자와 NUL 문자는 도구 오류이고 기존 인사이트를 그대로 둔다")
    void rejectsBlankMarkdownAndKeepsPrevious() throws Exception {
        long user = users.create();
        long id = application(user, "a", "b");
        String token = connect(user, "insights.write").access();
        success(token, "save_posting_insight", Map.of("applicationId", id, "markdown", "기존"));
        for (String bad : java.util.List.of("  \n ", "a".repeat(30_001), "a\u0000b")) {
            var result = call(token, "save_posting_insight", Map.of("applicationId", id, "markdown", bad));
            assertTrue(result.path("isError").asBoolean(false));
            assertEquals("기존", mine(user, id).get("markdown").asString());
        }
    }

    @Test
    @DisplayName("다른 사용자의 지원 건 번호는 내용을 드러내지 않는 도구 오류다")
    void otherUsersApplicationIsToolError() throws Exception {
        long owner = users.create();
        long id = application(owner, "비밀회사", "비밀직무");
        String token = connect(users.create(), "insights.write").access();
        for (var tool : java.util.List.of("get_application_posting", "save_posting_insight")) {
            var result = call(token, tool, Map.of("applicationId", id, "markdown", "x"));
            assertTrue(result.path("isError").asBoolean(false));
            assertFalse(text(result).contains("비밀"));
        }
        assertEquals(0, jdbc.sql("SELECT count(*) FROM user_posting_insights WHERE application_id = ?")
                .param(id).query(Integer.class).single());
    }

    private JsonNode mine(long user, long id) throws Exception {
        var response = mvc.perform(get("/api/applications/" + id + "/insight")
                .header("Authorization", users.bearerFor(user))).andReturn().getResponse();
        assertEquals(200, response.getStatus());
        return json.readTree(response.getContentAsString()).path("mine");
    }

    private long application(long user, String company, String role) {
        long id = applications.create(user, company, role).id();
        jdbc.sql("UPDATE applications SET source_url = 'https://example.org/post' WHERE id = ?").param(id).update();
        return id;
    }

    private String text(JsonNode result) {
        return result.get("content").get(0).get("text").asString();
    }

    private JsonNode success(String token, String name, Map<String, ?> args) throws Exception {
        var result = call(token, name, args);
        assertFalse(result.path("isError").asBoolean(false), result.toString());
        return json.readTree(text(result));
    }
}
