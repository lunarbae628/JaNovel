package com.janovel.domain.mcp.server;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
@ExtendWith(OutputCaptureExtension.class)
class McpWriteToolsTests extends McpRpcSupport {
    @Autowired JdbcClient jdbc;

    @Test
    @DisplayName("같은 계정의 두 연결이 같은 공고와 일정과 경험을 동시에 보내도 각각 한 건만 생긴다")
    void concurrentRetries() throws Exception {
        long user = users.create();
        var first = connect(user, SCOPE, "postings.add", "schedule.add");
        var second = connect(user, SCOPE, "postings.add", "schedule.add");
        var posting = Map.of("company", "a", "role", "b", "sourceUrl", "https://example.org");
        var schedule = Map.of("kind", "task", "title", "a", "startDate", "2026-12-11", "endDate", "2026-12-11");
        var inbox = Map.of("items", List.of(Map.of("category", "project", "title", "a")));
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            for (var tool : List.of("add_posting", "add_schedule", "import_experiences")) {
                Map<String, ?> args = switch (tool) {
                    case "add_posting" -> posting;
                    case "add_schedule" -> schedule;
                    default -> inbox;
                };
                var gate = new java.util.concurrent.CyclicBarrier(2);
                var a = pool.submit(() -> { gate.await(); return success(first.access(), tool, args); });
                var b = pool.submit(() -> { gate.await(); return success(second.access(), tool, args); });
                if (tool.equals("import_experiences")) {
                    assertEquals(1, a.get().get("received").asInt() + b.get().get("received").asInt());
                } else {
                    assertEquals(a.get(), b.get());
                }
            }
        }
        for (String table : List.of("applications", "schedule_items", "experience_inbox")) assertEquals(1, count(table, user));
    }

    @Test
    @DisplayName("일정 권한만 있는 사용자가 올바른 공고를 보내도 공고를 저장하지 않는다")
    void rejectsPostingWithoutScope() throws Exception {
        long user = users.create();
        String token = connect(user, "schedule.add").access();
        var input = Map.of("company", "a", "role", "b", "sourceUrl", "https://example.org/post");
        var result = call(token, "add_posting", input);
        assertTrue(result.path("isError").asBoolean(false));
        assertEquals("연결할 때 이 작업을 허용하지 않았어요. JaNovel 설정에서 연결을 끊고 다시 연결해 주세요.", text(result));
        assertEquals(0, count("applications", user));
    }

    @Test
    @DisplayName("SDK가 빈 공고를 거절하면 공고가 생기지 않고 유효한 호출 30회를 모두 쓸 수 있다")
    void invalidInputDoesNotConsumeQuota() throws Exception {
        long user = users.create();
        String token = connect(user, "postings.add").access();
        var result = call(token, "add_posting", Map.of());
        assertTrue(result.path("isError").asBoolean(false));
        for (String field : List.of("company", "role", "sourceUrl")) assertTrue(text(result).contains(field));
        assertEquals(0, count("applications", user));
        for (int i = 0; i < 30; i++) {
            assertFalse(call(token, "list_applications", Map.of()).path("isError").asBoolean(false));
        }
    }

    @Test
    @DisplayName("공고 등록은 원문 링크를 검사하고 같은 요청에 같은 지원 건을 돌려준다")
    void addPosting() throws Exception {
        long user = users.create();
        String token = connect(user,"postings.add").access();
        var invalid = call(token,"add_posting",Map.of("company","a","role","b"));
        assertTrue(invalid.path("isError").asBoolean(false));
        assertTrue(text(invalid).contains("sourceUrl"));
        var args = Map.of("company","a","role","b","sourceUrl","https://example.org/post",
                "questions",List.of(Map.of("prompt","q")));
        var first = success(token,"add_posting",args);
        assertEquals(ISSUER+"/#/applications/"+first.get("id").asLong(),first.get("url").asString());
        assertEquals(first,success(token,"add_posting",args));
        assertEquals(1,count("applications",user));
    }

    @Test
    @DisplayName("공고 등록 도구가 안내하는 마감 종류는 웹과 같은 소문자 네 가지다")
    void postingDeadlineSchema() throws Exception {
        String token = connect(users.create(), "postings.add").access();
        var tools = body(rpc("Bearer " + token, "tools/list", Map.of())).at("/result/tools");
        var posting = tools.valueStream().filter(tool -> "add_posting".equals(tool.get("name").asString()))
                .findFirst().orElseThrow();
        var kinds = posting.at("/inputSchema/properties/deadline/properties/kind/enum");
        assertEquals(Set.of("fixed", "rolling", "until_filled", "always_open"),
                kinds.valueStream().map(JsonNode::asString).collect(Collectors.toSet()));
    }

    @Test
    @DisplayName("공고 등록 도구로 고정 마감의 날짜와 시각을 보내면 그대로 저장한다")
    void addPostingWithFixedDeadline() throws Exception {
        long user = users.create();
        String token = connect(user, "postings.add").access();
        var args = Map.of("company", "a", "role", "b", "sourceUrl", "https://example.org/post",
                "deadline", Map.of("kind", "fixed", "date", "2026-12-16", "time", "23:59"));
        var result = success(token, "add_posting", args);
        assertTrue(jdbc.sql("""
                SELECT deadline_kind = 'fixed' AND deadline_date = DATE '2026-12-16' AND deadline_time = TIME '23:59'
                FROM applications WHERE user_id = ? AND id = ?
                """).params(user, result.get("id").asLong()).query(Boolean.class).single());
    }

    @Test
    @DisplayName("고정 마감 이외의 세 종류는 공고 등록 도구에서 날짜와 시각 없이 저장한다")
    void addPostingWithUndatedDeadlines() throws Exception {
        long user = users.create();
        String token = connect(user, "postings.add").access();
        for (var kind : List.of("rolling", "until_filled", "always_open")) {
            var result = success(token, "add_posting", Map.of("company", "a", "role", "b",
                    "sourceUrl", "https://example.org/post", "deadline", Map.of("kind", kind)));
            assertEquals(kind, jdbc.sql("""
                    SELECT deadline_kind::text FROM applications WHERE user_id = ? AND id = ?
                    AND deadline_date IS NULL AND deadline_time IS NULL
                    """).params(user, result.get("id").asLong()).query(String.class).single());
        }
    }

    @Test
    @DisplayName("일정 재전송은 웹에서 바꾼 제목과 버전을 보존하고 남의 지원 건 연결을 거절한다")
    void addSchedule() throws Exception {
        long user = users.create(), other = users.create();
        String token = connect(user,"schedule.add").access();
        var args = Map.of("kind","event","title","a","startDate","2026-12-11","endDate","2026-12-11");
        String id = success(token,"add_schedule",args).get("clientId").asString();
        jdbc.sql("UPDATE schedule_items SET title='b', version=2 WHERE user_id=? AND client_id=?").params(user,id).update();
        assertEquals(id,success(token,"add_schedule",args).get("clientId").asString());
        assertEquals(1,count("schedule_items",user));
        assertEquals(2,jdbc.sql("SELECT version FROM schedule_items WHERE user_id=? AND title='b'").param(user).query(Integer.class).single());
        var posting = success(connect(other,"postings.add").access(),"add_posting",
                Map.of("company","a","role","b","sourceUrl","https://example.org"));
        var foreign = new java.util.HashMap<String,Object>(args);
        foreign.put("applicationId",posting.get("id").asLong());
        assertTrue(call(token,"add_schedule",foreign).path("isError").asBoolean(false));
        assertEquals(1,count("schedule_items",user));
    }

    @Test
    @DisplayName("받은 경험만 저장하고 중복은 건너뛰며 잘못된 항목 번호를 알려 준다")
    void inbox(CapturedOutput output) throws Exception {
        long user = users.create();
        String token = connect(user,"experiences.import").access();
        String title = "private-inbox-" + java.util.UUID.randomUUID();
        var item = Map.of("category","education","title",title);
        var bad = Map.of("category","education","title","b","task","x");
        var result = call(token,"import_experiences",Map.of("items",List.of(item,item,bad)));
        var detail = json.readTree(text(result));
        assertEquals(1,detail.get("received").asInt());
        assertEquals(1,detail.get("skipped").asInt());
        assertTrue(detail.get("errors").toString().contains("items[2]"));
        assertEquals(1,count("experience_inbox",user));
        assertEquals(0,count("experiences",user));
        assertEquals(1,success(token,"import_experiences",Map.of("items",List.of(item))).get("skipped").asInt());
        assertFalse(output.getAll().contains(title));
    }

    @Test
    @DisplayName("받은 경험이 천 개면 새 묶음을 거절한다")
    void inboxLimit() throws Exception {
        long user = users.create();
        String token = connect(user,"experiences.import").access();
        jdbc.sql("INSERT INTO experience_inbox(user_id,category,title) SELECT ?, 'skill', i::text FROM generate_series(1,1000) i")
                .param(user).update();
        var result = call(token,"import_experiences",Map.of("items",List.of(Map.of("title","a","category","skill"))));
        assertTrue(result.path("isError").asBoolean(false));
        assertTrue(text(result).contains("받은 경험을 먼저 정리"));
        assertEquals(1000,count("experience_inbox",user));
    }

    private int count(String table, long user) {
        return jdbc.sql("SELECT count(*) FROM "+table+" WHERE user_id=?").param(user).query(Integer.class).single();
    }

    private String text(JsonNode result) {
        return result.get("content").get(0).get("text").asString();
    }

    private JsonNode success(String token, String name, Map<String,?> args) throws Exception {
        var result = call(token,name,args);
        assertFalse(result.path("isError").asBoolean(false));
        return json.readTree(text(result));
    }
}
