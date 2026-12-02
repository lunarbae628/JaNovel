package com.janovel.domain.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.auth.app.OAuthUsers;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class OAuthUsersTests {

    private final String subject = UUID.randomUUID().toString();
    private final String email = subject + "@example.test";

    @Autowired
    private OAuthUsers users;

    @Autowired
    private JdbcClient jdbc;

    @AfterEach
    void removeUser() {
        jdbc.sql("DELETE FROM users WHERE email = :email").param("email", email).update();
    }

    @Test
    @DisplayName("같은 Google 계정으로 다시 로그인하면 기존 이름과 이메일을 유지한다")
    void keepsExistingProfile() {
        long userId = users.findOrCreate("google", subject, email, "첫 이름");

        assertThat(users.findOrCreate("google", subject, "new-" + email, "다른 이름")).isEqualTo(userId);
        assertThat(jdbc.sql("SELECT email, name FROM users WHERE id = :id").param("id", userId).query().singleRow())
                .containsEntry("email", email).containsEntry("name", "첫 이름");
        assertSingleAccount();
    }

    @Test
    @DisplayName("Google 이름이 비어 있으면 이메일 앞부분을 쓰고 이메일이 같은 다른 계정은 합치지 않는다")
    void fallsBackToEmailButDoesNotLinkByIt() {
        long userId = users.findOrCreate("google", subject, email, null);

        assertThat(jdbc.sql("SELECT name FROM users WHERE id = :id").param("id", userId).query(String.class).single())
                .isEqualTo(subject);
        assertThatThrownBy(() -> users.findOrCreate("google", "other-" + subject, email, "다른 사용자"))
                .isInstanceOf(DuplicateKeyException.class);
        assertSingleAccount();
    }

    @Test
    @DisplayName("같은 Google 계정의 첫 로그인이 겹치면 사용자 한 명만 생긴다")
    void concurrentFirstLoginUsesSameUser() throws Exception {
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> {
                assertThat(start.await(5, TimeUnit.SECONDS)).isTrue();
                return users.findOrCreate("google", subject, email, "지원자");
            });
            var second = executor.submit(() -> {
                assertThat(start.await(5, TimeUnit.SECONDS)).isTrue();
                return users.findOrCreate("google", subject, email, "지원자");
            });
            start.countDown();
            assertThat(first.get(5, TimeUnit.SECONDS)).isEqualTo(second.get(5, TimeUnit.SECONDS));
        }
        assertSingleAccount();
    }

    private void assertSingleAccount() {
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = :email")
                .param("email", email).query(Long.class).single()).isEqualTo(1L);
        assertThat(jdbc.sql("SELECT count(*) FROM oauth_accounts WHERE provider = 'google' AND provider_user_id = :subject")
                .param("subject", subject).query(Long.class).single()).isEqualTo(1L);
    }
}
