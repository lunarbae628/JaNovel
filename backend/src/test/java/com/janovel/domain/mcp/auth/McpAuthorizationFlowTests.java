package com.janovel.domain.mcp.auth;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpAuthorizationFlowTests {
    private static final String CALLBACK = "https://claude.ai/api/mcp/auth_callback";
    private static final String SCOPE = "experiences.import";
    private static final String ISSUER = "http://localhost:5173";
    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JsonMapper json;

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

    private String register() throws Exception {
        return body(mvc.perform(post("/oauth2/register").contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("redirect_uris", List.of(CALLBACK),
                        "token_endpoint_auth_method","none", "grant_types",List.of("authorization_code","refresh_token")))))
                .andExpect(status().isCreated()).andReturn()).get("client_id").asString();
    }

    private record Start(URI url, String verifier) {}
    private Start start(String client) throws Exception {
        String verifier = UUID.randomUUID().toString()+UUID.randomUUID();
        String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
        var url = UriComponentsBuilder.fromUriString(ISSUER+"/oauth2/authorize").queryParam("client_id",client)
                .queryParam("redirect_uri",CALLBACK).queryParam("response_type","code").queryParam("state",UUID.randomUUID())
                .queryParam("code_challenge",challenge).queryParam("code_challenge_method","S256")
                .queryParam("scope", SCOPE+" postings.add offline_access").build().encode().toUri();
        return new Start(url, verifier);
    }

    private URI approve(Start start, MockHttpSession session) throws Exception {
        return URI.create(body(mvc.perform(post("/api/mcp/approvals").session(session).header("Authorization",users.bearer())
                .contentType("application/json").content(json.writeValueAsBytes(Map.of("authorizeUrl",start.url(),"scopes",List.of(SCOPE)))))
                .andExpect(status().isOk()).andReturn()).get("authorizeUrl").asString());
    }

    private String authorize(URI uri, MockHttpSession session) throws Exception {
        return mvc.perform(get(uri).session(session)).andExpect(status().is3xxRedirection())
                .andReturn().getResponse().getRedirectedUrl();
    }

    private String query(String url, String name) {
        return UriComponentsBuilder.fromUriString(url).build().getQueryParams().getFirst(name);
    }

    private MvcResult refresh(String client, String token) throws Exception {
        return mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type","refresh_token").param("client_id",client).param("refresh_token",token)).andReturn();
    }

    private JsonNode body(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsByteArray());
    }
}
