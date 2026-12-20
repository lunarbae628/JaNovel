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
class DeviceAccessTests extends DeviceFlowSupport {
    @Test
    @DisplayName("기기 토큰으로 MCP와 웹 API를 호출할 수 없다")
    void rejectsDeviceOnOtherRoutes() throws Exception {
        String token = "Bearer " + connect(users.create()).access();
        mvc.perform(post("/mcp").header("Authorization", token)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/applications").header("Authorization", token)).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("MCP 토큰과 웹 로그인으로 기기 요청을 가져갈 수 없다")
    void onlyDeviceTokens() throws Exception {
        var token = connectClient(register(), users.create(), SCOPE);
        for (var bearer : new String[]{"Bearer " + token.access(), users.bearer()}) {
            mvc.perform(get(REQUESTS).header("Authorization", bearer)).andExpect(status().isUnauthorized())
                    .andExpect(header().string("WWW-Authenticate", "Bearer"));
        }
    }

    @Test
    @DisplayName("내 연결 목록에는 폴링을 시작하지 않은 Codex가 오프라인으로 나온다")
    void listsConnections() throws Exception {
        long user = users.create();
        connect(user);
        mvc.perform(get(CONNECTIONS).header("Authorization", users.bearerFor(user)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].agent").value("codex")).andExpect(jsonPath("$[0].name").value("Codex"))
                .andExpect(jsonPath("$[0].online").value(false)).andExpect(jsonPath("$[0].connectedAt").exists());
    }

    @Test
    @DisplayName("화면이 폴링 유효 시간에 맞춰 다시 확인할 수 있도록 남은 밀리초를 반환한다")
    void reportsTimeToRefresh() throws Exception {
        long user = users.create();
        connected(user);
        jdbc.sql("UPDATE device_connections SET last_polled_at = now() - interval '30 seconds' WHERE user_id = ?")
                .param(user).update();
        var view = body(mvc.perform(get(CONNECTIONS).header("Authorization", users.bearerFor(user)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].online").value(true)).andReturn());
        assertThat(view.at("/0/onlineForMs").asLong()).isBetween(1L, 5000L);
    }

    @Test
    @DisplayName("연결을 끊으면 기기의 액세스와 갱신 토큰이 모두 거절된다")
    void disconnectsBothTokens() throws Exception {
        long user = users.create();
        var device = connect(user);
        mvc.perform(delete(CONNECTIONS + "/codex").header("Authorization", users.bearerFor(user)))
                .andExpect(status().isNoContent());
        mvc.perform(get(REQUESTS).header("Authorization", "Bearer " + device.access())).andExpect(status().isUnauthorized());
        assertThat(body(refresh(CLIENT, device.refresh())).get("error").asString()).isEqualTo("invalid_grant");
        mvc.perform(get(CONNECTIONS).header("Authorization", users.bearerFor(user))).andExpect(content().json("[]"));
    }

    @Test
    @DisplayName("같은 AI라도 다른 사용자의 연결은 끊지 않는다")
    void disconnectIsPerUser() throws Exception {
        long user = users.create();
        connect(user);
        mvc.perform(delete(CONNECTIONS + "/codex").header("Authorization", users.bearer())).andExpect(status().isNoContent());
        mvc.perform(get(CONNECTIONS).header("Authorization", users.bearerFor(user))).andExpect(jsonPath("$[0].agent").value("codex"));
    }
}
