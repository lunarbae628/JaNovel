package com.janovel.domain.mcp.server;

import java.util.Map;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.DefaultOAuth2AuthenticatedPrincipal;
import org.springframework.security.oauth2.core.OAuth2AuthenticatedPrincipal;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.resource.introspection.BadOpaqueTokenException;
import org.springframework.security.oauth2.server.resource.introspection.OpaqueTokenIntrospector;

record McpTokenIntrospector(OAuth2AuthorizationService authorizations) implements OpaqueTokenIntrospector {
    @Override
    public OAuth2AuthenticatedPrincipal introspect(String token) {
        var grant = authorizations.findByToken(token, OAuth2TokenType.ACCESS_TOKEN);
        if (grant == null || AuthorizationGrantType.DEVICE_CODE.equals(grant.getAuthorizationGrantType())
                || grant.getAccessToken() == null || !grant.getAccessToken().isActive()) {
            throw new BadOpaqueTokenException("invalid_token");
        }
        var scopes = grant.getAccessToken().getToken().getScopes();
        var authorities = scopes.stream().<GrantedAuthority>map(s -> new SimpleGrantedAuthority("SCOPE_" + s)).toList();
        return new DefaultOAuth2AuthenticatedPrincipal(grant.getPrincipalName(), Map.of("sub", grant.getPrincipalName()), authorities);
    }
}
