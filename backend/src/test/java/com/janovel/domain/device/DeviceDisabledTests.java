package com.janovel.domain.device;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpHeaders.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
@TestPropertySource(properties = "janovel.device.enabled=false")
class DeviceDisabledTests extends DeviceFlowSupport {
    @Test
    @DisplayName("기기를 꺼도 허용한 웹 출처는 목록 조회 사전 요청을 통과하고 404를 읽는다")
    void frontendCanReadDisabledStatus() throws Exception {
        mvc.perform(options(CONNECTIONS).header(ORIGIN, ISSUER)
                        .header(ACCESS_CONTROL_REQUEST_METHOD, "GET")
                        .header(ACCESS_CONTROL_REQUEST_HEADERS, "authorization"))
                .andExpect(status().isOk())
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_ORIGIN, ISSUER))
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"));
        mvc.perform(get(CONNECTIONS).header(ORIGIN, ISSUER).header(AUTHORIZATION, users.bearer()))
                .andExpect(status().isNotFound())
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_ORIGIN, ISSUER))
                .andExpect(header().string(ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"));
    }

    @Test
    @DisplayName("기기를 꺼도 허용하지 않은 출처에는 목록 조회 권한을 주지 않는다")
    void otherOriginsCannotReadDeviceStatus() throws Exception {
        mvc.perform(options(CONNECTIONS).header(ORIGIN, "https://preview.example")
                        .header(ACCESS_CONTROL_REQUEST_METHOD, "GET"))
                .andExpect(status().is4xxClientError())
                .andExpect(header().doesNotExist(ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    @Test
    @DisplayName("기능을 끄면 기기 경로와 클라이언트가 없고 MCP는 정상 작동한다")
    void disabled() throws Exception {
        authorizeDevice(CLIENT, "codex").andExpect(status().isNotFound());
        for (String path : new String[]{APPROVALS + "/ABCD-EFGH", CONNECTIONS, REQUESTS}) {
            mvc.perform(get(path)).andExpect(status().isNotFound());
        }
        assertThat(jdbc.sql("SELECT count(*) FROM oauth2_registered_client WHERE client_id = ?")
                .param(CLIENT).query(Integer.class).single()).isZero();
        mvc.perform(post("/api/questions/1/chat").header("Authorization", users.bearer()).contentType("application/json")
                .content("""
                        {"clientId":"a","kind":"chat","text":"테스트","responder":"codex"}
                        """)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        assertThat(connectClient(register(), users.create(), SCOPE).access()).isNotBlank();
    }
}
