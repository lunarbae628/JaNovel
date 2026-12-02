package com.janovel;

import com.janovel.domain.auth.app.AccessTokens;
import java.util.UUID;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.jdbc.core.simple.JdbcClient;

@TestComponent
public class TestUsers {

    private final JdbcClient jdbc;
    private final AccessTokens tokens;

    public TestUsers(JdbcClient jdbc, AccessTokens tokens) {
        this.jdbc = jdbc;
        this.tokens = tokens;
    }

    public long create() {
        return jdbc.sql("""
                INSERT INTO users (email, name) VALUES (:email, '테스트 사용자')
                RETURNING id
                """).param("email", UUID.randomUUID() + "@example.test")
                .query(Long.class).single();
    }

    public String bearer() {
        return bearerFor(create());
    }

    public String bearerFor(long userId) {
        return "Bearer " + tokens.issue(userId).value();
    }
}
