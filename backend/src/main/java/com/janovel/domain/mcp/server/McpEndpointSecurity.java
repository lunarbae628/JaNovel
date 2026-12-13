package com.janovel.domain.mcp.server;

import com.janovel.domain.auth.app.AuthProperties;
import com.janovel.domain.mcp.auth.McpProperties;
import com.janovel.domain.mcp.auth.McpScopes;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration(proxyBeanMethods = false)
class McpEndpointSecurity {
    static final String METADATA = "/.well-known/oauth-protected-resource/mcp";

    @Bean
    @Order(-1)
    SecurityFilterChain mcpSecurity(HttpSecurity http, OAuth2AuthorizationService authorizations,
            McpProperties properties, AuthProperties auth) {
        var metadataCors = new CorsConfiguration();
        metadataCors.setAllowedOrigins(auth.allowedOrigins());
        metadataCors.setAllowedMethods(List.of("GET"));
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration(METADATA, metadataCors);
        AuthenticationEntryPoint unauthorized = (request, response, failure) -> {
            response.setHeader("WWW-Authenticate", "Bearer resource_metadata=\"" + properties.publicUrl() + METADATA + "\"");
            response.setStatus(401);
        };
        return http.securityMatcher("/mcp", METADATA)
                .cors(cors -> cors.configurationSource(source))
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(a -> a.requestMatchers(METADATA).permitAll().anyRequest().authenticated())
                .exceptionHandling(e -> e.authenticationEntryPoint(unauthorized))
                .oauth2ResourceServer(r -> r.authenticationEntryPoint(unauthorized)
                        .protectedResourceMetadata(m -> m.protectedResourceMetadataCustomizer(metadata -> {
                            metadata.resource(properties.publicUrl() + "/mcp").authorizationServer(properties.publicUrl())
                                    .tlsClientCertificateBoundAccessTokens(false);
                            McpScopes.WORK.forEach(metadata::scope);
                        }))
                        .opaqueToken(t -> t.introspector(new McpTokenIntrospector(authorizations))))
                .build();
    }
}
