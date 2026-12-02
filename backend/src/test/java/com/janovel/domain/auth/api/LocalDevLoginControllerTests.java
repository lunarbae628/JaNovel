package com.janovel.domain.auth.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.http.HttpHeaders.ORIGIN;
import static org.springframework.http.HttpHeaders.SET_COOKIE;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
@Import(TestcontainersConfiguration.class)
@Transactional
class LocalDevLoginControllerTests {

    @Autowired
    private MockMvc mvc;

    @Test
    @DisplayName("로컬 로그인은 개발 계정을 재사용하고 HTTP 개발용 쿠키와 JWT를 돌려준다")
    void usesSingleDevAccount() throws Exception {
        var request = post("/api/auth/dev-login").header(ORIGIN, "http://localhost:5173");
        var first = mvc.perform(request).andExpect(status().isOk())
                .andExpect(jsonPath("$.user.email").value("dev@janovel.local"))
                .andExpect(jsonPath("$.accessToken").isString())
                .andExpect(header().string(SET_COOKIE, not(containsString("Secure"))))
                .andReturn().getResponse();
        var next = mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse();

        assertThat(JsonPath.<Number>read(first.getContentAsString(), "$.user.id"))
                .isEqualTo(JsonPath.<Number>read(next.getContentAsString(), "$.user.id"));
    }

    @Test
    @DisplayName("허용된 출처가 없으면 개발용 로그인도 403이다")
    void rejectsMissingOrigin() throws Exception {
        mvc.perform(post("/api/auth/dev-login")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("ORIGIN_NOT_ALLOWED"));
    }
}
