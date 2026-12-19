package com.janovel.domain.mcp.auth;

import com.janovel.TestUsers;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

public abstract class McpFlowSupport {
    protected static final String CALLBACK = "https://claude.ai/api/mcp/auth_callback";
    protected static final String SCOPE = "experiences.import";
    protected static final String ISSUER = "http://localhost:5173";
    @Autowired protected MockMvc mvc;
    @Autowired protected TestUsers users;
    @Autowired protected JsonMapper json;

    protected String register() throws Exception {
        return register(CALLBACK);
    }

    protected String register(String callback) throws Exception {
        return body(mvc.perform(post("/oauth2/register")
                .with(request -> { request.setRemoteAddr(UUID.randomUUID().toString()); return request; })
                .contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("redirect_uris", List.of(callback),
                        "token_endpoint_auth_method","none", "grant_types",List.of("authorization_code","refresh_token")))))
                .andExpect(status().isCreated()).andReturn()).get("client_id").asString();
    }

    protected record Start(URI url, String verifier) {}
    protected Start start(String client) throws Exception {
        return start(client, ISSUER, CALLBACK);
    }

    protected Start start(String client, String issuer, String callback) throws Exception {
        String verifier = UUID.randomUUID().toString()+UUID.randomUUID();
        String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
        var url = UriComponentsBuilder.fromUriString(issuer+"/oauth2/authorize").queryParam("client_id",client)
                .queryParam("redirect_uri",callback).queryParam("response_type","code").queryParam("state",UUID.randomUUID())
                .queryParam("code_challenge",challenge).queryParam("code_challenge_method","S256")
                .queryParam("scope", SCOPE+" postings.add schedule.add submissions.read interview.questions writing.manage submissions.change insights.write offline_access").build().encode().toUri();
        return new Start(url, verifier);
    }

    protected record Approval(URI url, Cookie cookie) {}

    protected Approval approve(Start start) throws Exception {
        return approve(start, users.bearer(), List.of(SCOPE));
    }

    protected Approval approve(Start start, String bearer, List<String> scopes) throws Exception {
        return approve(start, bearer, scopes, new MockHttpSession());
    }

    protected Approval approve(Start start, String bearer, List<String> scopes,
            MockHttpSession session, Cookie... previous) throws Exception {
        var request = post("/api/mcp/approvals").session(session).header("Authorization", bearer)
                .contentType("application/json").content(json.writeValueAsBytes(Map.of(
                        "authorizeUrl", start.url(), "scopes", scopes)));
        if (previous.length > 0) request.cookie(previous);
        var result = mvc.perform(request).andExpect(status().isOk()).andReturn();
        var cookie = result.getResponse().getCookie("__Host-janovel_mcp");
        assertNotNull(cookie);
        return new Approval(URI.create(body(result).get("authorizeUrl").asString()), cookie);
    }

    protected record Connection(String client, String access, String refresh) {}
    protected Connection connect(long user, String... scopes) throws Exception {
        return connectClient(register(), user, scopes);
    }

    protected Connection connectClient(String client, long user, String... scopes) throws Exception {
        var start = start(client);
        var approved = approve(start, users.bearerFor(user), List.of(scopes));
        String code = query(authorize(approved), "code");
        var tokens = body(mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type", "authorization_code").param("client_id", client).param("code", code)
                .param("redirect_uri", CALLBACK).param("code_verifier", start.verifier()))
                .andExpect(status().isOk()).andReturn());
        return new Connection(client, tokens.get("access_token").asString(), tokens.get("refresh_token").asString());
    }

    protected String authorize(Approval approval) throws Exception {
        return authorize(approval.url(), approval.cookie());
    }

    protected String authorize(URI uri, Cookie cookie) throws Exception {
        return mvc.perform(get(uri).cookie(cookie)).andExpect(status().is3xxRedirection())
                .andReturn().getResponse().getRedirectedUrl();
    }

    protected String query(String url, String name) {
        return UriComponentsBuilder.fromUriString(url).build().getQueryParams().getFirst(name);
    }

    protected MvcResult refresh(String client, String token) throws Exception {
        return mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type","refresh_token").param("client_id",client).param("refresh_token",token)).andReturn();
    }

    protected JsonNode body(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsByteArray());
    }
}
