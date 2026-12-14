package com.janovel.domain.mcp.auth;

import com.janovel.domain.auth.app.AuthProperties;
import com.janovel.global.security.RequestRateLimiter;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.List;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.AuthenticationProvider;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.server.authorization.JdbcOAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeAuthenticationProvider;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationProvider;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientRegistrationAuthenticationProvider;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientRegistrationAuthenticationToken;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientRegistrationAuthenticationValidator;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2RefreshTokenAuthenticationProvider;
import org.springframework.security.oauth2.server.authorization.client.JdbcRegisteredClientRepository;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import org.springframework.security.oauth2.server.authorization.converter.OAuth2ClientRegistrationRegisteredClientConverter;
import org.springframework.security.oauth2.server.authorization.settings.AuthorizationServerSettings;
import org.springframework.security.oauth2.server.authorization.settings.ClientSettings;
import org.springframework.security.oauth2.server.authorization.settings.OAuth2TokenFormat;
import org.springframework.security.oauth2.server.authorization.token.DelegatingOAuth2TokenGenerator;
import org.springframework.security.oauth2.server.authorization.token.OAuth2AccessTokenGenerator;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.NullSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import org.springframework.web.util.UriUtils;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(McpProperties.class)
class AuthorizationServerConfig {
    @Bean
    RegisteredClientRepository clients(JdbcTemplate jdbc) {
        return new JdbcRegisteredClientRepository(jdbc);
    }

    @Bean
    OAuth2AuthorizationService authorizations(JdbcTemplate jdbc, RegisteredClientRepository clients) {
        return new JdbcOAuth2AuthorizationService(jdbc, clients);
    }

    @Bean
    AuthorizationServerSettings issuer(McpProperties properties) {
        return AuthorizationServerSettings.builder().issuer(properties.publicUrl())
                .clientRegistrationEndpoint("/oauth2/register").build();
    }

    @Bean
    @Order(0)
    SecurityFilterChain authorizationServer(HttpSecurity http, RegisteredClientRepository clients,
            McpProperties properties, AuthProperties auth, LockedTokenExchange exchange,
            RequestRateLimiter limits, McpApprovalValidator approvals) {
        var refresh = new PublicClientRefresh(clients);
        var issuer = new McpAuthorizationResponses(properties);
        return http.securityMatcher("/.well-known/oauth-authorization-server", "/oauth2/register",
                        "/oauth2/authorize", "/oauth2/token")
                .addFilterBefore(new RegistrationRateLimitFilter(limits), SecurityContextHolderFilter.class)
                .securityContext(context -> context.securityContextRepository(new NullSecurityContextRepository()))
                .addFilterAfter(approvals.newConnection(), SecurityContextHolderFilter.class)
                .requestCache(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(rules -> rules.requestMatchers("/oauth2/authorize").authenticated()
                        .anyRequest().permitAll())
                .exceptionHandling(errors -> errors.authenticationEntryPoint((request, response, failure) -> {
                    var url = properties.publicUrl() + "/oauth2/authorize?" + request.getQueryString();
                    response.sendRedirect(auth.frontendUrl() + "connect?continue=" + UriUtils.encode(url, StandardCharsets.UTF_8));
                }))
                .oauth2AuthorizationServer(server -> server
                        .authorizationServerMetadataEndpoint(endpoint -> endpoint.authorizationServerMetadataCustomizer(metadata -> {
                            if (issuer.enabled()) metadata.claim("authorization_response_iss_parameter_supported", true);
                            McpScopes.ALL.forEach(metadata::scope);
                            metadata.tokenEndpointAuthenticationMethods(methods -> {
                                methods.clear();
                                methods.addAll(List.of("none", "client_secret_basic", "client_secret_post"));
                            });
                            metadata.grantTypes(types -> {
                                types.clear();
                                types.addAll(List.of("authorization_code", "refresh_token"));
                            });
                            metadata.claims(claims -> claims.keySet().removeAll(List.of("jwks_uri",
                                    "revocation_endpoint", "revocation_endpoint_auth_methods_supported",
                                    "introspection_endpoint", "introspection_endpoint_auth_methods_supported",
                                    "tls_client_certificate_bound_access_tokens", "dpop_signing_alg_values_supported")));
                        }))
                        .clientRegistrationEndpoint(endpoint -> endpoint.openRegistrationAllowed(true)
                                .authenticationProviders(providers -> providers.forEach(provider -> {
                                    if (provider instanceof OAuth2ClientRegistrationAuthenticationProvider registration) {
                                        configureRegistration(registration, properties);
                                    }
                                })))
                        .authorizationEndpoint(endpoint -> {
                            if (issuer.enabled()) {
                                endpoint.authorizationResponseHandler(issuer::success).errorResponseHandler(issuer::failure);
                            }
                            endpoint.authenticationProviders(providers -> providers.replaceAll(provider -> {
                                if (!(provider instanceof OAuth2AuthorizationCodeRequestAuthenticationProvider)) return provider;
                                return new AuthenticationProvider() {
                                    public boolean supports(Class<?> type) { return provider.supports(type); }
                                    public Authentication authenticate(Authentication request) { return approvals.authorize(provider, request); }
                                };
                            }));
                        })
                        .clientAuthentication(client -> client.authenticationConverter(PublicClientRefresh::convert)
                                .authenticationProvider(refresh))
                        .tokenGenerator(new DelegatingOAuth2TokenGenerator(new OAuth2AccessTokenGenerator(), refresh::generate))
                        .tokenEndpoint(endpoint -> endpoint.authenticationProviders(providers -> providers.replaceAll(provider -> {
                            if (!(provider instanceof OAuth2AuthorizationCodeAuthenticationProvider)
                                    && !(provider instanceof OAuth2RefreshTokenAuthenticationProvider)) return provider;
                            return new AuthenticationProvider() {
                                public boolean supports(Class<?> type) { return provider.supports(type); }
                                public Authentication authenticate(Authentication request) { return exchange.exchange(provider, request); }
                            };
                        }))))
                .build();
    }

    private static void configureRegistration(OAuth2ClientRegistrationAuthenticationProvider provider, McpProperties properties) {
        provider.setAuthenticationValidator(context -> {
            OAuth2ClientRegistrationAuthenticationToken token = context.getAuthentication();
            var input = token.getClientRegistration();
            var redirects = input.getRedirectUris();
            if (redirects == null || redirects.isEmpty() || !properties.allowedRedirectUris().containsAll(redirects)) {
                throw new OAuth2AuthenticationException("invalid_redirect_uri");
            }
            if (input.getScopes() != null && !McpScopes.ALL.containsAll(input.getScopes())
                    || input.getGrantTypes() != null && !Set.of("authorization_code", "refresh_token").containsAll(input.getGrantTypes())
                    || input.getTokenEndpointAuthenticationMethod() != null && !Set.of("none","client_secret_post","client_secret_basic")
                            .contains(input.getTokenEndpointAuthenticationMethod())) {
                throw new OAuth2AuthenticationException("invalid_client_metadata");
            }
            OAuth2ClientRegistrationAuthenticationValidator.DEFAULT_JWK_SET_URI_VALIDATOR.accept(context);
        });
        var converter = new OAuth2ClientRegistrationRegisteredClientConverter();
        converter.setTokenSettingsCustomizer(settings -> settings.accessTokenFormat(OAuth2TokenFormat.REFERENCE)
                .accessTokenTimeToLive(properties.accessTokenTtl()).refreshTokenTimeToLive(properties.refreshTokenTtl())
                .reuseRefreshTokens(false));
        provider.setRegisteredClientConverter(input -> RegisteredClient.from(converter.convert(input))
                .clientName(input.getClientName() == null || input.getClientName().isBlank() ? "이름 없는 앱" : input.getClientName())
                .clientSettings(ClientSettings.builder().requireProofKey(true).requireAuthorizationConsent(false).build())
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .authorizationGrantType(AuthorizationGrantType.REFRESH_TOKEN)
                .scopes(scopes -> { if (scopes.isEmpty()) scopes.addAll(McpScopes.ALL); }).build());
    }
}
