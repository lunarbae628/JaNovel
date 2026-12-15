package com.janovel.domain.mcp.api;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.mcp.auth.McpFlowSupport;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.ResultActions;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpConnectionControllerTests extends McpFlowSupport {
    private static final String CONNECTIONS = "/api/mcp/connections";

    private ResultActions tools(String access) throws Exception {
        return mvc.perform(post("/mcp").header("Host", "localhost").header("Authorization", "Bearer " + access)
                .accept("application/json", "text/event-stream").contentType("application/json")
                .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\",\"params\":{}}"));
    }

    @Test
    @DisplayName("같은 앱에 따로 허용한 작업과 한 번에 허용한 작업을 구별하고 다른 회원의 승인은 제외한다")
    void groupsByApproval() throws Exception {
        long user = users.create();
        String client = register();
        connectClient(client, user, "submissions.read");
        connectClient(client, user, "interview.questions");
        connectClient(client, users.create(), "submissions.read", "interview.questions");
        var list = get(CONNECTIONS).header("Authorization", users.bearerFor(user));
        mvc.perform(list).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].scopeSets.length()").value(2))
                .andExpect(jsonPath("$[0].scopeSets[*].length()").value(org.hamcrest.Matchers.contains(1, 1)));
        connectClient(client, user, "interview.questions", "submissions.change");
        mvc.perform(list).andExpect(jsonPath("$[0].scopeSets.length()").value(3))
                .andExpect(jsonPath("$[0].scopeSets[*].length()").value(org.hamcrest.Matchers.containsInAnyOrder(1, 1, 2)));
    }

    @Test
    @DisplayName("다른 세션에서 연결을 끊으면 직전에 승인한 요청은 코드를 받지 못하고 새 승인은 가능하다")
    void disconnectCancelsPendingApproval() throws Exception {
        long user = users.create();
        var client = register();
        connectClient(client, user, SCOPE);
        var pending = approve(start(client), users.bearerFor(user), List.of(SCOPE));
        var unaffected = approve(start(client), users.bearer(), List.of(SCOPE));
        var expired = new MockHttpSession();
        approve(start(client), users.bearerFor(user), List.of(SCOPE), expired);
        expired.invalidate();
        mvc.perform(delete(CONNECTIONS + "/{clientId}", client).header("Authorization", users.bearerFor(user)))
                .andExpect(status().isNoContent());
        var result = authorize(pending);
        assertEquals("access_denied", query(result, "error"));
        assertTrue(query(result, "code") == null);
        assertTrue(query(authorize(unaffected), "code") != null);
        connectClient(client, user, SCOPE);
    }

    @Test
    @DisplayName("인가 코드 재사용으로 두 토큰이 폐기된 앱은 연결 목록에 남지 않는다")
    void hidesInvalidatedConnection() throws Exception {
        long user = users.create();
        var client = register();
        var start = start(client);
        var approved = approve(start, users.bearerFor(user), List.of(SCOPE));
        var code = query(authorize(approved), "code");
        var exchange = post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("grant_type", "authorization_code").param("client_id", client).param("code", code)
                .param("redirect_uri", CALLBACK).param("code_verifier", start.verifier());
        var tokens = body(mvc.perform(exchange).andExpect(status().isOk()).andReturn());
        var list = get(CONNECTIONS).header("Authorization", users.bearerFor(user));
        mvc.perform(list).andExpect(jsonPath("$.length()").value(1));
        mvc.perform(exchange).andExpect(status().isBadRequest());
        tools(tokens.get("access_token").asString()).andExpect(status().isUnauthorized());
        assertEquals(400, refresh(client, tokens.get("refresh_token").asString()).getResponse().getStatus());
        mvc.perform(list).andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    @DisplayName("같은 앱의 내 권한을 묶어 보여 주고 연결을 끊으면 내 토큰만 모두 만료된다")
    void revokesEveryOwnedGrant() throws Exception {
        long user = users.create(), other = users.create();
        String client = register();
        var first = connectClient(client, user, "schedule.add");
        var second = connectClient(client, user, "postings.add");
        var otherUser = connectClient(client, other, SCOPE);
        connect(other, "schedule.add");
        String bearer = users.bearerFor(user);
        mvc.perform(get(CONNECTIONS)).andExpect(status().isUnauthorized());
        mvc.perform(get(CONNECTIONS).header("Authorization", bearer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].clientId").value(client))
                .andExpect(jsonPath("$[0].name").value("이름 없는 앱")).andExpect(jsonPath("$[0].connectedAt").isString())
                .andExpect(jsonPath("$[0].scopes").value(org.hamcrest.Matchers.containsInAnyOrder("postings.add", "schedule.add")));
        mvc.perform(delete(CONNECTIONS + "/{clientId}", client).header("Authorization", bearer))
                .andExpect(status().isNoContent());
        for (var grant : java.util.List.of(first, second)) {
            tools(grant.access()).andExpect(status().isUnauthorized());
            var response = refresh(client, grant.refresh());
            assertEquals(400, response.getResponse().getStatus());
            assertEquals("invalid_grant", body(response).path("error").asString());
        }
        mvc.perform(get(CONNECTIONS).header("Authorization", bearer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        tools(otherUser.access()).andExpect(status().isOk());
        assertEquals(200, refresh(client, otherUser.refresh()).getResponse().getStatus());
    }
}
