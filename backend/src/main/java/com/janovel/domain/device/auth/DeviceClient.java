package com.janovel.domain.device.auth;

import com.janovel.domain.mcp.auth.McpProperties;
import com.janovel.domain.mcp.auth.McpScopes;
import java.time.Duration;
import java.util.Set;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import org.springframework.security.oauth2.server.authorization.settings.ClientSettings;
import org.springframework.security.oauth2.server.authorization.settings.OAuth2TokenFormat;
import org.springframework.security.oauth2.server.authorization.settings.TokenSettings;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "true")
public record DeviceClient(RegisteredClientRepository clients, McpProperties properties) implements ApplicationRunner {
    public static final String CLIENT_ID = "janovel-connect";
    public static final String SCOPE = "device.chat";
    public static final String AGENT_ATTRIBUTE = "janovel.agent";
    public static final Set<String> AGENTS = Set.of("codex");

    public static String name(String agent) {
        return "codex".equals(agent) ? "Codex" : agent;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (clients.findByClientId(CLIENT_ID) != null) return;
        var client = RegisteredClient.withId(CLIENT_ID).clientId(CLIENT_ID).clientName("JaNovel 연결 프로그램")
                .clientAuthenticationMethod(ClientAuthenticationMethod.NONE)
                .authorizationGrantType(AuthorizationGrantType.DEVICE_CODE)
                .authorizationGrantType(AuthorizationGrantType.REFRESH_TOKEN)
                .scope(SCOPE).scope(McpScopes.OFFLINE_ACCESS)
                .clientSettings(ClientSettings.builder().requireProofKey(false).build())
                .tokenSettings(TokenSettings.builder().accessTokenFormat(OAuth2TokenFormat.REFERENCE)
                        .accessTokenTimeToLive(properties.accessTokenTtl()).refreshTokenTimeToLive(properties.refreshTokenTtl())
                        .deviceCodeTimeToLive(Duration.ofMinutes(10)).reuseRefreshTokens(false).build()).build();
        try {
            clients.save(client);
        } catch (DuplicateKeyException | IllegalArgumentException concurrentStartup) {
            // 저장소가 INSERT 전에 중복을 발견한 경우에도 같은 클라이언트인지 재확인한다.
            var other = clients.findByClientId(CLIENT_ID);
            if (other == null || !CLIENT_ID.equals(other.getId())
                    || !client.getClientAuthenticationMethods().equals(other.getClientAuthenticationMethods())
                    || !client.getAuthorizationGrantTypes().equals(other.getAuthorizationGrantTypes())
                    || !client.getScopes().equals(other.getScopes())
                    || !client.getTokenSettings().equals(other.getTokenSettings())) throw concurrentStartup;
        }
    }
}
