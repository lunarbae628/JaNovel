package com.janovel.domain.mcp.server;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.mcp.auth.McpFlowSupport;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpEndpointTests extends McpRpcSupport {
    @Autowired JdbcClient jdbc;

    @Test
    @DisplayName("MCP와 웹 토큰의 사용처를 분리하고 인증이 필요하면 메타데이터를 안내한다")
    void separatesTokens() throws Exception {
        var response = rpc(null,"tools/list",Map.of()).getResponse();
        assertEquals(401,response.getStatus());
        assertTrue(response.getHeader("WWW-Authenticate").contains(ISSUER+"/.well-known/oauth-protected-resource/mcp"));
        var meta = body(mvc.perform(get("/.well-known/oauth-protected-resource/mcp")).andExpect(status().isOk()).andReturn());
        assertEquals(ISSUER+"/mcp",meta.get("resource").asString());
        assertEquals(401, rpc(users.bearer(),"tools/list",Map.of()).getResponse().getStatus());
        var connection = connect(users.create(),"schedule.add");
        mvc.perform(get("/api/applications").header("Authorization","Bearer "+connection.access()))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("상태 없는 목록 호출은 일정 권한으로 내 지원 건만 읽고 세션을 만들지 않는다")
    void listsOwnedApplications() throws Exception {
        long user = users.create();
        long other = users.create();
        var mine = application(user);
        var theirs = application(other);
        var token = connect(user,"schedule.add").access();
        var response = rpc("Bearer "+token,"tools/list",Map.of());
        assertNull(response.getResponse().getHeader("Mcp-Session-Id"));
        var tools = body(response).get("result").get("tools");
        var names = new java.util.HashSet<String>();
        tools.forEach(tool -> names.add(tool.get("name").asString()));
        assertEquals(java.util.Set.of("list_applications","list_schedules","add_posting","add_schedule","import_experiences",
                "list_submissions","list_interview_questions","add_interview_questions","update_interview_question",
                "list_essay_questions","list_writing_history","create_writing_version","update_writing_draft",
                "create_snapshot","update_writing_version","update_snapshot","update_submission",
                "get_application_posting","save_posting_insight"),names);
        for (var tool : tools) {
            assertEquals(tool.get("name").asString().startsWith("list_") || tool.get("name").asString().startsWith("get_"),tool.get("annotations").get("readOnlyHint").asBoolean());
            assertEquals(tool.get("name").asString().startsWith("update_"),tool.get("annotations").get("destructiveHint").asBoolean());
        }
        var result = call(token,"list_applications",Map.of());
        assertFalse(result.path("isError").asBoolean(false));
        var rows = json.readTree(result.get("content").get(0).get("text").asString());
        assertEquals(1,rows.size());
        assertEquals(mine,rows.get(0).get("id").asLong());
        assertNotEquals(theirs,mine);
    }

    @Test
    @DisplayName("공고 등록 도구는 저장 전 한 줄 확인과 성공 후 공고 링크만 안내하도록 요청한다")
    void concisePostingConfirmation() throws Exception {
        var token = connect(users.create(), "postings.add").access();
        var tools = body(rpc("Bearer " + token, "tools/list", Map.of())).at("/result/tools");
        var description = tools.valueStream().filter(tool -> "add_posting".equals(tool.get("name").asString()))
                .findFirst().orElseThrow().get("description").asString();
        assertTrue(description.contains("회사 · 직무 · 마감 · 자소서 N문항"));
        assertTrue(description.contains("등록할까요?"));
        assertTrue(description.contains("등록했습니다. [공고 확인하기](url)"));
        assertTrue(description.contains("후속 질문"));
    }

    @Test
    @DisplayName("권한이 부족하거나 날짜 범위가 너무 길면 도구 오류를 반환한다")
    void scopeAndRange() throws Exception {
        String token = connect(users.create(),"postings.add").access();
        var result = call(token,"list_schedules",Map.of("from","2026-01-01","to","2026-01-01"));
        assertTrue(result.path("isError").asBoolean(false));
        assertTrue(result.get("content").get(0).get("text").asString().contains("허용하지 않았어요"));
        token = connect(users.create(),"schedule.add").access();
        assertTrue(call(token,"list_schedules",Map.of("from","2026-01-01","to","2026-04-04")).path("isError").asBoolean(false));
    }

    @Test
    @DisplayName("사용자별 한 분 안의 31번째 도구 호출에 재시도 시간을 알려 준다")
    void rateLimit() throws Exception {
        String token = connect(users.create(),"postings.add").access();
        for (int i = 0; i < 30; i++) assertFalse(call(token,"list_applications",Map.of()).path("isError").asBoolean(false));
        var result = call(token,"list_applications",Map.of());
        assertTrue(result.path("isError").asBoolean(false));
        assertTrue(result.path("content").get(0).get("text").asString().contains("초"));
    }

    private long application(long user) {
        long status = jdbc.sql("""
                INSERT INTO application_statuses (user_id,name,color,"group",position)
                VALUES (?, 'a','gray','not_started',1) RETURNING id
                """).param(user).query(Long.class).single();
        return jdbc.sql("INSERT INTO applications (user_id,status_id,company,role) VALUES (?,?,'a','b') RETURNING id")
                .param(user).param(status).query(Long.class).single();
    }
}

abstract class McpRpcSupport extends McpFlowSupport {
    protected MvcResult rpc(String bearer, String method, Map<String,?> params) throws Exception {
        var request = post("/mcp").header("Host","localhost").contentType("application/json")
                .accept("application/json","text/event-stream").content(json.writeValueAsBytes(
                        Map.of("jsonrpc","2.0","id",1,"method",method,"params",params)));
        if (bearer != null) request.header("Authorization",bearer);
        return mvc.perform(request).andReturn();
    }

    protected JsonNode call(String token, String name, Map<String,?> args) throws Exception {
        var result = rpc("Bearer "+token,"tools/call",Map.of("name",name,"arguments",args));
        assertEquals(200,result.getResponse().getStatus());
        var envelope = body(result);
        assertTrue(envelope.has("result"));
        return envelope.get("result");
    }
}
