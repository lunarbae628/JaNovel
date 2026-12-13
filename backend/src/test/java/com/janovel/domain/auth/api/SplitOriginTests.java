package com.janovel.domain.auth.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.http.HttpHeaders.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.auth.app.OAuthLoginHandlers;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(properties = {
        "janovel.auth.frontend-url=https://ja.example/",
        "janovel.auth.allowed-origins=https://ja.example",
        "janovel.mcp.public-url=https://api.ja.example",
        "management.endpoint.health.probes.enabled=true"
})
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import(TestcontainersConfiguration.class)
@Transactional
class SplitOriginTests {
    private static final String FRONTEND = "https://ja.example";
    private static final String API = "https://api.ja.example";
    private static final String METADATA = "/.well-known/oauth-protected-resource/mcp";
    @Autowired MockMvc mvc;
    @Autowired OAuthLoginHandlers google;
    @Autowired JdbcClient jdbc;

    @ParameterizedTest
    @ValueSource(strings = {"GET", "POST", "PUT", "PATCH", "DELETE"})
    @DisplayName("로그인 검사 전에 프론트의 API 사전 요청과 저장 헤더를 허용한다")
    void allowsPreflight(String method) throws Exception {
        mvc.perform(options(API + "/api/versions/1/draft").header(ORIGIN, FRONTEND)
                        .header(ACCESS_CONTROL_REQUEST_METHOD, method)
                        .header(ACCESS_CONTROL_REQUEST_HEADERS, "Authorization, Content-Type, If-Match"))
                .andExpect(status().isOk())
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_ORIGIN, FRONTEND))
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"))
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_METHODS, containsString(method)))
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_HEADERS, containsString("If-Match")));
    }

    @Test
    @DisplayName("서로 다른 두 Google 계정이 독립적으로 가입하고 각자 본인의 쿠키로 갱신한다")
    void twoGoogleAccountsCanRefreshIndependently() throws Exception {
        for (String email : new String[]{"owner@example.test", "second@example.test"}) {
            var response = new MockHttpServletResponse();
            google.success(new MockHttpServletRequest(), response, AuthControllerTests.googleAccount(email, true));
            assertThat(response.getRedirectedUrl()).isEqualTo(FRONTEND + "/");
            var refreshed = mvc.perform(post(API + "/api/auth/refresh").header(ORIGIN, FRONTEND)
                            .cookie(response.getCookie("janovel_oauth")))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.user.email").value(email))
                    .andReturn().getResponse();
            mvc.perform(post(API + "/api/auth/refresh").header(ORIGIN, FRONTEND)
                            .cookie(refreshed.getCookie("janovel_refresh")))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.user.email").value(email));
        }
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email IN ('owner@example.test', 'second@example.test')")
                .query(Long.class).single()).isEqualTo(2);
    }

    @Test
    @DisplayName("프론트에서 인증 실패와 버전 및 공고 재시도 헤더를 읽을 수 있다")
    void exposesApiHeaders() throws Exception {
        mvc.perform(get(API + "/api/applications").header(ORIGIN, FRONTEND))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_ORIGIN, FRONTEND))
                .andExpect(header().string(ACCESS_CONTROL_EXPOSE_HEADERS, containsString("ETag")))
                .andExpect(header().string(ACCESS_CONTROL_EXPOSE_HEADERS, containsString("Retry-After")))
                .andExpect(header().string(ACCESS_CONTROL_EXPOSE_HEADERS, containsString("X-Posting-Reused")));
    }

    @Test
    @DisplayName("MCP 연결 안내에는 API 호스트의 공개 메타데이터 조회만 허용한다")
    void metadata() throws Exception {
        mvc.perform(get(API + METADATA).header(ORIGIN, FRONTEND))
                .andExpect(status().isOk())
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_ORIGIN, FRONTEND))
                .andExpect(jsonPath("$.resource").value(API + "/mcp"));
        mvc.perform(options(API + METADATA).header(ORIGIN, FRONTEND).header(ACCESS_CONTROL_REQUEST_METHOD, "POST"))
                .andExpect(status().isForbidden());
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/mcp/approvals", "/api/auth/refresh", METADATA, "/oauth2/authorize",
            "/oauth2/authorization/google", "/oauth2/token"})
    @DisplayName("미리보기 출처는 API와 MCP 메타데이터 및 OAuth 경로에 CORS 권한이 없다")
    void deniesPreview(String path) throws Exception {
        mvc.perform(options(API + path).header(ORIGIN, "https://preview.pages.dev")
                        .header(ACCESS_CONTROL_REQUEST_METHOD, "GET"))
                .andExpect(header().doesNotExist(ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    @Test
    @DisplayName("다른 하위 도메인의 갱신 요청은 거부하고 프론트에서만 로그인 쿠키를 갱신한다")
    void loginAndRefresh() throws Exception {
        var response = new MockHttpServletResponse();
        google.success(new MockHttpServletRequest(), response, AuthControllerTests.googleAccount("Owner@example.test", true));
        assertThat(response.getRedirectedUrl()).isEqualTo(FRONTEND + "/");
        var cookie = response.getCookie("janovel_oauth");
        assertThat(cookie.getDomain()).isNull();
        mvc.perform(post(API + "/api/auth/refresh").header(ORIGIN, "https://other.ja.example").cookie(cookie))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("ORIGIN_NOT_ALLOWED"))
                .andExpect(header().doesNotExist(ACCESS_CONTROL_ALLOW_ORIGIN))
                .andExpect(header().doesNotExist(SET_COOKIE));
        mvc.perform(post(API + "/api/auth/refresh").header(ORIGIN, FRONTEND).cookie(cookie))
                .andExpect(status().isOk())
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_ORIGIN, FRONTEND))
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"))
                .andExpect(jsonPath("$.user.email").value("Owner@example.test"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"readiness", "liveness"})
    @DisplayName("내부 상태 점검은 인증 없이 준비 상태와 생존 상태를 확인한다")
    void probes(String name) throws Exception {
        mvc.perform(get("/actuator/health/" + name)).andExpect(status().isOk());
    }
}
