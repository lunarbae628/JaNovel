package com.janovel.global.security;

import com.janovel.domain.auth.app.AuthProperties;
import com.janovel.domain.auth.app.OAuthAuthorizationRequests;
import com.janovel.domain.auth.app.OAuthLoginHandlers;
import com.janovel.domain.auth.exception.AuthErrorCode;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import org.apache.catalina.session.TooManyActiveSessionsException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpMethod;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpResponse;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.ObjectPostProcessor;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.client.web.HttpSessionOAuth2AuthorizedClientRepository;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestRedirectFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.context.NullSecurityContextRepository;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.DefaultCorsProcessor;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
class SecurityConfig {

    @Bean
    @Order(-2)
    @ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "false", matchIfMissing = true)
    SecurityFilterChain hiddenDevicePaths(HttpSecurity http, AuthProperties auth, ApiSecurityErrors errors) {
        // 웹과 API의 출처가 다를 때도 프론트가 기기 비활성화(404)와 통신 장애를 구분해야 한다.
        return http.securityMatcher("/api/device/**", "/oauth2/device_authorization")
                .addFilter(apiCors(auth, errors))
                .addFilterAfter((req, res, chain) -> ((HttpServletResponse) res).setStatus(HttpServletResponse.SC_NOT_FOUND),
                        CorsFilter.class)
                .build();
    }

    @Bean
    @Order(1)
    SecurityFilterChain oauthSecurity(HttpSecurity http, OAuthLoginHandlers handlers,
            OAuthAuthorizationRequests requests, ApiSecurityErrors errors) throws Exception {
        return http
                .securityMatcher("/oauth2/authorization/**", "/login/oauth2/**")
                .authorizeHttpRequests(rules -> rules.anyRequest().permitAll())
                .securityContext(context -> context.securityContextRepository(new NullSecurityContextRepository()))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
                .requestCache(AbstractHttpConfigurer::disable)
                .oauth2Login(oauth -> oauth
                        .authorizationEndpoint(endpoint -> endpoint.authorizationRequestRepository(requests))
                        .authorizedClientRepository(new HttpSessionOAuth2AuthorizedClientRepository())
                        .successHandler(handlers::success)
                        .failureHandler((request, response, failure) -> handlers.failure(request, response))
                        .withObjectPostProcessor(new ObjectPostProcessor<OAuth2AuthorizationRequestRedirectFilter>() {
                            @Override
                            public <T extends OAuth2AuthorizationRequestRedirectFilter> T postProcess(T filter) {
                                filter.setAuthenticationFailureHandler((request, response, failure) -> {
                                    if (failure.getCause() instanceof TooManyActiveSessionsException) {
                                        errors.write(response, AuthErrorCode.AUTH_BUSY);
                                    } else {
                                        handlers.failure(request, response);
                                    }
                                });
                                return filter;
                            }
                        }))
                .build();
    }

    @Bean
    @Order(2)
    SecurityFilterChain apiSecurity(HttpSecurity http, ApiSecurityErrors authErrors, RequestRateLimiter requestLimits,
            JsonMapper json, AuthProperties auth, AdminAuthorization admin) throws Exception {
        return http
                .addFilter(apiCors(auth, authErrors))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .exceptionHandling(errors -> errors.authenticationEntryPoint(authErrors).accessDeniedHandler(authErrors))
                .authorizeHttpRequests(requests -> requests
                        .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                        .requestMatchers("/swagger-ui.html",
                                "/swagger-ui/**", "/v3/api-docs/**", "/actuator/health",
                                "/actuator/health/readiness", "/actuator/health/liveness").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/refresh", "/api/auth/logout",
                                "/api/auth/dev-login").permitAll()
                        .requestMatchers("/api/admin/**").access(admin)
                        .anyRequest().authenticated())
                .addFilterAfter(new RequestRateLimitFilter(requestLimits, json), AuthorizationFilter.class)
                .oauth2ResourceServer(resource -> resource
                        .authenticationEntryPoint(authErrors)
                        .accessDeniedHandler(authErrors)
                        .jwt(Customizer.withDefaults()))
                .build();
    }

    private static CorsFilter apiCors(AuthProperties auth, ApiSecurityErrors errors) {
        var api = new CorsConfiguration();
        api.setAllowedOrigins(auth.allowedOrigins());
        api.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE"));
        api.setAllowedHeaders(List.of("Authorization", "Content-Type", "If-Match"));
        api.setExposedHeaders(List.of("ETag", "Retry-After", "X-Posting-Reused"));
        api.setAllowCredentials(true);
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", api);
        var filter = new CorsFilter(source);
        filter.setCorsProcessor(new DefaultCorsProcessor() {
            @Override
            protected void rejectRequest(ServerHttpResponse response) throws IOException {
                errors.write(((ServletServerHttpResponse) response).getServletResponse(), AuthErrorCode.ORIGIN_NOT_ALLOWED);
            }
        });
        return filter;
    }
}
