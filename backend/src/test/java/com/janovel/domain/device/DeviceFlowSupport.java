package com.janovel.domain.device;

import com.janovel.domain.mcp.auth.McpFlowSupport;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

public abstract class DeviceFlowSupport extends McpFlowSupport {
    protected static final String CLIENT = "janovel-connect";
    protected static final String APPROVALS = "/api/device/approvals";
    protected static final String CONNECTIONS = "/api/device/connections";
    protected static final String REQUESTS = "/api/device/requests";
    @Autowired protected JdbcClient jdbc;

    protected record Connection(String access, String refresh) {}

    protected ResultActions authorizeDevice(String client, String agent) throws Exception {
        var request = post("/oauth2/device_authorization").contentType("application/x-www-form-urlencoded")
                .with(r -> { r.setRemoteAddr(UUID.randomUUID().toString()); return r; })
                .param("client_id", client).param("scope", "device.chat offline_access");
        if (agent != null) request.param("agent", agent);
        return mvc.perform(request);
    }

    protected JsonNode startDevice() throws Exception {
        return body(authorizeDevice(CLIENT, "codex").andExpect(status().isOk()).andReturn());
    }

    protected String startCode() throws Exception {
        return startDevice().get("user_code").asString();
    }

    protected ResultActions approval(String code, String bearer) throws Exception {
        return mvc.perform(post(APPROVALS).header("Authorization", bearer).contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("userCode", code))));
    }

    protected void approve(String code, String bearer) throws Exception {
        approval(code, bearer).andExpect(status().isNoContent());
    }

    protected ResultActions exchange(String deviceCode) throws Exception {
        return mvc.perform(post("/oauth2/token").contentType("application/x-www-form-urlencoded")
                .param("client_id", CLIENT).param("grant_type", "urn:ietf:params:oauth:grant-type:device_code")
                .param("device_code", deviceCode));
    }

    protected Connection connect(long userId) throws Exception {
        var device = startDevice();
        approve(device.get("user_code").asString(), users.bearerFor(userId));
        var result = body(exchange(device.get("device_code").asString()).andExpect(status().isOk()).andReturn());
        return new Connection(result.get("access_token").asString(), result.get("refresh_token").asString());
    }

    protected ResultActions poll(Connection token) throws Exception {
        return mvc.perform(get(REQUESTS).header("Authorization", "Bearer " + token.access()));
    }

    protected Connection connected(long user) throws Exception {
        var token = connect(user);
        jdbc.sql("UPDATE device_connections SET last_polled_at = now() WHERE user_id = ?").param(user).update();
        return token;
    }

    protected void waitOnline(long user) {
        org.awaitility.Awaitility.await().pollInterval(java.time.Duration.ofMillis(20))
                .atMost(java.time.Duration.ofSeconds(2)).until(() -> jdbc.sql(
                        "SELECT last_polled_at IS NOT NULL FROM device_connections WHERE user_id = ?")
                        .param(user).query(Boolean.class).single());
    }

    protected int pending(long user) {
        return jdbc.sql("SELECT count(*) FROM device_requests WHERE user_id = ?").param(user).query(Integer.class).single();
    }

    protected void assertError(org.assertj.core.api.ThrowableAssert.ThrowingCallable action, String code) {
        org.assertj.core.api.Assertions.assertThatThrownBy(action)
                .isInstanceOfSatisfying(com.janovel.global.exception.CustomException.class,
                        e -> org.assertj.core.api.Assertions.assertThat(e.getErrorCode().getCode()).isEqualTo(code));
    }
}
