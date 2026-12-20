package com.janovel.domain.device.auth;

import com.janovel.domain.mcp.auth.McpScopes;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.authentication.AuthenticationProvider;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.server.authorization.OAuth2Authorization;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientAuthenticationToken;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2DeviceAuthorizationRequestAuthenticationToken;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;

public record DeviceGrant(RegisteredClientRepository clients, OAuth2AuthorizationService authorizations)
        implements AuthenticationProvider {
    public static final PathPatternRequestMatcher AUTHORIZE = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/oauth2/device_authorization");
    private static final PathPatternRequestMatcher TOKEN = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/oauth2/token");

    public static Authentication convertClient(HttpServletRequest request) {
        if (!AUTHORIZE.matches(request) && !(TOKEN.matches(request)
                && AuthorizationGrantType.DEVICE_CODE.getValue().equals(request.getParameter("grant_type")))) return null;
        String[] ids = request.getParameterValues("client_id");
        if (ids == null || ids.length != 1 || !DeviceClient.CLIENT_ID.equals(ids[0])
                || request.getHeader("Authorization") != null || request.getParameter("client_secret") != null
                || request.getParameter("client_assertion") != null) throw new OAuth2AuthenticationException("invalid_client");
        return new PublicDevice();
    }

    @Override
    public boolean supports(Class<?> type) {
        return type == PublicDevice.class;
    }

    @Override
    public Authentication authenticate(Authentication request) {
        var client = clients.findByClientId(DeviceClient.CLIENT_ID);
        if (client == null || !client.getClientAuthenticationMethods().equals(Set.of(ClientAuthenticationMethod.NONE))
                || !client.getAuthorizationGrantTypes().contains(AuthorizationGrantType.DEVICE_CODE)) {
            throw new OAuth2AuthenticationException("invalid_client");
        }
        return new OAuth2ClientAuthenticationToken(client, ClientAuthenticationMethod.NONE, null);
    }

    public Authentication authorizeDevice(AuthenticationProvider delegate, Authentication request) {
        var input = (OAuth2DeviceAuthorizationRequestAuthenticationToken) request;
        if (!(input.getAdditionalParameters().get("agent") instanceof String agent) || !DeviceClient.AGENTS.contains(agent)) {
            throw new OAuth2AuthenticationException("invalid_request");
        }
        if (!input.getScopes().equals(Set.of(DeviceClient.SCOPE, McpScopes.OFFLINE_ACCESS))) {
            throw new OAuth2AuthenticationException("invalid_scope");
        }
        var result = (OAuth2DeviceAuthorizationRequestAuthenticationToken) delegate.authenticate(request);
        var grant = authorizations.findByToken(result.getDeviceCode().getTokenValue(), new OAuth2TokenType("device_code"));
        authorizations.save(OAuth2Authorization.from(grant).attribute(DeviceClient.AGENT_ATTRIBUTE, agent).build());
        return result;
    }

    private static final class PublicDevice extends OAuth2ClientAuthenticationToken {
        PublicDevice() {
            super(DeviceClient.CLIENT_ID, ClientAuthenticationMethod.NONE, null, Map.of());
        }
    }
}
