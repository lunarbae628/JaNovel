package com.janovel.global.security;

import com.janovel.domain.application.app.PostingImportRateLimiter;
import com.janovel.domain.auth.app.OAuthAuthorizationRequests;
import com.janovel.domain.auth.app.OAuthLoginHandlers;
import com.janovel.domain.auth.exception.AuthErrorCode;
import jakarta.servlet.DispatcherType;
import org.apache.catalina.session.TooManyActiveSessionsException;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpMethod;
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
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
class SecurityConfig {

    @Bean
    @Order(1)
    SecurityFilterChain oauthSecurity(HttpSecurity http, OAuthLoginHandlers handlers,
            OAuthAuthorizationRequests requests, ApiSecurityErrors errors) throws Exception {
        return http
                .securityMatcher("/oauth2/**", "/login/oauth2/**")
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
    SecurityFilterChain apiSecurity(HttpSecurity http, ApiSecurityErrors authErrors, PostingImportRateLimiter postingLimits,
            JsonMapper json) throws Exception {
        return http
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .exceptionHandling(errors -> errors.authenticationEntryPoint(authErrors).accessDeniedHandler(authErrors))
                .authorizeHttpRequests(requests -> requests
                        .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                        .requestMatchers("/swagger-ui.html",
                                "/swagger-ui/**", "/v3/api-docs/**", "/actuator/health").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/refresh", "/api/auth/logout",
                                "/api/auth/dev-login").permitAll()
                        .anyRequest().authenticated())
                .addFilterAfter(new PostingImportRateLimitFilter(postingLimits, json), AuthorizationFilter.class)
                .oauth2ResourceServer(resource -> resource
                        .authenticationEntryPoint(authErrors)
                        .accessDeniedHandler(authErrors)
                        .jwt(Customizer.withDefaults()))
                .build();
    }
}
