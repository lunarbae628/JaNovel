package com.janovel.domain.writing.api;

import static org.hamcrest.Matchers.nullValue;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.http.HttpHeaders.ETAG;
import static org.springframework.http.HttpHeaders.IF_MATCH;
import static org.springframework.http.HttpHeaders.WWW_AUTHENTICATE;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class EssayTemplateControllerTests {

    private static final String TEMPLATE = "/api/me/essay-template";
    private static final String QUESTIONS = TEMPLATE + "/questions";
    private static final String QUESTION = "{\"prompt\":\"지원 동기\",\"limit\":500}";

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    @Test
    @DisplayName("로그인 토큰이 없거나 형식이 틀리면 401 AUTH_REQUIRED를 반환한다")
    void rejectsMissingOrMalformedKey() throws Exception {
        mvc.perform(get(TEMPLATE)).andExpect(status().isUnauthorized())
                .andExpect(header().string(WWW_AUTHENTICATE, "Bearer"))
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
        send(post(QUESTIONS), "Bearer invalid", "0", QUESTION).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
    }

    @Test
    @DisplayName("local이 아닌 프로필에서도 첫 조회는 묶음을 만들지 않고 빈 목록과 버전 0을 반환한다")
    void returnsEmptyTemplateOutsideLocal() throws Exception {
        long userId = testUsers.create();

        view(testUsers.bearerFor(userId)).andExpect(header().string(CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.questions").isEmpty()).andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.lastQuestionId").value(nullValue()));

        assertEquals(0L, countSets(userId));
    }

    @Test
    @DisplayName("첫 추가는 버전 0으로 성공하고 같은 번호의 다음 추가는 409로 거절한다")
    void createsOnlyOneSetForInitialVersion() throws Exception {
        long userId = testUsers.create();
        String key = testUsers.bearerFor(userId);

        send(post(QUESTIONS), key, "1", QUESTION).andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("QUESTION_SET_CONFLICT"));
        send(post(QUESTIONS), key, "0", QUESTION).andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"1\"")).andExpect(jsonPath("$.limit").value(500));
        send(post(QUESTIONS), key, "0", QUESTION).andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("QUESTION_SET_CONFLICT"));

        view(key).andExpect(jsonPath("$.version").value(1)).andExpect(jsonPath("$.questions.length()").value(1))
                .andExpect(jsonPath("$.questions[0].draftBody").value(""));
        view(testUsers.bearer()).andExpect(jsonPath("$.questions").isEmpty());
        assertEquals(1L, countSets(userId));
    }

    @Test
    @DisplayName("두 탭이 첫 문항을 동시에 추가하면 한쪽만 성공하고 묶음은 하나다")
    void acceptsOneConcurrentInitialAddition() throws Exception {
        long userId = testUsers.create();
        String key = testUsers.bearerFor(userId);
        var start = new CyclicBarrier(2);

        try (var executor = Executors.newFixedThreadPool(2)) {
            var requests = List.of("첫 탭", "둘째 탭").stream().map(prompt -> executor.submit(() -> {
                start.await(5, TimeUnit.SECONDS);
                return send(post(QUESTIONS), key, "0", """
                        {"prompt":"%s"}
                        """.formatted(prompt)).andReturn().getResponse().getStatus();
            })).toList();
            int first = requests.get(0).get(10, TimeUnit.SECONDS);
            int second = requests.get(1).get(10, TimeUnit.SECONDS);
            assertEquals(List.of(200, 409), List.of(first, second).stream().sorted().toList());
        }

        assertEquals(1L, countSets(userId));
        view(key).andExpect(jsonPath("$.version").value(1)).andExpect(jsonPath("$.questions.length()").value(1));
    }

    @Test
    @DisplayName("문항 수정과 순서 변경, 삭제에 응답 버전을 이어서 사용할 수 있다")
    void updatesReordersAndRemovesQuestions() throws Exception {
        String key = testUsers.bearer();
        long first = add(key, "0", QUESTION);
        long second = add(key, "1", "{\"prompt\":\"협업 경험\"}");

        send(put(QUESTIONS + "/{id}", first), key, "2", "{\"prompt\":\" 고친 문항 \",\"limit\":null}")
                .andExpect(status().isOk()).andExpect(header().string(ETAG, "\"3\""))
                .andExpect(jsonPath("$.prompt").value("고친 문항")).andExpect(jsonPath("$.limit").value(nullValue()));
        send(put(QUESTIONS + "/order"), key, "3", "{\"ids\":[" + second + "," + first + "]}")
                .andExpect(status().isOk()).andExpect(header().string(ETAG, "\"4\""))
                .andExpect(jsonPath("$[0].id").value(second));
        view(key).andExpect(jsonPath("$.questions[0].id").value(second))
                .andExpect(jsonPath("$.questions[1].id").value(first));
        send(delete(QUESTIONS + "/{id}", second), key, "4", null)
                .andExpect(status().isNoContent()).andExpect(header().string(ETAG, "\"5\""));
        view(key).andExpect(jsonPath("$.questions.length()").value(1))
                .andExpect(jsonPath("$.questions[0].id").value(first));
    }

    @Test
    @DisplayName("공통 자소서의 31번째 문항은 409로 거절하고 버전은 그대로다")
    void rejectsMoreThanThirtyQuestions() throws Exception {
        String key = testUsers.bearer();
        for (int version = 0; version < 30; version++) {
            add(key, Integer.toString(version), QUESTION);
        }

        send(post(QUESTIONS), key, "30", QUESTION).andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("QUESTION_LIMIT_EXCEEDED"));
        view(key).andExpect(jsonPath("$.questions.length()").value(30)).andExpect(jsonPath("$.version").value(30));
    }

    @Test
    @DisplayName("공통 문항 추가 시 If-Match가 없거나 숫자가 아니면 400으로 거절한다")
    void requiresNumericVersion() throws Exception {
        String key = testUsers.bearer();
        send(post(QUESTIONS), key, null, QUESTION).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        send(post(QUESTIONS), key, "*", QUESTION).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
    }

    @ParameterizedTest
    @CsvSource({", 400, INVALID_VERSION", "abc, 400, INVALID_VERSION", "0, 409, QUESTION_SET_CONFLICT"})
    @DisplayName("공통 문항 수정·삭제·순서 변경 시 If-Match 누락과 형식 오류는 400, 묶음 버전 불일치는 409다")
    void rejectsInvalidQuestionSetVersion(String version, int statusCode, String error) throws Exception {
        String key = testUsers.bearer();
        long questionId = add(key, "0", QUESTION);
        send(put(QUESTIONS + "/{id}", questionId), key, version, QUESTION)
                .andExpect(status().is(statusCode)).andExpect(jsonPath("$.error").value(error));
        send(delete(QUESTIONS + "/{id}", questionId), key, version, null)
                .andExpect(status().is(statusCode)).andExpect(jsonPath("$.error").value(error));
        send(put(QUESTIONS + "/order"), key, version, "{\"ids\":[" + questionId + "]}")
                .andExpect(status().is(statusCode)).andExpect(jsonPath("$.error").value(error));
    }

    private long countSets(long userId) {
        return jdbc.sql("SELECT count(*) FROM question_sets WHERE user_id = ? AND kind = 'template'")
                .param(userId).query(Long.class).single();
    }

    private long add(String key, String version, String body) throws Exception {
        var response = send(post(QUESTIONS), key, version, body).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        return ((Number) JsonPath.read(response, "$.id")).longValue();
    }

    private ResultActions view(String key) throws Exception {
        return mvc.perform(get(TEMPLATE).header(AUTHORIZATION, key)).andExpect(status().isOk());
    }

    private ResultActions send(MockHttpServletRequestBuilder request, String key, String version, String body) throws Exception {
        request.header(AUTHORIZATION, key);
        if (version != null) {
            request.header(IF_MATCH, version);
        }
        if (body != null) {
            request.contentType(MediaType.APPLICATION_JSON).content(body);
        }
        return mvc.perform(request);
    }
}
