package com.janovel.domain.auth.app;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RefreshTokens {

    private final JdbcClient jdbc;
    private final AuthProperties properties;
    private final SecureRandom random = new SecureRandom();

    public RefreshTokens(JdbcClient jdbc, AuthProperties properties) {
        this.jdbc = jdbc;
        this.properties = properties;
    }

    @Transactional
    public String issue(long userId) {
        return issue(userId, properties.refreshTokenTtl());
    }

    @Transactional
    public String issue(long userId, Duration ttl) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        jdbc.sql("""
                INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
                VALUES (:userId, :hash, :expiresAt)
                """)
                .param("userId", userId)
                .param("hash", hash(token))
                .param("expiresAt", OffsetDateTime.now(ZoneOffset.UTC).plus(ttl))
                .update();
        return token;
    }

    @Transactional
    public Optional<Rotated> rotate(String rawToken) {
        if (rawToken == null || rawToken.length() != 43) {
            return Optional.empty();
        }
        return jdbc.sql("""
                UPDATE refresh_tokens SET revoked_at = now()
                WHERE token_hash = :hash AND revoked_at IS NULL AND expires_at > now()
                  AND (:email = '' OR user_id IN (SELECT id FROM users WHERE lower(email) = lower(:email)))
                RETURNING user_id
                """)
                .param("hash", hash(rawToken))
                .param("email", properties.allowedEmail())
                .query(Long.class)
                .optional()
                .map(userId -> new Rotated(userId, issue(userId)));
    }

    @Transactional
    public void revoke(String rawToken) {
        if (rawToken == null || rawToken.length() != 43) {
            return;
        }
        jdbc.sql("""
                UPDATE refresh_tokens SET revoked_at = now()
                WHERE token_hash = :hash AND revoked_at IS NULL
                """)
                .param("hash", hash(rawToken))
                .update();
    }

    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    @Transactional
    public void cleanUp() {
        purgeExpired(500);
    }

    @Transactional
    public int purgeExpired(int limit) {
        return jdbc.sql("""
                WITH expired AS (
                    SELECT id FROM refresh_tokens
                    WHERE expires_at <= now()
                    ORDER BY expires_at, id
                    LIMIT :limit
                    FOR UPDATE SKIP LOCKED
                )
                DELETE FROM refresh_tokens token USING expired
                WHERE token.id = expired.id
                """).param("limit", limit).update();
    }

    private static String hash(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.US_ASCII));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    public record Rotated(long userId, String newRawToken) {
    }
}
