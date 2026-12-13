package com.janovel.domain.auth.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.http.HttpHeaders.ORIGIN;
import static org.springframework.http.HttpHeaders.SET_COOKIE;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.redirectedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.auth.app.OAuthAuthorizationRequests;
import com.janovel.domain.auth.app.OAuthLoginHandlers;
import com.janovel.domain.auth.app.RefreshTokens;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.util.UriComponentsBuilder;
import org.springframework.web.util.UriUtils;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestUsers.class})
@Transactional
class AuthControllerTests {

    private static final String FRONTEND = "http://localhost:5173";
    private static final String REFRESH = "/api/auth/refresh";
    private static final String LOGOUT = "/api/auth/logout";

    @Autowired
    private MockMvc mvc;

    @Autowired
    private RefreshTokens tokens;

    @Autowired
    private TestUsers users;

    @Autowired
    private OAuthLoginHandlers google;

    @Autowired
    private OAuthAuthorizationRequests authorizations;

    @Test
    @DisplayName("Google 로그인 기본 상한은 대기 브라우저 1,000개다")
    void limitsPendingBrowsers(@Autowired JdbcClient jdbc) throws Exception {
        jdbc.sql("""
                INSERT INTO janovel_oauth_pending (browser_hash, state, payload, expires_at)
                SELECT sha256(convert_to(i::text, 'UTF8')), 'pending', '{}', now() + interval '5 minutes'
                FROM generate_series(1, 999) i
                """).update();
        mvc.perform(get("/oauth2/authorization/google")).andExpect(status().isFound());
        mvc.perform(get("/oauth2/authorization/google")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("AUTH_BUSY")).andExpect(header().doesNotExist(SET_COOKIE));
    }

    @Test
    @DisplayName("이전 쿠키의 갱신 실패는 다른 요청이 발급한 새 쿠키에 영향을 주지 않는다")
    void preservesCookieReplacedByAnotherRequest() throws Exception {
        var old = cookie(tokens.issue(users.create()));
        var current = mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND).cookie(old))
                .andExpect(status().isOk()).andReturn().getResponse().getCookie("janovel_refresh");
        mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND).cookie(old))
                .andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist(SET_COOKIE));
        mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND).cookie(current)).andExpect(status().isOk());
    }

    @Test
    @DisplayName("한 탭에서 취소해도 다른 탭의 Google 로그인 요청은 남는다")
    void keepsOtherTabAuthorization() throws Exception {
        var start = mvc.perform(get("/oauth2/authorization/google"))
                .andExpect(status().is3xxRedirection()).andReturn().getResponse();
        var browser = start.getCookie("__Host-janovel_login");
        assertThat(browser).isNotNull();
        String first = state(start);
        var next = mvc.perform(get("/oauth2/authorization/google").cookie(browser))
                .andExpect(status().is3xxRedirection()).andReturn().getResponse();
        String second = state(next);
        assertThat(first).isNotEqualTo(second);
        assertThat(next.getCookie(browser.getName()).getValue()).isEqualTo(browser.getValue());

        cancelGoogleLogin(browser, first);
        var lookup = new MockHttpServletRequest();
        lookup.setCookies(browser);
        lookup.setParameter("state", first);
        assertThat(authorizations.loadAuthorizationRequest(lookup)).isNull();
        lookup.setParameter("state", second);
        var pending = authorizations.loadAuthorizationRequest(lookup);
        assertThat(pending.getAttributes()).containsEntry("registration_id", "google").containsKey("nonce");
        assertThat(pending.getAuthorizationRequestUri()).isEqualTo(next.getRedirectedUrl());
        cancelGoogleLogin(browser, second);
        assertThat(authorizations.loadAuthorizationRequest(lookup)).isNull();
        var restarted = mvc.perform(get("/oauth2/authorization/google").cookie(browser))
                .andExpect(status().is3xxRedirection()).andReturn().getResponse();
        assertThat(restarted.getCookie(browser.getName()).getValue()).isNotEqualTo(browser.getValue());
    }

    private String state(MockHttpServletResponse response) {
        String redirect = response.getRedirectedUrl();
        String state = UriComponentsBuilder.fromUriString(redirect).build().getQueryParams().getFirst("state");
        return UriUtils.decode(state, StandardCharsets.UTF_8);
    }

    private void cancelGoogleLogin(Cookie browser, String state) throws Exception {
        mvc.perform(get("/login/oauth2/code/google").cookie(browser).param("error", "access_denied")
                        .param("state", state))
                .andExpect(redirectedUrl("/#/login?error=oauth"))
                .andExpect(header().doesNotExist(SET_COOKIE));
    }

    @Test
    @DisplayName("갱신하면 쿠키를 교체하고 업무 API를 열 수 있는 JWT를 돌려준다")
    void refreshesSession() throws Exception {
        long userId = users.create();
        String old = tokens.issue(userId);
        var response = mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND).cookie(cookie(old)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.expiresIn").value(900))
                .andExpect(jsonPath("$.user.accountId").isString())
                .andExpect(jsonPath("$.user.id").value(userId))
                .andExpect(header().string(CACHE_CONTROL, "no-store"))
                .andExpect(header().string(SET_COOKIE, containsString("HttpOnly")))
                .andExpect(header().string(SET_COOKIE, containsString("Secure")))
                .andExpect(header().string(SET_COOKIE, containsString("SameSite=Strict")))
                .andExpect(header().string(SET_COOKIE, containsString("Path=/api/auth")))
                .andReturn().getResponse();

        assertThat(response.getCookie("janovel_refresh").getValue()).isNotEqualTo(old);
        assertThat(tokens.rotate(old)).isEmpty();
        String access = JsonPath.read(response.getContentAsString(), "$.accessToken");
        mvc.perform(get("/api/applications").header(AUTHORIZATION, "Bearer " + access)).andExpect(status().isOk());
    }

    @Test
    @DisplayName("리프레시 쿠키 없이 갱신하면 공유 쿠키를 변경하지 않고 401을 반환한다")
    void rejectsMissingCookie() throws Exception {
        mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"))
                .andExpect(header().doesNotExist(SET_COOKIE));
    }

    @Test
    @DisplayName("로그아웃은 현재 쿠키만 폐기하고 다른 기기의 토큰으로는 계속 갱신할 수 있다")
    void revokesOnlyCurrentCookie() throws Exception {
        long userId = users.create();
        String current = tokens.issue(userId);
        String otherDevice = tokens.issue(userId);

        mvc.perform(post(LOGOUT).header(ORIGIN, FRONTEND).cookie(cookie(current)))
                .andExpect(status().isNoContent())
                .andExpect(header().string(SET_COOKIE, containsString("Max-Age=0")));
        mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND).cookie(cookie(current)))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND).cookie(cookie(otherDevice)))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("출처가 없거나 허용 목록 밖이면 쿠키를 건드리지 않고 갱신과 로그아웃을 거절한다")
    void rejectsUntrustedOrigins() throws Exception {
        var current = cookie(tokens.issue(users.create()));
        mvc.perform(post(REFRESH).cookie(current))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("ORIGIN_NOT_ALLOWED"))
                .andExpect(header().doesNotExist(SET_COOKIE));
        mvc.perform(post(LOGOUT).header(ORIGIN, "https://different.example").cookie(current))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("ORIGIN_NOT_ALLOWED"))
                .andExpect(header().doesNotExist(SET_COOKIE));
        mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND).cookie(current)).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Google 로그인은 호스트 전용 쿠키를 발급하고 잘못된 state로는 요청을 소비하지 않는다")
    void redirectsFailedGoogleCallback() throws Exception {
        var start = mvc.perform(get("http://localhost:5173/oauth2/authorization/google"))
                .andExpect(status().is3xxRedirection()).andReturn();
        String location = start.getResponse().getRedirectedUrl();
        assertThat(location).startsWith("https://accounts.google.com/");
        assertThat(URI.create(location).getQuery())
                .contains("state=", "nonce=", "redirect_uri=http://localhost:5173/login/oauth2/code/google");
        assertThat(start.getRequest().getSession(false)).isNull();
        var browser = start.getResponse().getCookie("__Host-janovel_login");
        assertThat(browser).isNotNull();
        assertThat(browser.getSecure()).isTrue();
        assertThat(browser.isHttpOnly()).isTrue();
        assertThat(browser.getDomain()).isNull();
        assertThat(browser.getPath()).isEqualTo("/");
        assertThat(browser.getAttribute("SameSite")).isEqualTo("Lax");
        assertThat(browser.getMaxAge()).isEqualTo(300);
        mvc.perform(get("/login/oauth2/code/google").cookie(browser).param("code", "unused")
                        .param("state", "wrong"))
                .andExpect(redirectedUrl("/#/login?error=oauth"))
                .andExpect(header().doesNotExist(SET_COOKIE));
        var lookup = new MockHttpServletRequest();
        lookup.setCookies(browser);
        lookup.setParameter("state", state(start.getResponse()));
        assertThat(authorizations.loadAuthorizationRequest(lookup)).isNotNull();
    }

    @Test
    @DisplayName("검증된 Google 계정으로 로그인하면 임시 세션을 닫고 갱신 가능한 쿠키를 준다")
    void establishesSessionWithVerifiedGoogleAccount() throws Exception {
        var request = new MockHttpServletRequest();
        var oauthSession = (MockHttpSession) request.getSession();
        var response = new MockHttpServletResponse();
        String email = UUID.randomUUID() + "@example.test";

        google.success(request, response, googleAccount(email, true));

        assertThat(oauthSession.isInvalid()).isTrue();
        assertThat(response.getRedirectedUrl()).isEqualTo("/");
        var pending = response.getCookie("janovel_oauth");
        assertThat(pending).isNotNull();
        assertThat(response.getCookie("janovel_refresh")).isNull();

        var previous = mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND)
                        .cookie(cookie(tokens.issue(users.create()))))
                .andExpect(status().isOk()).andReturn().getResponse().getCookie("janovel_refresh");
        mvc.perform(post(REFRESH).header(ORIGIN, FRONTEND).cookie(previous, pending))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.email").value(email))
                .andExpect(jsonPath("$.user.name").value("구글 지원자"))
                .andExpect(result -> assertThat(result.getResponse().getCookie("janovel_oauth").getMaxAge()).isZero());
    }

    @Test
    @DisplayName("이메일이 검증되지 않은 Google 계정은 갱신 쿠키를 받지 못한다")
    void rejectsUnverifiedGoogleEmail() throws Exception {
        var response = new MockHttpServletResponse();
        google.success(new MockHttpServletRequest(), response, googleAccount("unverified@example.test", false));

        assertThat(response.getRedirectedUrl()).isEqualTo("/#/login?error=oauth");
        assertThat(response.getCookie("janovel_refresh")).isNull();
    }

    @Test
    @DisplayName("Swagger는 공개 인증 경로에 액세스 토큰을 요구하지 않는다")
    void documentsRefreshWithoutBearer() throws Exception {
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/auth/refresh'].post.security").isEmpty())
                .andExpect(jsonPath("$.paths['/api/auth/logout'].post.responses['401']").doesNotExist());
    }

    static OAuth2AuthenticationToken googleAccount(String email, boolean verified) {
        Instant now = Instant.now();
        var idToken = OidcIdToken.withTokenValue("test-token").issuedAt(now).expiresAt(now.plusSeconds(300))
                .subject(UUID.randomUUID().toString())
                .claim("email", email)
                .claim("email_verified", verified)
                .claim("name", "구글 지원자")
                .build();
        var principal = new DefaultOidcUser(List.of(), idToken);
        return new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "google");
    }

    private static Cookie cookie(String value) {
        return new Cookie("janovel_refresh", value);
    }
}
