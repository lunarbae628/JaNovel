package com.janovel.domain.auth.app;

import com.janovel.domain.auth.dto.AuthSession;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuthSessions {

    private final AccessTokens access;
    private final RefreshTokens refresh;
    private final JdbcClient jdbc;

    public AuthSessions(AccessTokens access, RefreshTokens refresh, JdbcClient jdbc) {
        this.access = access;
        this.refresh = refresh;
        this.jdbc = jdbc;
    }

    @Transactional
    public WithRefresh start(long userId) {
        return create(userId, refresh.issue(userId));
    }

    @Transactional
    public Optional<WithRefresh> refresh(String rawToken) {
        return refresh.rotate(rawToken).map(rotated -> create(rotated.userId(), rotated.newRawToken()));
    }

    private WithRefresh create(long userId, String rawToken) {
        var user = jdbc.sql("SELECT id, account_id, name, email, role FROM users WHERE id = :id")
                .param("id", userId)
                .query(AuthSession.User.class)
                .single();
        var issued = access.issue(userId);
        return new WithRefresh(new AuthSession(issued.value(), issued.expiresInSeconds(), user), rawToken);
    }

    public record WithRefresh(AuthSession session, String rawToken) {
    }
}
