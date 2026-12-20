package com.janovel.domain.device;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class DeviceAuthorizationFlowTests extends DeviceFlowSupport {
    @Test
    @DisplayName("웹에서 기기 코드를 승인해야 기기 전용 토큰과 갱신 토큰이 발급된다")
    void approvedDeviceReceivesTokens() throws Exception {
        var device = startDevice();
        var code = device.get("user_code").asString();
        var secret = device.get("device_code").asString();
        assertThat(code).matches("[B-Z]{4}-[B-Z]{4}");
        assertThat(device.get("verification_uri").asString()).isEqualTo(ISSUER + "/device");
        assertThat(device.get("verification_uri_complete").asString()).isEqualTo(ISSUER + "/device?user_code=" + code);
        exchange(secret).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("authorization_pending"));
        long user = users.create();
        var bearer = users.bearerFor(user);
        mvc.perform(get(APPROVALS + "/" + code).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.agent").value("codex"))
                .andExpect(jsonPath("$.name").value("Codex")).andExpect(jsonPath("$.expiresAt").exists());
        approve(code, bearer);
        var tokens = body(exchange(secret).andExpect(status().isOk()).andExpect(jsonPath("$.refresh_token").isNotEmpty()).andReturn());
        assertThat(tokens.get("scope").asString().split(" ")).containsExactlyInAnyOrder("device.chat", "offline_access");
        assertThat(connections(user)).isOne();
        exchange(secret).andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("사용자 코드는 대소문자와 공백, 하이픈을 가리지 않는다")
    void normalizesCode() throws Exception {
        var code = startCode().toLowerCase();
        mvc.perform(get(APPROVALS + "/{code}", code.replace('-', ' ')).header("Authorization", users.bearer()))
                .andExpect(status().isOk());
        approve(code.replace("-", ""), users.bearer());
    }

    @Test
    @DisplayName("지원하지 않거나 비어 있는 AI 종류는 거절한다")
    void rejectsOtherAgent() throws Exception {
        for (String agent : new String[]{"claude", null}) {
            authorizeDevice(CLIENT, agent).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("invalid_request"));
        }
    }

    @Test
    @DisplayName("같은 AI로 다시 승인하면 이전 연결의 갱신 토큰을 폐기한다")
    void replacesConnection() throws Exception {
        long user = users.create();
        var old = connect(user);
        connect(user);
        assertThat(body(refresh(CLIENT, old.refresh())).get("error").asString()).isEqualTo("invalid_grant");
        assertThat(connections(user)).isOne();
    }

    @Test
    @DisplayName("기기 갱신 토큰을 회전하고 재사용을 거절한다")
    void rotatesRefresh() throws Exception {
        var first = connect(users.create());
        var next = body(refresh(CLIENT, first.refresh()));
        assertThat(next.get("refresh_token").asString()).isNotBlank().isNotEqualTo(first.refresh());
        assertThat(body(refresh(CLIENT, first.refresh())).get("error").asString()).isEqualTo("invalid_grant");
    }

    @Test
    @DisplayName("사용했거나 없는 코드는 승인할 수 없고 기존 연결을 보존한다")
    void oneTimeCode() throws Exception {
        var code = startCode();
        var bearer = users.bearer();
        approve(code, bearer);
        approval(code, users.bearer()).andExpect(status().isNotFound());
        approval("BBBB-CCCC", bearer).andExpect(status().isNotFound());
        mvc.perform(get(APPROVALS + "/" + code).header("Authorization", bearer)).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("웹 로그인 없이 기기 코드를 승인할 수 없다")
    void needsLogin() throws Exception {
        mvc.perform(post(APPROVALS).contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("기기 연결은 MCP 연결 목록과 해제 대상에서 제외한다")
    void excludesDeviceFromMcp() throws Exception {
        long user = users.create();
        connect(user);
        mvc.perform(get("/api/mcp/connections").header("Authorization", users.bearerFor(user)))
                .andExpect(status().isOk()).andExpect(content().json("[]"));
        mvc.perform(delete("/api/mcp/connections/" + CLIENT).header("Authorization", users.bearerFor(user)))
                .andExpect(status().isNoContent());
        assertThat(connections(user)).isOne();
    }

    @Test
    @DisplayName("등록된 전용 공개 클라이언트에만 기기 코드를 발급한다")
    void rejectsUnknownClient() throws Exception {
        authorizeDevice("unknown", "codex").andExpect(status().isUnauthorized()).andExpect(jsonPath("$.error").value("invalid_client"));
    }

    @Test
    @DisplayName("승인 코드 조회와 승인을 합쳐 1분에 10회로 제한한다")
    void limitsApproval() throws Exception {
        var bearer = users.bearer();
        for (int i = 0; i < 10; i++) {
            mvc.perform(get(APPROVALS + "/UNKNOWN").header("Authorization", bearer)).andExpect(status().isNotFound());
        }
        approval("MISSING", bearer).andExpect(status().isTooManyRequests());
    }

    private int connections(long user) {
        return jdbc.sql("SELECT count(*) FROM device_connections WHERE user_id = ?").param(user).query(Integer.class).single();
    }
}
