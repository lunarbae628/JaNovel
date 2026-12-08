package com.janovel.domain.chat.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class ChatControllerTests {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private TestUsers users;

    @Test
    @DisplayName("대화가 없는 내 문항을 조회하면 빈 목록을 반환한다")
    void emptyQuestionChat() throws Exception {
        String owner = users.bearer();
        var question = createQuestion(owner);

        mvc.perform(get("/api/questions/{questionId}/chat", question.id()).header(AUTHORIZATION, owner))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().json("[]"));
    }

    @Test
    @DisplayName("없는 문항과 다른 계정의 문항 대화를 조회하거나 삭제하면 404다")
    void rejectsMissingOrOtherUsersQuestion() throws Exception {
        var question = createQuestion(users.bearer());
        String other = users.bearer();

        for (long id : new long[]{question.id(), Long.MAX_VALUE}) {
            mvc.perform(get("/api/questions/{questionId}/chat", id).header(AUTHORIZATION, other))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
            mvc.perform(delete("/api/questions/{questionId}/chat", id).header(AUTHORIZATION, other))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        }
    }

    @Test
    @DisplayName("문항 대화는 계정과 문항을 기준으로 최근 200개를 오래된 순서로 조회하고 삭제한다")
    void listsRecentMessagesAndDeletesOnlyQuestionChat() throws Exception {
        long ownerId = users.create();
        String owner = users.bearerFor(ownerId);
        var question = createQuestion(owner);
        var otherQuestion = createQuestion(owner);
        jdbc.sql("""
                INSERT INTO chat_messages (user_id, question_id, client_id, role, kind, text)
                SELECT :userId, :questionId, 'turn-' || turn, 'user', 'chat', '질문'
                FROM generate_series(1, 201) AS turn
                ORDER BY turn
                """).param("userId", ownerId).param("questionId", question.id()).update();
        addMessage(ownerId, otherQuestion.id(), "other-question");
        addMessage(ownerId, null, "experience");
        addMessage(users.create(), question.id(), "other-user");

        mvc.perform(get("/api/questions/{questionId}/chat", question.id()).header(AUTHORIZATION, owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(200))
                .andExpect(jsonPath("$[0].clientId").value("turn-2"))
                .andExpect(jsonPath("$[199].clientId").value("turn-201"))
                .andExpect(jsonPath("$[0].role").value("user"))
                .andExpect(jsonPath("$[0].createdAt").isString())
                .andExpect(jsonPath("$[0].usedExperiences").isEmpty())
                .andExpect(jsonPath("$[0].experienceCandidates").isEmpty());
        mvc.perform(delete("/api/questions/{questionId}/chat", question.id()).header(AUTHORIZATION, owner))
                .andExpect(status().isNoContent());

        assertEquals(3, jdbc.sql("""
                SELECT count(*) FROM chat_messages WHERE client_id IN ('other-question', 'experience', 'other-user')
                """).query(Integer.class).single());
        assertEquals(0, jdbc.sql("SELECT count(*) FROM chat_messages WHERE user_id = :userId AND question_id = :questionId")
                .param("userId", ownerId).param("questionId", question.id()).query(Integer.class).single());
    }

    @Test
    @DisplayName("내 경험 정리 대화를 삭제해도 다른 대화와 저장한 경험은 남는다")
    void deletesOnlyOwnExperienceChat() throws Exception {
        long ownerId = users.create();
        String owner = users.bearerFor(ownerId);
        addMessage(ownerId, null, "mine");
        addMessage(users.create(), null, "theirs");
        addMessage(ownerId, createQuestion(owner).id(), "question");
        jdbc.sql("""
                INSERT INTO experiences (user_id, client_id, category, title)
                VALUES (:userId, 'saved', 'project', '저장한 경험')
                """).param("userId", ownerId).update();

        mvc.perform(get("/api/experience-chat").header(AUTHORIZATION, owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].clientId").value("mine"));
        mvc.perform(delete("/api/experience-chat").header(AUTHORIZATION, owner))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/experience-chat").header(AUTHORIZATION, owner))
                .andExpect(status().isOk())
                .andExpect(content().json("[]"));

        assertEquals(2, jdbc.sql("SELECT count(*) FROM chat_messages WHERE client_id IN ('theirs', 'question')")
                .query(Integer.class).single());
        assertEquals(1, jdbc.sql("SELECT count(*) FROM experiences WHERE user_id = :userId")
                .param("userId", ownerId).query(Integer.class).single());
    }

    @Test
    @DisplayName("문항을 삭제하면 해당 문항의 대화도 삭제된다")
    void deletingQuestionCascadesToChat() throws Exception {
        long ownerId = users.create();
        String owner = users.bearerFor(ownerId);
        var question = createQuestion(owner);
        addMessage(ownerId, question.id(), "question");

        mvc.perform(delete("/api/applications/{applicationId}/questions/{questionId}", question.applicationId(),
                        question.id()).header(AUTHORIZATION, owner))
                .andExpect(status().isNoContent());

        assertEquals(0, jdbc.sql("SELECT count(*) FROM chat_messages WHERE question_id = :questionId")
                .param("questionId", question.id()).query(Integer.class).single());
    }

    @Test
    @DisplayName("계정을 삭제하면 내 경험 정리 대화도 삭제된다")
    void deletingAccountCascadesToExperienceChat() {
        long ownerId = users.create();
        addMessage(ownerId, null, "mine");

        jdbc.sql("DELETE FROM users WHERE id = :userId").param("userId", ownerId).update();

        assertEquals(0, jdbc.sql("SELECT count(*) FROM chat_messages WHERE user_id = :userId")
                .param("userId", ownerId).query(Integer.class).single());
    }

    @Test
    @DisplayName("로그인하지 않으면 두 대화 모두 조회하거나 삭제할 수 없다")
    void rejectsUnauthenticatedRequests() throws Exception {
        for (String endpoint : new String[]{"/api/questions/1/chat", "/api/experience-chat"}) {
            mvc.perform(get(endpoint)).andExpect(status().isUnauthorized());
            mvc.perform(delete(endpoint)).andExpect(status().isUnauthorized());
        }
    }

    private Question createQuestion(String key) throws Exception {
        var result = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"company":"예시 회사","role":"백엔드","questions":[{"prompt":"지원 동기"}]}
                                """))
                .andExpect(status().isCreated()).andReturn();
        var body = JsonPath.parse(result.getResponse().getContentAsString());
        return new Question(body.read("$.id", Long.class), body.read("$.questions[0].id", Long.class));
    }

    private void addMessage(long userId, Long questionId, String clientId) {
        jdbc.sql("""
                INSERT INTO chat_messages (user_id, question_id, client_id, role, kind, text)
                VALUES (:userId, :questionId, :clientId, 'user', :kind, '메시지')
                """).param("userId", userId).param("questionId", questionId)
                .param("clientId", clientId).param("kind", questionId == null ? "experience" : "chat").update();
    }

    private record Question(long applicationId, long id) {
    }
}
