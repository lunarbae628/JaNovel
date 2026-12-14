package com.janovel.domain.mcp.auth;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.web.util.UriComponentsBuilder;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = "janovel.mcp.public-url=https://api.ja.example")
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpIssuerTests extends McpFlowSupport {
    private static final String API = "https://api.ja.example";
    private static final String CHATGPT = "https://chatgpt.com/connector_platform_oauth_redirect";

    @Test
    @DisplayName("ChatGPT가 고정 콜백을 선택할 수 있도록 두 메타데이터의 발급자가 일치하고 발급자 식별을 알린다")
    void advertisesIssuer() throws Exception {
        mvc.perform(get("/.well-known/oauth-protected-resource/mcp"))
                .andExpect(jsonPath("$.authorization_servers[0]").value(API));
        mvc.perform(get("/.well-known/oauth-authorization-server"))
                .andExpect(jsonPath("$.issuer").value(API))
                .andExpect(jsonPath("$.authorization_response_iss_parameter_supported").value(true));
    }

    @Test
    @DisplayName("ChatGPT 승인 성공과 같은 승인 재사용 거절 모두 발급자를 한 번만 돌려준다")
    void callbackIssuer() throws Exception {
        var start = start(register(CHATGPT), API, CHATGPT);
        var approved = approve(start);
        String success = authorize(approved);
        assertNotNull(query(success, "code"));
        checkIssuer(success);
        String failure = authorize(approved);
        assertEquals("access_denied", query(failure, "error"));
        checkIssuer(failure);
    }

    @Test
    @DisplayName("사전 검증 오류도 발급자를 보내고 등록되지 않은 콜백으로는 이동하지 않는다")
    void prevalidation() throws Exception {
        var start = start(register(CHATGPT), API, CHATGPT);
        var invalid = UriComponentsBuilder.fromUri(start.url()).replaceQueryParam("scope", "other").build(true).toUri();
        String failure = mvc.perform(get(invalid)).andExpect(status().is3xxRedirection())
                .andReturn().getResponse().getRedirectedUrl();
        assertEquals("invalid_scope", query(failure, "error"));
        checkIssuer(failure);
        var other = UriComponentsBuilder.fromUri(start.url()).replaceQueryParam("redirect_uri", CALLBACK).build(true).toUri();
        mvc.perform(get(other)).andExpect(status().isBadRequest()).andExpect(header().doesNotExist("Location"));
    }

    @Test
    @DisplayName("임의의 ChatGPT 콜백 ID는 등록하지 않는다")
    void rejectsUnknownCallback() throws Exception {
        mvc.perform(post("/oauth2/register").contentType("application/json").content(json.writeValueAsBytes(Map.of(
                "redirect_uris", List.of("https://chatgpt.com/connector/oauth/test-id"), "token_endpoint_auth_method","none"))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("invalid_redirect_uri"));
    }

    private void checkIssuer(String location) {
        assertTrue(location.startsWith(CHATGPT + "?"));
        var params = UriComponentsBuilder.fromUriString(location).build(true).getQueryParams();
        assertEquals(List.of("https%3A%2F%2Fapi.ja.example"), params.get("iss"));
    }
}
