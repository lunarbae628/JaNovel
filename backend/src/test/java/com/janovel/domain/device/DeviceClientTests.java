package com.janovel.domain.device;

import com.janovel.domain.device.auth.DeviceClient;
import com.janovel.domain.mcp.auth.McpProperties;
import java.time.Duration;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import static org.mockito.Mockito.*;
import static org.assertj.core.api.Assertions.*;

class DeviceClientTests {
    @Test
    @DisplayName("다른 슬롯이 등록을 먼저 끝내면 중복 검증 예외를 허용하되 다른 등록 오류는 전파한다")
    void concurrentStartup() {
        var clients = mock(RegisteredClientRepository.class);
        var props = new McpProperties("http://localhost", Set.of(), Duration.ofHours(1), Duration.ofDays(30));
        var startup = new DeviceClient(clients, props);
        doAnswer(call -> {
            RegisteredClient other = call.getArgument(0);
            when(clients.findByClientId(DeviceClient.CLIENT_ID)).thenReturn(other);
            throw new IllegalArgumentException("already exists");
        }).when(clients).save(any());
        assertThatNoException().isThrownBy(() -> startup.run(null));
        reset(clients);
        doThrow(new IllegalArgumentException("invalid")).when(clients).save(any());
        assertThatIllegalArgumentException().isThrownBy(() -> startup.run(null));
    }
}
