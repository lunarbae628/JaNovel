package com.janovel.domain.chat.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.client.ChatModel;
import com.janovel.domain.chat.app.AiSlots;
import com.janovel.global.exception.ErrorCode;
import com.janovel.global.jobs.OperationLeases;
import java.util.concurrent.CompletableFuture;
import org.springframework.test.context.TestPropertySource;
import com.janovel.domain.chat.client.ModelReply;
import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import com.jayway.jsonpath.JsonPath;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {"janovel.ai.concurrency.wait=PT1S", "janovel.ai.concurrency.max-waiting=1"})
class ChatSendTests {

    private static final String EXPERIENCE = """
            {"clientId":"message","text":"저장하고 싶은 경험이 있어요"}
            """;
    private static final String QUESTION = """
            {"clientId":"message","kind":"chat","text":"문장을 봐 주세요","baseText":"저장한 본문","source":"draft:3"}
            """;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers users;

    @Autowired
    private JdbcClient jdbc;

    @MockitoBean
    private ChatModel model;

    @Autowired
    private AiSlots slots;

    private final List<Long> userIds = new ArrayList<>();

    @AfterEach
    void removeTestUsers() {
        for (long id : userIds) {
            jdbc.sql("DELETE FROM users WHERE id = :id").param("id", id).update();
        }
    }

    @Test
    @DisplayName("문항과 경험 정리 요청을 합쳐 11번째 요청은 모델 호출 전에 거절한다")
    void sharesRateLimitAcrossThreads() throws Exception {
        long owner = createUser();
        String token = users.bearerFor(owner);
        String question = questionEndpoint(token);
        modelReplies(new ModelReply("답변", "", List.of()));
        for (int n = 1; n <= 10; n++) {
            boolean writing = n % 2 == 0;
            String body = (writing ? QUESTION : EXPERIENCE).replace("\"message\"", "\"turn-" + n + "\"");
            send(writing ? question : "/api/experience-chat", token, body).andExpect(status().isOk());
        }
        var response = send("/api/experience-chat", token, EXPERIENCE)
                .andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.error").value("TOO_MANY_REQUESTS"))
                .andReturn().getResponse();
        long seconds = Long.parseLong(response.getHeader("Retry-After"));
        assertTrue(seconds > 0 && seconds <= 60);
        verify(model, times(10)).reply(any());
        assertEquals(20, messageCount(owner));
    }

    @Test
    @DisplayName("같은 문항에 같은 메시지를 다시 보내면 모델을 한 번만 부르고 저장한 두 메시지를 반환한다")
    void replaysSavedExchange() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        String endpoint = questionEndpoint(key);
        modelReplies(new ModelReply("AI 답변", "새 본문", List.of()));

        var first = JsonPath.parse(send(endpoint, key, QUESTION).andExpect(status().isOk())
                .andExpect(jsonPath("$.user.text").value("문장을 봐 주세요"))
                .andExpect(jsonPath("$.assistant.text").value("AI 답변"))
                .andExpect(jsonPath("$.assistant.candidate").value("새 본문"))
                .andExpect(jsonPath("$.assistant.baseText").value("저장한 본문"))
                .andExpect(jsonPath("$.assistant.source").value("draft:3"))
                .andReturn().getResponse().getContentAsString());

        send(endpoint, key, QUESTION).andExpect(status().isOk())
                .andExpect(jsonPath("$.user.id").value(first.read("$.user.id", Long.class)))
                .andExpect(jsonPath("$.assistant.id").value(first.read("$.assistant.id", Long.class)));

        verify(model, times(1)).reply(any());
        assertEquals(2, messageCount(userId));
    }

    @Test
    @DisplayName("다른 대화 주소에서 같은 메시지 키를 보내면 이전 대화를 반환하지 않는다")
    void blocksReplayAcrossThreads() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        String endpoint = questionEndpoint(key);
        modelReplies(new ModelReply("AI 답변", "", List.of()));

        send(endpoint, key, QUESTION).andExpect(status().isOk());
        send("/api/experience-chat", key, EXPERIENCE).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));

        verify(model, times(1)).reply(any());
        assertEquals(2, messageCount(userId));
    }

    @Test
    @DisplayName("동시에 같은 키를 보내면 모델을 한 번만 호출하고 두 요청에 같은 메시지 쌍을 반환한다")
    void concurrentRequestsReturnOneSavedPair() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        var started = new CountDownLatch(1);
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(invocation -> {
            started.countDown();
            Thread.sleep(500);
            return new ModelReply(Thread.currentThread().getName(), "", List.of());
        });

        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> send("/api/experience-chat", key, EXPERIENCE)
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
            org.junit.jupiter.api.Assertions.assertTrue(started.await(5, TimeUnit.SECONDS));
            var second = pool.submit(() -> send("/api/experience-chat", key, EXPERIENCE)
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());

            assertEquals(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS));
        }
        verify(model, times(1)).reply(any());
        assertEquals(2, messageCount(userId));
    }

    @Test
    @DisplayName("후보의 분류와 제목을 확인하고 분류에 맞지 않는 칸과 넘치는 글자를 정리한다")
    void sanitizesExperienceCandidates() throws Exception {
        String key = users.bearerFor(createUser());
        modelReplies(new ModelReply("AI 답변", "경험 정리에서는 빠지는 자소서 본문", List.of(
                candidate("project", " ", "행동"),
                candidate("취미", "분류 밖", "행동"),
                candidate("education", "학력 후보", "빠질 행동"),
                candidate("project", "프로젝트 후보", "가".repeat(3500)))));

        send("/api/experience-chat", key, EXPERIENCE).andExpect(status().isOk())
                .andExpect(jsonPath("$.user.kind").value("experience"))
                .andExpect(jsonPath("$.assistant.candidate").value(""))
                .andExpect(jsonPath("$.assistant.candidatesStatus").value("pending"))
                .andExpect(jsonPath("$.assistant.experienceCandidates.length()").value(2))
                .andExpect(jsonPath("$.assistant.experienceCandidates[0].key").value("1"))
                .andExpect(jsonPath("$.assistant.experienceCandidates[0].title").value("학력 후보"))
                .andExpect(jsonPath("$.assistant.experienceCandidates[0].action").value(""))
                .andExpect(jsonPath("$.assistant.experienceCandidates[1].key").value("2"))
                .andExpect(jsonPath("$.assistant.experienceCandidates[1].action").value("가".repeat(3000)));
    }

    @Test
    @DisplayName("모델 응답에 실패하면 사용자 메시지와 AI 답이 모두 저장되지 않는다")
    void modelFailureDoesNotSaveMessages() throws Exception {
        long userId = createUser();
        when(model.reply(any())).thenThrow(new CustomException(ChatErrorCode.WRITING_CHAT_FAILED));

        send("/api/experience-chat", users.bearerFor(userId), EXPERIENCE).andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.error").value("WRITING_CHAT_FAILED"));
        assertEquals(0, messageCount(userId));
    }

    @Test
    @DisplayName("모델이 답하는 동안 계정을 삭제하면 내 경험 정리 대화가 되살아나지 않는다")
    void deletingAccountDuringReplyPreventsSave() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(invocation -> {
            jdbc.sql("DELETE FROM users WHERE id = :id").param("id", userId).update();
            return new ModelReply("AI 답변", "", List.of());
        });

        send("/api/experience-chat", key, EXPERIENCE).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        assertEquals(0, messageCount(userId));
    }

    @Test
    @DisplayName("모델이 답하는 동안 문항을 삭제하면 그 문항의 대화가 되살아나지 않는다")
    void deletingQuestionDuringReplyPreventsSave() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        String endpoint = questionEndpoint(key);
        long questionId = Long.parseLong(endpoint.split("/")[3]);
        when(model.reply(any())).thenAnswer(invocation -> {
            jdbc.sql("DELETE FROM essay_questions WHERE id = :id").param("id", questionId).update();
            return new ModelReply("AI 답변", "", List.of());
        });

        send(endpoint, key, QUESTION).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        assertEquals(0, messageCount(userId));
    }

    @Test
    @DisplayName("다른 계정의 문항은 모델을 부르기 전에 404로 거절한다")
    void rejectsOtherUsersQuestionBeforeCallingModel() throws Exception {
        String endpoint = questionEndpoint(users.bearerFor(createUser()));
        send(endpoint, users.bearerFor(createUser()), QUESTION).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        verifyNoInteractions(model);
    }

    @Test
    @DisplayName("요청 종류와 경험 선택이 맞지 않거나 메시지 키가 잘못되면 모델을 부르기 전에 400으로 거절한다")
    void rejectsInvalidPayloadBeforeCallingModel() throws Exception {
        String key = users.bearerFor(createUser());
        String endpoint = questionEndpoint(key);
        for (String payload : List.of(
                QUESTION.replace("message", "bad:key"),
                QUESTION.replace("chat", "draft"),
                QUESTION.replace("}", ",\"experienceIds\":[\"unexpected\"]}"),
                QUESTION.replace("chat", "draft").replace("}", ",\"experienceIds\":[\"same\",\"same\"]}"))) {
            send(endpoint, key, payload).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        verifyNoInteractions(model);
    }

    @Test
    @DisplayName("경험 정리에서 표시할 답변과 유효 후보가 모두 없으면 저장하지 않고 같은 키로 재시도할 수 있다")
    void retriesAfterInvisibleExperienceReply() throws Exception {
        long owner = createUser();
        String token = users.bearerFor(owner);
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenReturn(
                new ModelReply(" ", "자소서", List.of(candidate("project", " ", "무효 후보"))),
                new ModelReply("", "", List.of(candidate("project", "경험 후보", "행동"))));
        send("/api/experience-chat", token, EXPERIENCE).andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.error").value("WRITING_CHAT_FAILED"));
        assertEquals(0, messageCount(owner));
        send("/api/experience-chat", token, EXPERIENCE).andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.experienceCandidates[0].title").value("경험 후보"));
        assertEquals(2, messageCount(owner));
    }

    @Test
    @DisplayName("두 탭이 동시에 문항이나 경험 정리 대화에 보내도 질문 바로 뒤에 짝이 맞는 답이 저장된다")
    void concurrentSendsKeepPairsTogether() throws Exception {
        long owner = createUser();
        String token = users.bearerFor(owner);
        String question = questionEndpoint(token);
        var bothCalled = new CyclicBarrier(2);
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(call -> {
            bothCalled.await(10, TimeUnit.SECONDS);
            return new ModelReply("답변", "", List.of());
        });
        // 사용자 행의 ID를 받은 뒤 답변 행을 쓰기까지 시간이 걸리는 저장을 재현한다.
        jdbc.sql("""
                CREATE FUNCTION chat_test_delay() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN PERFORM pg_sleep(0.5); RETURN NEW; END $$
                """).update();
        try (var pool = Executors.newFixedThreadPool(2)) {
            jdbc.sql("""
                    CREATE TRIGGER chat_test_delay BEFORE INSERT ON chat_messages FOR EACH ROW
                    WHEN (NEW.role = 'user' AND NEW.user_id = %d) EXECUTE FUNCTION chat_test_delay()
                    """.formatted(owner)).update();
            for (String endpoint : List.of(question, "/api/experience-chat")) {
                boolean writing = endpoint.equals(question);
                String body = writing ? QUESTION : EXPERIENCE;
                String prefix = writing ? "question" : "experience";
                var first = pool.submit(() -> send(endpoint, token, body.replace("message", prefix + "-a"))
                        .andExpect(status().isOk()));
                var second = pool.submit(() -> send(endpoint, token, body.replace("message", prefix + "-b"))
                        .andExpect(status().isOk()));
                first.get(15, TimeUnit.SECONDS);
                second.get(15, TimeUnit.SECONDS);
                var ids = jdbc.sql("SELECT client_id FROM chat_messages WHERE user_id = ? AND client_id LIKE ? ORDER BY id")
                        .params(owner, prefix + "-%").query(String.class).list();
                assertEquals(4, ids.size());
                assertEquals(ids.get(0) + ":reply", ids.get(1));
                assertEquals(ids.get(2) + ":reply", ids.get(3));
            }
        } finally {
            jdbc.sql("DROP FUNCTION chat_test_delay() CASCADE").update();
        }
    }

    @Test
    @DisplayName("경험 대화를 지운 뒤 도착한 답변은 지운 내용을 다시 저장하지 않는다")
    void discardsLateExperienceReply() throws Exception {
        assertClearedWhileSending(false);
    }

    @Test
    @DisplayName("문항 대화를 지운 뒤 도착한 답변은 저장하지 않고 새 대화는 허용한다")
    void discardsLateWritingReply() throws Exception {
        assertClearedWhileSending(true);
    }

    @Test
    @DisplayName("AI 자리가 모두 차 있으면 1초 기다린 뒤 503 AI_BUSY를 주고 하루 횟수를 쓰지 않는다")
    void busyKeepsQuota() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        String endpoint = questionEndpoint(key);
        modelReplies(new ModelReply("AI 답변", "", List.of()));
        var held = holdAllSlots();
        try {
            send(endpoint, key, QUESTION).andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.error").value("AI_BUSY"))
                    .andExpect(jsonPath("$.message").value("지금 사용자가 많아요. 잠시 후 다시 시도해 주세요."));
            verify(model, times(0)).reply(any());
            assertEquals(0, quotaCount(userId));
        } finally {
            held.forEach(OperationLeases.Lease::close);
        }
        send(endpoint, key, QUESTION).andExpect(status().isOk());
        assertEquals(1, quotaCount(userId));
    }

    @Test
    @DisplayName("모델이 AI_BUSY로 실패하면 503을 주고 하루 횟수와 대화를 남기지 않는다")
    void busyFromModelKeepsQuota() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        String endpoint = questionEndpoint(key);
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenThrow(new CustomException(ChatErrorCode.AI_BUSY));
        send(endpoint, key, QUESTION).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("AI_BUSY"));
        assertEquals(0, quotaCount(userId));
        assertEquals(0, messageCount(userId));
    }

    @Test
    @DisplayName("서버 대기 한도가 한 건이면 초과 요청은 즉시 AI_BUSY가 되고 먼저 기다린 요청은 빈 자리를 쓴다")
    void rejectsExcessWaitersImmediately() throws Exception {
        var held = holdAllSlots();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var requests = new ExecutorCompletionService<ErrorCode>(pool);
            for (int i = 0; i < 2; i++) {
                requests.submit(() -> {
                    try (var slot = slots.acquire()) {
                        return null;
                    } catch (CustomException busy) {
                        return busy.getErrorCode();
                    }
                });
            }
            var rejected = requests.poll(500, TimeUnit.MILLISECONDS);
            assertNotNull(rejected, "대기 한도를 넘긴 요청은 1초를 기다리지 않는다");
            assertEquals(ChatErrorCode.AI_BUSY, rejected.get());
            held.removeFirst().close();
            assertNull(requests.take().get());
        } finally {
            held.forEach(OperationLeases.Lease::close);
        }
    }

    @Test
    @DisplayName("대기 중에 자리가 비면 실패 없이 답한다")
    void waitsForFreedSlot() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        String endpoint = questionEndpoint(key);
        modelReplies(new ModelReply("AI 답변", "", List.of()));
        var held = holdAllSlots();
        CompletableFuture.runAsync(() -> {
            try {
                Thread.sleep(300);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
            }
            held.removeFirst().close();
        });
        try {
            send(endpoint, key, QUESTION).andExpect(status().isOk());
        } finally {
            Thread.sleep(400);
            held.forEach(OperationLeases.Lease::close);
        }
    }

    private void assertClearedWhileSending(boolean writing) throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        String path = writing ? questionEndpoint(key) : "/api/experience-chat";
        String body = writing ? QUESTION : EXPERIENCE;
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenReturn(new ModelReply("이전 대화", "", List.of()))
                .thenAnswer(invocation -> {
                    assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
                    mvc.perform(delete(path).header(AUTHORIZATION, key)).andExpect(status().isNoContent());
                    assertEquals(0, messageCount(userId));
                    return new ModelReply("이전 대화가 포함된 답변", "", List.of());
                }).thenReturn(new ModelReply("새로운 대화", "", List.of()));

        send(path, key, body).andExpect(status().isOk());
        send(path, key, body.replace("message", "late")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("CHAT_CLEARED"))
                .andExpect(jsonPath("$.message").value("답을 기다리는 동안 대화를 지워서 이 답은 저장하지 않았어요."));
        assertEquals(0, messageCount(userId));
        send(path, key, body.replace("message", "next")).andExpect(status().isOk());
        assertEquals(2, messageCount(userId));
    }

    private long createUser() {
        long id = users.create();
        userIds.add(id);
        return id;
    }

    private String questionEndpoint(String key) throws Exception {
        var result = send("/api/applications", key, """
                {"company":"예시 회사","role":"백엔드","questions":[{"prompt":"지원 동기"}]}
                """).andExpect(status().isCreated()).andReturn();
        Number id = JsonPath.read(result.getResponse().getContentAsString(), "$.questions[0].id");
        return "/api/questions/" + id + "/chat";
    }

    private ResultActions send(String endpoint, String key, String body) throws Exception {
        return mvc.perform(post(endpoint).header(AUTHORIZATION, key)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private List<OperationLeases.Lease> holdAllSlots() {
        var held = new java.util.concurrent.CopyOnWriteArrayList<OperationLeases.Lease>();
        for (int i = 0; i < 16; i++) {
            held.add(slots.acquire());
        }
        return held;
    }

    private int quotaCount(long userId) {
        return jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id = :userId")
                .param("userId", userId).query(Integer.class).single();
    }

    private int messageCount(long userId) {
        return jdbc.sql("SELECT count(*) FROM chat_messages WHERE user_id = :userId")
                .param("userId", userId).query(Integer.class).single();
    }

    private void modelReplies(ModelReply reply) {
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(invocation -> {
            assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
            return reply;
        });
    }

    private ExperienceCandidate candidate(String category, String title, String action) {
        return new ExperienceCandidate("model-key", category, title, "", "", "", "", action, "", "");
    }
}
