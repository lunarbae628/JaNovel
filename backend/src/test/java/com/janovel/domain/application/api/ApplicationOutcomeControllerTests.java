package com.janovel.domain.application.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class ApplicationOutcomeControllerTests {

    private static final String PATH = "/api/application-outcomes";

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    @Test
    @DisplayName("결과 선택지는 로그인해야 조회할 수 있다")
    void requiresLogin() throws Exception {
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
    }

    @Test
    @DisplayName("기본 결과 선택지는 순서와 번호가 유지되고 다른 계정의 선택지는 보이지 않는다")
    void createsDefaultsOnceForEachUser() throws Exception {
        String key = testUsers.bearer();
        String first = defaults(key).andReturn().getResponse().getContentAsString();
        String again = defaults(key).andReturn().getResponse().getContentAsString();
        String other = defaults(testUsers.bearer()).andReturn().getResponse().getContentAsString();

        assertEquals(first, again);
        assertNotEquals(first, other);
    }

    @Test
    @DisplayName("보관한 결과만 있어도 기본 선택지를 다시 만들지 않는다")
    void excludesArchivedOptionsWithoutReplacingThem() throws Exception {
        long userId = testUsers.create();
        jdbc.sql("""
                INSERT INTO application_outcome_options (user_id, name, position, archived_at)
                VALUES (:userId, '이전 결과', 1, now())
                """).param("userId", userId).update();

        mvc.perform(get(PATH).header(AUTHORIZATION, testUsers.bearerFor(userId)))
                .andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
    }

    @Test
    @DisplayName("두 탭이 동시에 첫 조회를 해도 같은 기본 선택지 세 개만 만든다")
    void concurrentFirstRequestsShareDefaults() throws Exception {
        long userId = testUsers.create();
        String key = testUsers.bearerFor(userId);
        var start = new CyclicBarrier(2);

        try (var executor = Executors.newFixedThreadPool(2)) {
            var request = (java.util.concurrent.Callable<String>) () -> {
                start.await(5, TimeUnit.SECONDS);
                return defaults(key).andReturn().getResponse().getContentAsString();
            };
            var first = executor.submit(request);
            var second = executor.submit(request);
            assertEquals(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
        }

        assertEquals(3, jdbc.sql("""
                SELECT count(*) FROM application_outcome_options WHERE user_id = :userId
                """).param("userId", userId).query(Integer.class).single());
    }

    private ResultActions defaults(String key) throws Exception {
        return mvc.perform(get(PATH).header(AUTHORIZATION, key))
                .andExpect(status().isOk())
                .andExpect(header().string(CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].id").isNumber())
                .andExpect(jsonPath("$[0].name").value("최종 합격"))
                .andExpect(jsonPath("$[1].name").value("불합격"))
                .andExpect(jsonPath("$[2].name").value("지원 취소"));
    }
}
