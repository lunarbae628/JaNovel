package com.janovel.domain.chat.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.util.List;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class ChatCandidateTests {

    private static final String CANDIDATES = """
            [
              {"key":"1","category":"project","title":"정산 프로젝트","situation":"정산 지연","result":"지연 시간 감소"},
              {"key":"2","category":"certificate","title":"정보처리기사","organization":"한국산업인력공단","content":"필기와 실기 합격"},
              {"key":"3","category":"experience","title":"오류 대응","task":"원인 분석","action":"로그 확인","result":"오류 감소"}
            ]
            """;

    @Autowired private MockMvc mvc;
    @Autowired private JdbcClient jdbc;
    @Autowired private TestUsers users;

    @Test
    @DisplayName("선택한 후보만 내 경험에 저장하고 대화를 지워도 저장한 경험은 남는다")
    void savesSelectedCandidatesAndKeepsExperiencesAfterDeletingChat() throws Exception {
        var account = pendingCandidates();
        resolve(account.token(), account.messageId(), """
                {"keys":["2","3"]}
                """).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("saved"))
                .andExpect(jsonPath("$.created").value(2))
                .andExpect(jsonPath("$.skipped").value(0));

        assertEquals(List.of("chat-" + account.messageId() + "-2", "chat-" + account.messageId() + "-3"),
                jdbc.sql("SELECT client_id FROM experiences WHERE user_id = ? ORDER BY client_id")
                        .param(account.userId()).query(String.class).list());
        assertEquals("필기와 실기 합격", jdbc.sql("SELECT content FROM experiences WHERE user_id = ? AND category = 'certificate'")
                .param(account.userId()).query(String.class).single());
        assertEquals("오류 감소", jdbc.sql("SELECT result FROM experiences WHERE user_id = ? AND category = 'experience'")
                .param(account.userId()).query(String.class).single());
        assertEquals("saved", candidateStatus(account.messageId()));

        resolve(account.token(), account.messageId(), """
                {"keys":["2","3"]}
                """).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("saved"))
                .andExpect(jsonPath("$.created").value(0))
                .andExpect(jsonPath("$.skipped").value(0));
        mvc.perform(delete("/api/experience-chat").header(AUTHORIZATION, account.token()))
                .andExpect(status().isNoContent());
        assertEquals(2, experienceCount(account.userId()));
    }

    @Test
    @DisplayName("선택 없이 닫은 후보는 이후 다시 선택해도 저장되지 않는다")
    void dismissesCandidatesPermanently() throws Exception {
        var account = pendingCandidates();
        resolve(account.token(), account.messageId(), "{\"keys\":[]}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("dismissed"))
                .andExpect(jsonPath("$.created").value(0))
                .andExpect(jsonPath("$.skipped").value(0));
        resolve(account.token(), account.messageId(), "{\"keys\":[\"1\"]}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("dismissed"))
                .andExpect(jsonPath("$.created").value(0));
        assertEquals("dismissed", candidateStatus(account.messageId()));
        assertEquals(0, experienceCount(account.userId()));
    }

    @Test
    @DisplayName("후보가 없는 메시지와 다른 계정의 메시지는 후보를 처리할 수 없다")
    void requiresAnOwnedMessageWithCandidates() throws Exception {
        var owner = pendingCandidates();
        resolve(users.bearer(), owner.messageId(), "{\"keys\":[\"1\"]}")
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        resolve(owner.token(), Long.MAX_VALUE, "{\"keys\":[\"1\"]}")
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        long userMessage = jdbc.sql("""
                INSERT INTO chat_messages (user_id, client_id, role, kind, text)
                VALUES (?, 'message', 'user', 'experience', '정리 요청')
                RETURNING id
                """).param(owner.userId()).query(Long.class).single();
        resolve(owner.token(), userMessage, "{\"keys\":[]}")
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        assertEquals("pending", candidateStatus(owner.messageId()));
        assertEquals(0, experienceCount(owner.userId()));
    }

    @Test
    @DisplayName("누락·중복·미등록 후보 키와 한도 초과 요청은 후보와 경험을 바꾸지 않는다")
    void rejectsInvalidKeys() throws Exception {
        var account = pendingCandidates();
        var tooMany = IntStream.rangeClosed(1, 21).mapToObj(i -> "\"" + i + "\"")
                .collect(Collectors.joining(",", "{\"keys\":[", "]}"));
        for (var invalid : List.of("{}", "{\"keys\":[null]}", "{\"keys\":[\"1\",\"1\"]}",
                "{\"keys\":[\"1\",\"77\"]}", tooMany)) {
            resolve(account.token(), account.messageId(), invalid).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        assertEquals("pending", candidateStatus(account.messageId()));
        assertEquals(0, experienceCount(account.userId()));
    }

    @Test
    @DisplayName("이미 저장된 식별자는 건너뛰고 1,000개를 넘는 선택은 전부 거절한다")
    void preservesPendingStateOnLimitAndSkipsExistingClientIds() throws Exception {
        var account = pendingCandidates();
        jdbc.sql("""
                INSERT INTO experiences (user_id, client_id, category, title)
                SELECT ?, 'older-' || item, 'project', '기존 경험'
                FROM generate_series(1, 999) AS item
                """).param(account.userId()).update();
        resolve(account.token(), account.messageId(), "{\"keys\":[\"1\",\"2\"]}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("EXPERIENCE_LIMIT_EXCEEDED"));
        assertEquals("pending", candidateStatus(account.messageId()));
        assertEquals(999, experienceCount(account.userId()));

        jdbc.sql("UPDATE experiences SET client_id = ? WHERE user_id = ? AND client_id = 'older-1'")
                .params("chat-" + account.messageId() + "-1", account.userId()).update();
        resolve(account.token(), account.messageId(), "{\"keys\":[\"1\",\"2\"]}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("saved"))
                .andExpect(jsonPath("$.created").value(1))
                .andExpect(jsonPath("$.skipped").value(1));
        assertEquals(1000, experienceCount(account.userId()));
        assertEquals("기존 경험", jdbc.sql("SELECT title FROM experiences WHERE user_id = ? AND client_id = ?")
                .params(account.userId(), "chat-" + account.messageId() + "-1").query(String.class).single());
    }

    @Test
    @DisplayName("두 탭에서 저장을 누르면 먼저 완료된 후보 선택만 적용된다")
    void resolvesPendingCandidatesOnlyOnceWhenRequestsOverlap() throws Exception {
        var account = pendingCandidates();
        var start = new CyclicBarrier(2);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var requests = List.of("1", "2").stream().map(key -> executor.submit(() -> {
                start.await(5, TimeUnit.SECONDS);
                return resolve(account.token(), account.messageId(), "{\"keys\":[\"" + key + "\"]}")
                        .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("saved"))
                        .andReturn().getResponse().getContentAsString();
            })).toList();
            var results = List.of(requests.get(0).get(10, TimeUnit.SECONDS), requests.get(1).get(10, TimeUnit.SECONDS));
            var created = results.stream().map(result -> com.jayway.jsonpath.JsonPath.<Integer>read(result, "$.created"))
                    .sorted().toList();
            assertEquals(List.of(0, 1), created);
        }
        assertEquals(1, experienceCount(account.userId()));
    }

    private CandidateMessage pendingCandidates() {
        long userId = users.create();
        long messageId = jdbc.sql("""
                INSERT INTO chat_messages (user_id, client_id, role, kind, responder, text, experience_candidates, candidates_status)
                VALUES (?, 'turn:reply', 'assistant', 'experience', 'preview', '후보 목록', CAST(? AS jsonb), 'pending')
                RETURNING id
                """).params(userId, CANDIDATES).query(Long.class).single();
        return new CandidateMessage(userId, users.bearerFor(userId), messageId);
    }

    private ResultActions resolve(String token, long messageId, String body) throws Exception {
        return mvc.perform(post("/api/chat-messages/{messageId}/experience-candidates", messageId)
                .header(AUTHORIZATION, token).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private String candidateStatus(long messageId) {
        return jdbc.sql("SELECT candidates_status FROM chat_messages WHERE id = ?")
                .param(messageId).query(String.class).single();
    }

    private int experienceCount(long userId) {
        return jdbc.sql("SELECT count(*) FROM experiences WHERE user_id = ?").param(userId).query(Integer.class).single();
    }

    private record CandidateMessage(long userId, String token, long messageId) {}
}
