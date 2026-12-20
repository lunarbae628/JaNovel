package com.janovel.domain.device.auth;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.SecurityContextHolderFilter;

@Configuration(proxyBeanMethods = false)
class DeviceEndpointSecurity {
    @Bean
    @Order(-2)
    @ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "false", matchIfMissing = true)
    SecurityFilterChain hiddenDevicePaths(HttpSecurity http) {
        return http.securityMatcher("/api/device/**", "/oauth2/device_authorization")
                .addFilterBefore((req, res, chain) -> ((HttpServletResponse) res).setStatus(404), SecurityContextHolderFilter.class)
                .build();
    }

    @Bean
    @Order(-2)
    @ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "true")
    SecurityFilterChain deviceSecurity(HttpSecurity http, OAuth2AuthorizationService authorizations, JdbcClient jdbc) {
        AuthenticationEntryPoint unauthorized = (request, response, failure) -> {
            response.setHeader("WWW-Authenticate", "Bearer");
            response.setStatus(401);
        };
        return http.securityMatcher("/api/device/requests", "/api/device/requests/**")
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(a -> a.anyRequest().authenticated())
                .exceptionHandling(e -> e.authenticationEntryPoint(unauthorized))
                .oauth2ResourceServer(r -> r.authenticationEntryPoint(unauthorized)
                        .opaqueToken(t -> t.introspector(new DeviceTokenIntrospector(authorizations, jdbc))))
                .build();
    }
}
