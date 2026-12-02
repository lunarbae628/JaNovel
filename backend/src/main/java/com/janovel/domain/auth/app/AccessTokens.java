package com.janovel.domain.auth.app;

import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jose.jwk.JWKSet;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPrivateCrtKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.RSAPublicKeySpec;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.*;

public class AccessTokens {

    private final AuthProperties properties;
    private final RSAKey key;
    private final JwtEncoder encoder;

    public AccessTokens(AuthProperties properties, boolean allowTemporaryKey) {
        this.properties = properties;
        this.key = signingKey(properties.signingKey(), allowTemporaryKey);
        this.encoder = new NimbusJwtEncoder(new ImmutableJWKSet<>(new JWKSet(key)));
    }

    public IssuedAccessToken issue(long userId) {
        Instant now = Instant.now();
        var claims = JwtClaimsSet.builder()
                .issuer(properties.issuer())
                .subject(Long.toString(userId))
                .audience(List.of(properties.audience()))
                .issuedAt(now)
                .expiresAt(now.plus(properties.accessTokenTtl()))
                .id(UUID.randomUUID().toString())
                .build();
        var headers = JwsHeader.with(SignatureAlgorithm.RS256).build();
        var jwt = encoder.encode(JwtEncoderParameters.from(headers, claims));
        return new IssuedAccessToken(jwt.getTokenValue(), properties.accessTokenTtl().toSeconds());
    }

    public JwtDecoder decoder() {
        try {
            var decoder = NimbusJwtDecoder.withPublicKey(key.toRSAPublicKey()).build();
            decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                    JwtValidators.createDefaultWithIssuer(properties.issuer()),
                    jwt -> jwt.getAudience() != null && jwt.getAudience().contains(properties.audience())
                            && jwt.getExpiresAt() != null && validSubject(jwt.getSubject())
                            ? OAuth2TokenValidatorResult.success()
                            : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token"))));
            return decoder;
        } catch (com.nimbusds.jose.JOSEException exception) {
            throw new IllegalStateException("JWT 검증 키를 읽을 수 없습니다.", exception);
        }
    }

    private static boolean validSubject(String subject) {
        try {
            return Long.parseLong(subject) > 0;
        } catch (NumberFormatException exception) {
            return false;
        }
    }

    private static RSAKey signingKey(String pem, boolean allowTemporaryKey) {
        try {
            if (pem == null || pem.isBlank()) {
                if (!allowTemporaryKey) {
                    throw new IllegalStateException("운영 환경에는 JWT 서명 키 설정이 필요합니다.");
                }
                LoggerFactory.getLogger(AccessTokens.class).warn("로컬 JWT 임시 서명 키를 사용합니다.");
                var generator = KeyPairGenerator.getInstance("RSA");
                generator.initialize(2048);
                var pair = generator.generateKeyPair();
                return new RSAKey.Builder((RSAPublicKey) pair.getPublic()).privateKey(pair.getPrivate()).build();
            }
            var encoded = pem.replace("-----BEGIN PRIVATE KEY-----", "")
                    .replace("-----END PRIVATE KEY-----", "").replaceAll("\\s", "");
            var factory = KeyFactory.getInstance("RSA");
            var privateKey = (RSAPrivateCrtKey) factory.generatePrivate(
                    new PKCS8EncodedKeySpec(Base64.getDecoder().decode(encoded)));
            var publicKey = (RSAPublicKey) factory.generatePublic(
                    new RSAPublicKeySpec(privateKey.getModulus(), privateKey.getPublicExponent()));
            return new RSAKey.Builder(publicKey).privateKey(privateKey).build();
        } catch (GeneralSecurityException | IllegalArgumentException | ClassCastException exception) {
            throw new IllegalStateException("JWT 서명 키는 RSA PKCS#8 형식이어야 합니다.");
        }
    }

    public record IssuedAccessToken(String value, long expiresInSeconds) {
    }

    @Configuration(proxyBeanMethods = false)
    @EnableConfigurationProperties(AuthProperties.class)
    static class TokenConfiguration {

        @Bean
        AccessTokens accessTokens(AuthProperties properties, Environment environment) {
            return new AccessTokens(properties, environment.matchesProfiles("local | test"));
        }

        @Bean
        JwtDecoder jwtDecoder(AccessTokens tokens) {
            return tokens.decoder();
        }
    }
}
