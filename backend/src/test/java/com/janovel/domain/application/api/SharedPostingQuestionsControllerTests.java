package com.janovel.domain.application.api;

import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

/** 기본 프로필에서 실행해 `local` 제한 없이 켜져 있는지도 함께 확인한다. */
@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class SharedPostingQuestionsControllerTests {

    private static final String BASE = "/api/postings/shared-questions";
    private static final String QUESTIONS = "[{\"prompt\":\"지원 동기를 알려 주세요.\",\"limit\":null},"
            + "{\"prompt\":\"협업 경험을 알려 주세요.\",\"limit\":800}]";
    private static final String CORRECTION = "[{\"prompt\":\"지원 동기와 입사 후 목표를 알려 주세요.\",\"limit\":700}]";

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    private final String url = "https://careers.example.com/jobs/" + UUID.randomUUID();

    private ResultActions send(String bearer, String path, String body) throws Exception {
        var request = post(path).contentType(MediaType.APPLICATION_JSON).content(body);
        return mvc.perform(bearer == null ? request : request.header(AUTHORIZATION, bearer));
    }

    private ResultActions lookup(String role) throws Exception {
        return send(testUsers.bearer(), BASE + "/lookup", "{\"url\":\"" + url + "\",\"role\":\"" + role + "\"}");
    }

    private void vote(String bearer, String questions) throws Exception {
        send(bearer, BASE, "{\"url\":\"" + url + "\",\"role\":\"Backend\",\"questions\":" + questions + "}")
                .andExpect(status().isNoContent());
    }

    private void report(String bearer, String setId) throws Exception {
        send(bearer, BASE + "/reports", "{\"url\":\"" + url + "\",\"role\":\"Backend\",\"setId\":\"" + setId
                + "\",\"questions\":" + CORRECTION + "}").andExpect(status().isNoContent());
    }

    private String confirmedSetId() throws Exception {
        var result = lookup("Backend").andExpect(status().isOk()).andReturn();
        return JsonPath.read(result.getResponse().getContentAsString(StandardCharsets.UTF_8), "$.id");
    }

    @Test
    @DisplayName("2명까지는 다른 사용자에게 채워 주지 않는다")
    void needsThreeAccounts() throws Exception {
        lookup("Backend").andExpect(status().isNoContent());
        vote(testUsers.bearer(), QUESTIONS);
        vote(testUsers.bearer(), QUESTIONS);
        lookup("Backend").andExpect(status().isNoContent());
    }

    @Test
    @DisplayName("서로 다른 3명이 같은 문항을 넣으면 채워 준다")
    void fillsAfterThreeAccounts() throws Exception {
        for (int index = 0; index < 3; index++) {
            vote(testUsers.bearer(), QUESTIONS);
        }
        send(testUsers.bearer(), BASE + "/lookup", "{\"url\":\"" + url + "?utm_source=newsletter\",\"role\":\"backend\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(org.hamcrest.Matchers.matchesPattern("[0-9a-f]{64}")))
                .andExpect(jsonPath("$.questions.length()").value(2))
                .andExpect(jsonPath("$.questions[0].prompt").value("지원 동기를 알려 주세요."))
                .andExpect(jsonPath("$.questions[1].limit").value(800))
                .andExpect(jsonPath("$.confirmedBy").doesNotExist());
        lookup("Frontend").andExpect(status().isNoContent());
    }

    @Test
    @DisplayName("같은 계정이 여러 번 저장해도 한 표로 센다")
    void countsOneVotePerAccount() throws Exception {
        String same = testUsers.bearer();
        vote(same, QUESTIONS);
        vote(same, QUESTIONS);
        vote(same, QUESTIONS);
        vote(testUsers.bearer(), QUESTIONS);
        lookup("Backend").andExpect(status().isNoContent());
    }

    @Test
    @DisplayName("같은 계정의 다름 표시는 한 번만 센다")
    void countsOneObjectionPerAccount() throws Exception {
        for (int index = 0; index < 3; index++) {
            vote(testUsers.bearer(), QUESTIONS);
        }
        String shown = confirmedSetId();
        String same = testUsers.bearer();
        report(same, shown);
        report(same, shown);
        report(same, shown);
        report(testUsers.bearer(), shown);
        lookup("Backend").andExpect(status().isOk()).andExpect(jsonPath("$.id").value(shown));
    }

    @Test
    @DisplayName("다른 계정 3명이 다름을 표시하면 채우지 않고 고친 세트로 표가 옮겨 간다")
    void objectionsReplaceSet() throws Exception {
        var voters = new String[4];
        for (int index = 0; index < voters.length; index++) {
            voters[index] = testUsers.bearer();
            vote(voters[index], QUESTIONS);
        }
        String shown = confirmedSetId();
        for (int index = 0; index < 3; index++) {
            report(voters[index], shown);
        }
        lookup("Backend").andExpect(status().isOk())
                .andExpect(jsonPath("$.questions[0].prompt").value("지원 동기와 입사 후 목표를 알려 주세요."))
                .andExpect(jsonPath("$.questions[0].limit").value(700));
    }

    @Test
    @DisplayName("로그인하지 않으면 401이다")
    void requiresLogin() throws Exception {
        send(null, BASE + "/lookup", "{\"url\":\"" + url + "\",\"role\":\"Backend\"}")
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("잘못된 setId는 400 INVALID_REQUEST다")
    void rejectsInvalidSetId() throws Exception {
        send(testUsers.bearer(), BASE + "/reports", "{\"url\":\"" + url + "\",\"role\":\"Backend\",\"setId\":\"abc\","
                + "\"questions\":" + CORRECTION + "}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }

    @Test
    @DisplayName("상세 공고 주소가 아니면 400 INVALID_POSTING_URL이다")
    void rejectsNonDetailUrl() throws Exception {
        send(testUsers.bearer(), BASE + "/lookup", "{\"url\":\"https://careers.example.com/\",\"role\":\"Backend\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_POSTING_URL"));
    }

    @Test
    @DisplayName("공백뿐인 문항은 저장할 수 없고 400 INVALID_REQUEST다")
    void rejectsBlankQuestion() throws Exception {
        send(testUsers.bearer(), BASE, "{\"url\":\"" + url + "\",\"role\":\"Backend\",\"questions\":[{\"prompt\":\" \",\"limit\":800}]}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }
}
