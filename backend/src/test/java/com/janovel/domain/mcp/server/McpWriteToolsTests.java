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

@SpringBootTest(properties = "janovel.auth.frontend-url=https://ja.example/")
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
        assertEquals("연결할 때 이 작업을 허용하지 않았어요. 사용 중인 AI에서 JaNovel을 다시 연결하고 필요한 작업을 선택해 주세요.", text(result));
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
        assertEquals("https://ja.example/application/"+first.get("id").asLong(),first.get("url").asString());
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
    @DisplayName("지원 건 일정의 종류를 생략하면 기타로 저장하며 재전송해도 중복되지 않는다")
    void defaultApplicationEventType() throws Exception {
        long user = users.create();
        String token = connect(user, "postings.add", "schedule.add").access();
        long id = success(token, "add_posting", Map.of("company", "회사", "role", "개발",
                "sourceUrl", "https://example.org")).get("id").asLong();
        var input = Map.of("applicationId", id, "kind", "event", "title", "발표");
        var saved = success(token, "add_schedule", input);
        assertEquals(saved, success(token, "add_schedule", input));
        assertEquals("기타", jdbc.sql("SELECT type FROM schedule_items WHERE application_id = ?")
                .param(id).query(String.class).single());
    }

    @Test
    @DisplayName("일정 조회는 본인 공고의 기간 안 고정 마감과 일반 일정을 함께 반환하고 마감 행을 만들지 않는다")
    void listsApplicationDeadlines() throws Exception {
        long user = users.create();
        String token = connect(user, "postings.add", "schedule.add").access();
        var input = Map.of("company", "회사", "role", "개발", "sourceUrl", "https://example.org",
                "deadline", Map.of("kind", "fixed", "date", "2026-12-16", "time", "23:59"));
        long id = success(token, "add_posting", input).get("id").asLong();
        var summary = success(token, "list_applications", Map.of()).get(0);
        assertEquals("2026-12-16", summary.get("deadline").asString());
        assertEquals("23:59", summary.path("deadlineTime").asString(""));
        success(connect(users.create(), "postings.add").access(), "add_posting", input);
        success(token, "add_posting", Map.of("company", "상시", "role", "개발", "sourceUrl", "https://example.org",
                "deadline", Map.of("kind", "always_open")));
        String reader = connect(user, "schedule.add").access();
        var day = Map.of("from", "2026-12-16", "to", "2026-12-16");
        var rows = success(reader, "list_schedules", day);
        assertEquals(1, rows.size());
        assertEquals(id, rows.at("/0/applicationId").asLong());
        assertEquals("지원 마감", rows.at("/0/title").asString());
        assertEquals("마감", rows.at("/0/type").asString());
        assertEquals("2026-12-16", rows.at("/0/startDate").asString());
        assertEquals("2026-12-16", rows.at("/0/endDate").asString());
        assertEquals(java.time.LocalTime.of(23, 59), java.time.LocalTime.parse(rows.at("/0/startTime").asString()));
        assertEquals(0, count("schedule_items", user));
        assertEquals(0, success(reader, "list_schedules", Map.of("from","2026-12-17","to","2026-12-18")).size());
        success(token, "add_schedule", Map.of("kind","event","title","준비","startDate","2026-12-16","endDate","2026-12-16"));
        assertEquals(2, success(reader, "list_schedules", day).size());
    }

    @Test
    @DisplayName("종료 시각만 있거나 같은 날 종료 시각이 더 이르면 도구에서 거절하고 다음 날 종료는 허용한다")
    void rejectsInvalidScheduleTimes() throws Exception {
        long user = users.create();
        String token = connect(user, "schedule.add").access();
        for (String start : List.of("15:00", "")) {
            var input = new java.util.HashMap<>(Map.of("kind", "event", "title", "일정",
                    "startDate", "2026-12-11", "endDate", "2026-12-11", "endTime", "13:00"));
            if (!start.isEmpty()) input.put("startTime", start);
            var result = call(token, "add_schedule", input);
            assertTrue(result.path("isError").asBoolean(false));
            assertTrue(text(result).contains("시각"));
        }
        assertEquals(0, count("schedule_items", user));
        success(token, "add_schedule", Map.of("kind","event","title","밤샘",
                "startDate","2026-12-11","endDate","2026-12-12","startTime","22:00","endTime","01:00"));
    }

    @Test
    @DisplayName("지원 건 체크리스트는 저장하지 않고 event로 등록하도록 안내한다")
    void rejectsApplicationTask() throws Exception {
        long user = users.create();
        String token = connect(user, "postings.add", "schedule.add").access();
        long id = success(token, "add_posting", Map.of("company", "회사", "role", "개발",
                "sourceUrl", "https://example.org")).get("id").asLong();
        var result = call(token, "add_schedule", Map.of("kind", "task", "title", "일정", "applicationId", id));
        assertTrue(result.path("isError").asBoolean(false));
        assertTrue(text(result).contains("event"));
        assertEquals(0, count("schedule_items", user));
    }

    @Test
    @DisplayName("일정 추가 도구로 공고 마감 유형을 새로 만들 수 없다")
    void rejectsDeadlineSchedule() throws Exception {
        long user = users.create();
        String token = connect(user, "postings.add", "schedule.add").access();
        var posting = success(token, "add_posting", Map.of("company", "a", "role", "b",
                "sourceUrl", "https://example.org"));
        var result = call(token, "add_schedule", Map.of("kind", "event", "type", "마감",
                "applicationId", posting.get("id").asLong(), "title", "지원 마감",
                "startDate", "2026-12-15", "endDate", "2026-12-15"));
        assertTrue(result.path("isError").asBoolean(false));
        assertTrue(result.at("/content/0/text").asString().contains("지원 마감"));
        assertEquals(0, count("schedule_items", user));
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
        assertTrue(detail.get("message").asString().contains("https://ja.example/experiences"));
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
