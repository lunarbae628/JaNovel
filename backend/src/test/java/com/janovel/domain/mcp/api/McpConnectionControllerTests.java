package com.janovel.domain.mcp.api;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.mcp.auth.McpFlowSupport;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.ResultActions;

import static org.junit.jupiter.api.Assertions.assertEquals;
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
