package com.janovel.domain.chat.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.client.ChatModel;
import com.janovel.domain.chat.client.ModelReply;
import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import com.jayway.jsonpath.JsonPath;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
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
    @DisplayName("동시에 같은 키를 보내면 두 요청에 같은 메시지 쌍을 반환한다")
    void concurrentRequestsReturnOneSavedPair() throws Exception {
        long userId = createUser();
        String key = users.bearerFor(userId);
        var bothCalled = new CountDownLatch(2);
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(invocation -> {
            bothCalled.countDown();
            if (!bothCalled.await(10, TimeUnit.SECONDS)) {
                throw new AssertionError("두 모델 호출이 동시에 시작되지 않았어요.");
            }
            return new ModelReply(Thread.currentThread().getName(), "", List.of());
        });

        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> send("/api/experience-chat", key, EXPERIENCE)
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
            var second = pool.submit(() -> send("/api/experience-chat", key, EXPERIENCE)
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());

            assertEquals(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS));
        }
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
