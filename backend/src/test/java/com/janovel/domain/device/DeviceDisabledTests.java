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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
@TestPropertySource(properties = "janovel.device.enabled=false")
class DeviceDisabledTests extends DeviceFlowSupport {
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
