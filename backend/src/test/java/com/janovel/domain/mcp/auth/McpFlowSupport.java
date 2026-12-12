package com.janovel.domain.mcp.auth;

import com.janovel.TestUsers;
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
        return body(mvc.perform(post("/oauth2/register")
                .with(request -> { request.setRemoteAddr(UUID.randomUUID().toString()); return request; })
                .contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("redirect_uris", List.of(CALLBACK),
                        "token_endpoint_auth_method","none", "grant_types",List.of("authorization_code","refresh_token")))))
                .andExpect(status().isCreated()).andReturn()).get("client_id").asString();
    }

    protected record Start(URI url, String verifier) {}
    protected Start start(String client) throws Exception {
        String verifier = UUID.randomUUID().toString()+UUID.randomUUID();
        String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
        var url = UriComponentsBuilder.fromUriString(ISSUER+"/oauth2/authorize").queryParam("client_id",client)
                .queryParam("redirect_uri",CALLBACK).queryParam("response_type","code").queryParam("state",UUID.randomUUID())
                .queryParam("code_challenge",challenge).queryParam("code_challenge_method","S256")
                .queryParam("scope", SCOPE+" postings.add schedule.add offline_access").build().encode().toUri();
        return new Start(url, verifier);
    }

    protected URI approve(Start start, MockHttpSession session) throws Exception {
        return approve(start, session, users.bearer(), List.of(SCOPE));
    }

    protected URI approve(Start start, MockHttpSession session, String bearer, List<String> scopes) throws Exception {
        return URI.create(body(mvc.perform(post("/api/mcp/approvals").session(session).header("Authorization",bearer)
                .contentType("application/json").content(json.writeValueAsBytes(Map.of("authorizeUrl",start.url(),"scopes",scopes))))
                .andExpect(status().isOk()).andReturn()).get("authorizeUrl").asString());
    }

    protected record Connection(String client, String access, String refresh) {}
    protected Connection connect(long user, String... scopes) throws Exception {
        return connectClient(register(), user, scopes);
    }

    protected Connection connectClient(String client, long user, String... scopes) throws Exception {
        var start = start(client);
        var session = new MockHttpSession();
        URI approved = approve(start, session, users.bearerFor(user), List.of(scopes));
        String code = query(authorize(approved, session), "code");
        var tokens = body(mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type", "authorization_code").param("client_id", client).param("code", code)
                .param("redirect_uri", CALLBACK).param("code_verifier", start.verifier()))
                .andExpect(status().isOk()).andReturn());
        return new Connection(client, tokens.get("access_token").asString(), tokens.get("refresh_token").asString());
    }

    protected String authorize(URI uri, MockHttpSession session) throws Exception {
        return mvc.perform(get(uri).session(session)).andExpect(status().is3xxRedirection())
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
