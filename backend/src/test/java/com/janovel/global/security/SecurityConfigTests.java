package com.janovel.global.security;

import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestcontainersConfiguration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
@ActiveProfiles("local")
class SecurityConfigTests {

    @Autowired
    private MockMvc mvc;

    @Test
    @DisplayName("로그인 없이 지원 건을 조회하면 401과 로그인 안내를 반환한다")
    void rejectsAnonymousApplicationRequest() throws Exception {
        mvc.perform(get("/api/applications")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"))
                .andExpect(jsonPath("$.message").value("로그인이 필요해요."));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/postings/import", "/api/questions/1/chat", "/api/experience-chat",
            "/api/postings/shared-questions/lookup"})
    @DisplayName("공고 가져오기·문항 및 경험 대화·공유 문항 조회에도 로그인해야 한다")
    void protectsApiEndpoints(String path) throws Exception {
        mvc.perform(post(path)).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
    }

    @Test
    @DisplayName("예전 미리보기 접근 키로 로그인할 수 없다")
    void rejectsPreviewKey() throws Exception {
        mvc.perform(get("/api/applications").header(AUTHORIZATION, "Bearer " + "a".repeat(64)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
    }

    @Test
    @DisplayName("Swagger와 상태 확인은 로그인 없이 열리고 Swagger는 JWT 인증을 안내한다")
    void exposesDocumentationAndHealth() throws Exception {
        mvc.perform(get("/swagger-ui.html")).andExpect(status().is3xxRedirection());
        mvc.perform(get("/swagger-ui/index.html")).andExpect(status().isOk());
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andExpect(jsonPath("$.components.securitySchemes.bearerJwt.bearerFormat").value("JWT"))
                .andExpect(jsonPath("$.paths['/api/postings/import'].post.responses['401'].description")
                        .value("`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료"))
                .andExpect(jsonPath("$.paths['/api/applications'].get.parameters").doesNotExist());
        mvc.perform(get("/actuator/health")).andExpect(status().isOk());
    }
}
