package com.janovel.domain.device.auth;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.DefaultOAuth2AuthenticatedPrincipal;
import org.springframework.security.oauth2.core.OAuth2AuthenticatedPrincipal;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.resource.introspection.BadOpaqueTokenException;
import org.springframework.security.oauth2.server.resource.introspection.OpaqueTokenIntrospector;

record DeviceTokenIntrospector(OAuth2AuthorizationService authorizations, JdbcClient jdbc) implements OpaqueTokenIntrospector {
    @Override
    public OAuth2AuthenticatedPrincipal introspect(String token) {
        var grant = authorizations.findByToken(token, OAuth2TokenType.ACCESS_TOKEN);
        if (grant == null || !AuthorizationGrantType.DEVICE_CODE.equals(grant.getAuthorizationGrantType())
                || grant.getAccessToken() == null || !grant.getAccessToken().isActive()
                || !grant.getAccessToken().getToken().getScopes().contains(DeviceClient.SCOPE)) {
            throw new BadOpaqueTokenException("invalid_token");
        }
        var agent = jdbc.sql("SELECT agent FROM device_connections WHERE authorization_id = ? AND user_id = ?")
                .params(grant.getId(), Long.parseLong(grant.getPrincipalName())).query(String.class).optional()
                .orElseThrow(() -> new BadOpaqueTokenException("invalid_token"));
        return new DefaultOAuth2AuthenticatedPrincipal(grant.getPrincipalName(),
                Map.of("authorization_id", grant.getId(), "sub", grant.getPrincipalName(), "agent", agent), List.of());
    }
}
