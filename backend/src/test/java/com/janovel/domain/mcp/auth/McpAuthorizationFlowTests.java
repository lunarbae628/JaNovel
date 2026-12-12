package com.janovel.domain.mcp.auth;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.util.UriComponentsBuilder;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpAuthorizationFlowTests extends McpFlowSupport {
    @Test
    @DisplayName("승인 범위에 null이 들어오면 잘못된 요청으로 거절한다")
    void rejectsNullScope() throws Exception {
        var start = start(register());
        mvc.perform(post("/api/mcp/approvals").header("Authorization", users.bearer())
                        .contentType("application/json").content(json.writeValueAsBytes(Map.of(
                                "authorizeUrl", start.url(), "scopes", java.util.Collections.singletonList(null)))))
                .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("오프라인 접근을 요청하지 않으면 승인한 작업의 액세스 토큰만 발급한다")
    void omitsRefreshWithoutOfflineAccess() throws Exception {
        String client = register();
        var start = start(client);
        var limited = UriComponentsBuilder.fromUri(start.url()).replaceQueryParam("scope", SCOPE).build(true).toUri();
        var session = new MockHttpSession();
        var approved = approve(new Start(limited, start.verifier()), session);
        String code = query(authorize(approved, session), "code");
        mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type", "authorization_code").param("client_id", client).param("code", code)
                .param("redirect_uri", CALLBACK).param("code_verifier", start.verifier()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.scope").value(SCOPE))
                .andExpect(jsonPath("$.access_token").exists()).andExpect(jsonPath("$.refresh_token").doesNotExist());
    }

    @Test
    @DisplayName("갱신할 때 작업 범위만 요청해도 토큰이 교체되고 승인 밖의 범위는 거절한다")
    void rotatesWithNarrowerScope() throws Exception {
        var grant = connect(users.create(), SCOPE, "schedule.add");
        var tokens = body(mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type", "refresh_token").param("client_id", grant.client())
                .param("refresh_token", grant.refresh()).param("scope", SCOPE))
                .andExpect(status().isOk()).andReturn());
        assertEquals(SCOPE, tokens.get("scope").asString());
        assertEquals(400, refresh(grant.client(), grant.refresh()).getResponse().getStatus());
        var rotated = tokens.get("refresh_token").asString();
        mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type", "refresh_token").param("client_id", grant.client())
                .param("refresh_token", rotated).param("scope", "postings.add"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("invalid_scope"));
        assertEquals(200, refresh(grant.client(), rotated).getResponse().getStatus());
    }

    @Test
    @DisplayName("공개 클라이언트는 승인한 범위의 토큰을 받고 한 번만 갱신한다")
    void grantsAndRotates() throws Exception {
        String client = register();
        var start = start(client);
        var session = new MockHttpSession();
        URI approved = approve(start, session);
        String code = query(authorize(approved, session), "code");
        assertTrue(code != null && !code.isBlank());
        var tokens = body(mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type","authorization_code").param("client_id",client).param("code",code)
                .param("redirect_uri",CALLBACK).param("code_verifier",start.verifier()))
                .andExpect(status().isOk()).andReturn());
        assertEquals(Set.of(SCOPE, "offline_access"), Set.of(tokens.get("scope").asString().split(" ")));
        assertTrue(tokens.hasNonNull("access_token") && tokens.hasNonNull("refresh_token"));
        var old = tokens.get("refresh_token").asString();
        var wrongClient = refresh(register(), old);
        assertEquals("invalid_grant", body(wrongClient).get("error").asString());
        MvcResult rotated;
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var gate = new java.util.concurrent.CountDownLatch(1);
            java.util.concurrent.Callable<MvcResult> attempt = () -> { gate.await(); return refresh(client, old); };
            var first = pool.submit(attempt);
            var second = pool.submit(attempt);
            gate.countDown();
            var a = first.get();
            var b = second.get();
            assertEquals(Set.of(200, 400), Set.of(a.getResponse().getStatus(), b.getResponse().getStatus()));
            rotated = a.getResponse().getStatus() == 200 ? a : b;
        }
        assertEquals(200, rotated.getResponse().getStatus());
        assertFalse(old.equals(body(rotated).get("refresh_token").asString()));
        var replay = refresh(client, old);
        assertEquals(400, replay.getResponse().getStatus());
        assertEquals("invalid_grant", body(replay).get("error").asString());
    }

    @Test
    @DisplayName("승인한 앱과 범위를 대조하고 맞는 인가 요청에 한 번만 코드를 준다")
    void bindsApproval() throws Exception {
        String client = register();
        var start = start(client);
        var session = new MockHttpSession();
        var location = mvc.perform(get(start.url())).andExpect(status().is3xxRedirection()).andReturn()
                .getResponse().getRedirectedUrl();
        assertTrue(location.contains("#/connect?continue="));
        URI approved = approve(start, session);
        URI otherClient = URI.create(approved.toString().replace(client, register()));
        assertEquals("access_denied", query(authorize(otherClient, session), "error"));
        URI wider = UriComponentsBuilder.fromUri(approved).replaceQueryParam("scope", SCOPE+"%20postings.add%20offline_access").build(true).toUri();
        assertEquals("access_denied", query(authorize(wider, session), "error"));
        assertNotNull(query(authorize(approved, session), "code"));
        assertEquals("access_denied", query(authorize(approved, session), "error"));
    }

    @Test
    @DisplayName("한 브라우저에서 승인한 뒤 새 연결을 시작하면 연결 화면으로 돌아간다")
    void startsAnotherConnectionInSameBrowser() throws Exception {
        var client = register();
        var session = new MockHttpSession();
        var approved = approve(start(client), session);
        assertNotNull(query(authorize(approved, session), "code"));
        assertTrue(authorize(start(client).url(), session).contains("#/connect?continue="));
    }

    @Test
    @DisplayName("등록 주소 모두를 검사하고 웹 로그인 없이는 승인을 생성하지 않는다")
    void rejectsInvalidRequests() throws Exception {
        mvc.perform(post("/oauth2/register").contentType("application/json").content(json.writeValueAsBytes(Map.of(
                "redirect_uris", List.of(CALLBACK,"https://example.org/cb"), "token_endpoint_auth_method","none"))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("invalid_redirect_uri"));
        mvc.perform(post("/api/mcp/approvals").contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("인가 메타데이터에 등록 주소와 오프라인 접근과 S256이 있다")
    void discovery() throws Exception {
        var metadata = body(mvc.perform(get("/.well-known/oauth-authorization-server")).andExpect(status().isOk()).andReturn());
        assertEquals(ISSUER+"/oauth2/register", metadata.get("registration_endpoint").asString());
        assertTrue(metadata.get("scopes_supported").toString().contains("offline_access"));
        assertTrue(metadata.get("code_challenge_methods_supported").toString().contains("S256"));
        assertFalse(metadata.has("introspection_endpoint"));
        assertFalse(metadata.has("revocation_endpoint"));
    }

    @Test
    @DisplayName("앱 이름이 없으면 기본 이름과 실제 콜백 호스트를 보여 준다")
    void displaysClient() throws Exception {
        mvc.perform(get("/api/mcp/clients/{id}", register()).header("Authorization", users.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("이름 없는 앱"))
                .andExpect(jsonPath("$.redirectHost").value("claude.ai"));
    }

    @Test
    @DisplayName("등록 요청은 IP별로 한 시간에 스무 번까지 받는다")
    void limitsRegistration() throws Exception {
        var input = json.writeValueAsBytes(Map.of("redirect_uris", List.of(CALLBACK), "token_endpoint_auth_method","none"));
        for (int i = 0; i < 21; i++) {
            mvc.perform(post("/oauth2/register").with(r -> { r.setRemoteAddr("192.0.2.42"); return r; })
                            .contentType("application/json").content(input))
                    .andExpect(status().is(i < 20 ? 201 : 429));
        }
    }

}
