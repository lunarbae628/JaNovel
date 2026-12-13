package com.janovel.domain.auth.app;

import java.util.Optional;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class OAuthUsers {

    private final JdbcClient jdbc;
    private final TransactionTemplate transaction;

    public OAuthUsers(JdbcClient jdbc, TransactionTemplate transaction) {
        this.jdbc = jdbc;
        this.transaction = transaction;
    }

    public long findOrCreate(String provider, String subject, String email, String name) {
        try {
            return transaction.execute(status -> find(provider, subject)
                    .orElseGet(() -> create(provider, subject, email, name)));
        } catch (DuplicateKeyException duplicate) {
            // 먼저 완료한 로그인에서 같은 제공자 계정을 만들었는지 롤백 후 확인한다.
            return find(provider, subject).orElseThrow(() -> duplicate);
        }
    }

    boolean hasEmail(long userId, String email) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM users WHERE id = ? AND lower(email) = lower(?))")
                .params(userId, email).query(Boolean.class).single();
    }

    private Optional<Long> find(String provider, String subject) {
        return jdbc.sql("""
                SELECT user_id FROM oauth_accounts
                WHERE provider = :provider AND provider_user_id = :subject
                """)
                .param("provider", provider)
                .param("subject", subject)
                .query(Long.class)
                .optional();
    }

    private long create(String provider, String subject, String email, String name) {
        String displayName = name == null || name.isBlank() ? email.split("@", 2)[0] : name;
        long userId = jdbc.sql("""
                INSERT INTO users (name, email) VALUES (:name, :email) RETURNING id
                """)
                .param("name", displayName)
                .param("email", email)
                .query(Long.class)
                .single();
        jdbc.sql("""
                INSERT INTO oauth_accounts (user_id, provider, provider_user_id)
                VALUES (:userId, :provider, :subject)
                """)
                .param("userId", userId)
                .param("provider", provider)
                .param("subject", subject)
                .update();
        return userId;
    }
}
