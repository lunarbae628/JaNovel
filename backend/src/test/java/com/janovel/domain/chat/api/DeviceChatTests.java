package com.janovel.domain.chat.api;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.device.DeviceFlowSupport;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
@TestPropertySource(properties = {"janovel.device.poll-wait=PT1S", "janovel.device.reply-wait=PT3S"})
class DeviceChatTests extends DeviceFlowSupport {
    private static final String ANSWER = """
            {"reply":"수정","changes":[{"original":"첫","replacement":"둘째"}],"experienceCandidates":[]}
            """;
    private long user;
    private long question;
    private String bearer;
    private String path;
    private Connection device;

    @BeforeEach
    void prepare() throws Exception {
        user = users.create();
        bearer = users.bearerFor(user);
        var app = body(mvc.perform(post("/api/applications").header("Authorization", bearer)
                .contentType("application/json").content("""
                        {"company":"샘플 기업","role":"백엔드","questions":[{"prompt":"지원 동기","limit":700}]}
                        """)).andExpect(status().isCreated()).andReturn());
        question = app.at("/questions/0/id").asLong();
        path = "/api/questions/" + question + "/chat";
        device = connected(user);
    }

    private ResultActions send(String id, Map<String, Object> extra) throws Exception {
        var content = new java.util.HashMap<String, Object>();
        content.put("clientId", id);
        content.put("responder", "codex");
        content.put("kind", "chat");
        content.put("text", "검토해 줘");
        content.put("baseText", "첫 문장");
        content.putAll(extra);
        return mvc.perform(post(path).header("Authorization", bearer).contentType("application/json")
                .content(json.writeValueAsBytes(content)));
    }

    private JsonNode claim() throws Exception {
        await().atMost(Duration.ofSeconds(2)).until(() -> pending(user) == 1);
        return body(poll(device).andExpect(status().isOk()).andReturn());
    }

    private void finish(JsonNode task, String method, String body) throws Exception {
        mvc.perform(post(REQUESTS + "/" + task.get("id").asString() + "/" + method)
                .header("Authorization", "Bearer " + device.access()).contentType("application/json").content(body))
                .andExpect(status().isNoContent());
    }

    @Test
    @DisplayName("같은 요청 키로 동시에 보내도 기기에 한 건만 전달하고 같은 수정안을 Codex로 저장한다")
    void sendsOnce() throws Exception {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = pool.submit(() -> send("same", Map.of()));
            var b = pool.submit(() -> send("same", Map.of()));
            var task = claim();
            assertThat(task.at("/payload/rules").asString()).contains("자료").doesNotContain("채용 담당자");
            assertThat(task.at("/payload/schema/required").toString()).contains("changes");
            assertThat(task.at("/payload/materials").isObject()).isTrue();
            finish(task, "reply", ANSWER);
            var result = body(a.get().andExpect(status().isOk()).andExpect(jsonPath("$.assistant.responder").value("codex"))
                    .andExpect(jsonPath("$.assistant.candidate").value("둘째 문장")).andReturn());
            assertThat(body(b.get().andExpect(status().isOk()).andReturn())).isEqualTo(result);
            assertThat(pending(user)).isZero();
        }
    }

    @Test
    @DisplayName("무료 일 한도가 소진되어도 Codex는 사용량을 기록하거나 횟수를 예약하지 않는다")
    void skipsQuota() throws Exception {
        jdbc.sql("""
                INSERT INTO ai_quota_requests(user_id, client_id, feature, usage_day)
                SELECT ?, 'old' || i, 'chat', (now() AT TIME ZONE 'Asia/Seoul')::date FROM generate_series(1, 10) i
                """).param(user).update();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var response = pool.submit(() -> send("free", Map.of()));
            var task = claim();
            assertThat(count("ai_quota_requests")).isEqualTo(10);
            finish(task, "reply", ANSWER);
            response.get().andExpect(status().isOk());
            assertThat(count("ai_quota_requests")).isEqualTo(10);
            assertThat(count("ai_usage")).isZero();
        }
    }

    @Test
    @DisplayName("초안 거절 사유를 답으로 저장하고 같은 키를 재전송하면 다시 요청하지 않는다")
    void storesRefusal() throws Exception {
        jdbc.sql("INSERT INTO experiences(user_id,client_id,category,title) VALUES(?,'a','project','프로젝트')").param(user).update();
        var draft = Map.<String, Object>of("kind", "draft", "experienceIds", List.of("a"));
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var response = pool.submit(() -> send("draft", draft));
            finish(claim(), "fail", "{\"reason\":\"이 요청은 도와드릴 수 없어요.\"}");
            var result = body(response.get().andExpect(status().isOk()).andExpect(jsonPath("$.assistant.candidate").value(""))
                    .andExpect(jsonPath("$.assistant.text").value("이 요청은 도와드릴 수 없어요.")).andReturn());
            assertThat(body(send("draft", draft).andExpect(status().isOk()).andReturn())).isEqualTo(result);
            assertThat(pending(user)).isZero();
        }
    }

    @Test
    @DisplayName("기기 답 형식이 틀리면 기기는 400, 웹은 502를 받고 기록과 대기 요청이 남지 않는다")
    void malformed() throws Exception {
        for (String invalid : List.of("[]", "\"text\"", "null", "{\"reply\":1}", "{\"reply\":\"완료\",\"changes\":[]}")) {
            try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
                var response = pool.submit(() -> send("invalid", Map.of()));
                var task = claim();
                var result = mvc.perform(post(REQUESTS + "/" + task.get("id").asString() + "/reply")
                        .header("Authorization", "Bearer " + device.access()).contentType("application/json").content(invalid));
                response.get().andExpect(status().isBadGateway()).andExpect(jsonPath("$.error").value("WRITING_CHAT_FAILED"));
                result.andExpect(status().isBadRequest());
                assertThat(pending(user)).isZero();
                assertThat(count("chat_messages")).isZero();
            }
        }
    }

    @Test
    @DisplayName("본문에 없는 구절을 인용한 피드백은 설명만 저장한다")
    void partialFeedback() throws Exception {
        var version = jdbc.sql("INSERT INTO writing_versions(question_id, name, position) VALUES (?, '버전', 14) RETURNING id")
                .param(question).query(Long.class).single();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var response = pool.submit(() -> send("feedback", Map.of("action", "feedback", "source", "draft:server-version-" + version)));
            finish(claim(), "reply", """
                    {"reply":"검토","points":[{"type":"ask","title":"확인","quote":"없는 구절","reason":"이유",
                     "question":"무엇을 맡았나요?","suggestion":""}],"checks":[]}
                    """);
            response.get().andExpect(status().isOk()).andExpect(jsonPath("$.assistant.text")
                    .value("검토\n\n본문에 표시할 수 없는 제안은 뺐어요."));
        }
    }

    @Test
    @DisplayName("기기가 연결되지 않았거나 알 수 없는 응답자면 저장하지 않는다")
    void disconnectedOrUnknown() throws Exception {
        mvc.perform(delete(CONNECTIONS + "/codex").header("Authorization", bearer)).andExpect(status().isNoContent());
        send("absent", Map.of()).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.error").value("DEVICE_NOT_CONNECTED"));
        send("invalid", Map.of("responder", "claude-code")).andExpect(status().isBadRequest());
        assertThat(count("chat_messages")).isZero();
    }

    @Test
    @DisplayName("답을 기다리는 동안 대화를 지우면 늦게 도착한 답을 저장하지 않는다")
    void clearedChat() throws Exception {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var response = pool.submit(() -> send("clear", Map.of()));
            var task = claim();
            mvc.perform(delete(path).header("Authorization", bearer)).andExpect(status().is2xxSuccessful());
            finish(task, "reply", ANSWER);
            response.get().andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("CHAT_CLEARED"));
            assertThat(count("chat_messages")).isZero();
        }
    }

    @Test
    @DisplayName("내 경험 정리도 Codex로 보내고 저장 대기 후보를 남긴다")
    void experience() throws Exception {
        path = "/api/experience-chat";
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var response = pool.submit(() -> send("experience", Map.of()));
            finish(claim(), "reply", """
                    {"reply":"정리","candidate":"","experienceCandidates":[{"key":"a","category":"project",
                    "title":"팀 개발","organization":"","period":"","situation":"기존 프로젝트","task":"배포",
                    "action":"자동화","result":"시간 단축","content":""}]}
                    """);
            response.get().andExpect(status().isOk()).andExpect(jsonPath("$.assistant.responder").value("codex"))
                    .andExpect(jsonPath("$.assistant.candidatesStatus").value("pending"));
        }
    }

    @Test
    @DisplayName("같은 키로 두 번 보낸 뒤 대화를 지우면 지운 내용을 기기에 다시 전송하지 않는다")
    void clearedDuplicate() throws Exception {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> send("retry", Map.of()));
            var task = claim();
            var second = pool.submit(() -> send("retry", Map.of()));
            Thread.sleep(350);
            mvc.perform(delete(path).header("Authorization", bearer)).andExpect(status().is2xxSuccessful());
            finish(task, "reply", ANSWER);
            first.get().andExpect(status().isConflict());
            second.get().andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("CHAT_CLEARED"));
            assertThat(pending(user)).isZero();
        }
    }

    private int count(String table) {
        return jdbc.sql("SELECT count(*) FROM " + table + " WHERE user_id = ?").param(user).query(Integer.class).single();
    }
}
