package com.janovel.domain.device.auth;

import com.janovel.domain.device.auth.DeviceApprovalController.DeviceApprovalView;
import com.janovel.global.exception.CustomException;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2UserCode;
import org.springframework.security.oauth2.server.authorization.InMemoryOAuth2AuthorizationConsentService;
import org.springframework.security.oauth2.server.authorization.OAuth2Authorization;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2DeviceVerificationAuthenticationProvider;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2DeviceVerificationAuthenticationToken;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static com.janovel.domain.device.exception.DeviceErrorCode.DEVICE_CODE_NOT_FOUND;

@Service
@ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "true")
public class DeviceApprovals {
    private final JdbcClient jdbc;
    private final OAuth2AuthorizationService authorizations;
    private final OAuth2DeviceVerificationAuthenticationProvider verifier;

    DeviceApprovals(JdbcClient jdbc, RegisteredClientRepository clients, OAuth2AuthorizationService authorizations) {
        this.jdbc = jdbc;
        this.authorizations = authorizations;
        verifier = new OAuth2DeviceVerificationAuthenticationProvider(clients, authorizations,
                new InMemoryOAuth2AuthorizationConsentService());
        verifier.setAuthorizationConsentRequired(context -> false);
    }

    DeviceApprovalView view(String code) {
        var grant = pending(normalize(code));
        String agent = grant.getAttribute(DeviceClient.AGENT_ATTRIBUTE);
        var expires = grant.getToken(OAuth2UserCode.class).getToken().getExpiresAt();
        return new DeviceApprovalView(agent, DeviceClient.name(agent), expires.atOffset(ZoneOffset.UTC));
    }

    @Transactional
    public void approve(long userId, String userCode) {
        String code = normalize(userCode);
        // 같은 코드를 두 계정이 동시에 승인하거나 토큰을 교환하는 동안에는 한 쪽만 진행한다.
        jdbc.sql("SELECT id FROM oauth2_authorization WHERE user_code_value = ? FOR UPDATE")
                .param(code).query(String.class).optional().orElseThrow(() -> new CustomException(DEVICE_CODE_NOT_FOUND));
        var grant = pending(code);
        String agent = grant.getAttribute(DeviceClient.AGENT_ATTRIBUTE);
        disconnect(userId, agent);
        var principal = UsernamePasswordAuthenticationToken.authenticated(Long.toString(userId), null, List.of());
        try {
            verifier.authenticate(new OAuth2DeviceVerificationAuthenticationToken(principal, code, Map.of()));
        } catch (OAuth2AuthenticationException e) {
            throw new CustomException(DEVICE_CODE_NOT_FOUND, e);
        }
        jdbc.sql("INSERT INTO device_connections(authorization_id, user_id, agent) VALUES (?, ?, ?)")
                .params(grant.getId(), userId, agent).update();
    }

    @Transactional
    public void disconnect(long userId, String agent) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")
                .param("device:" + userId + ":" + agent).query((rs, row) -> 1).single();
        jdbc.sql("""
                DELETE FROM oauth2_authorization a USING device_connections d
                WHERE a.id = d.authorization_id AND d.user_id = ? AND d.agent = ?
                """).params(userId, agent).update();
        jdbc.sql("DELETE FROM device_requests WHERE user_id = ? AND agent = ?").params(userId, agent).update();
    }

    private static String normalize(String code) {
        String raw = code.replaceAll("[\\s-]", "");
        if (!raw.matches("[a-zA-Z]{8}")) throw new CustomException(DEVICE_CODE_NOT_FOUND);
        return (raw.substring(0, 4) + "-" + raw.substring(4)).toUpperCase(Locale.ROOT);
    }

    private OAuth2Authorization pending(String code) {
        var grant = authorizations.findByToken(code, new OAuth2TokenType("user_code"));
        if (grant == null || !DeviceClient.CLIENT_ID.equals(grant.getRegisteredClientId())
                || grant.getAttribute(DeviceClient.AGENT_ATTRIBUTE) == null || !grant.getToken(OAuth2UserCode.class).isActive()) {
            throw new CustomException(DEVICE_CODE_NOT_FOUND);
        }
        return grant;
    }

    @Scheduled(fixedDelayString = "PT1M")
    void removeExpired() {
        jdbc.sql("""
                DELETE FROM oauth2_authorization WHERE registered_client_id = ?
                  AND device_code_expires_at < now() AND (refresh_token_expires_at IS NULL OR refresh_token_expires_at < now())
                """).param(DeviceClient.CLIENT_ID).update();
    }
}
