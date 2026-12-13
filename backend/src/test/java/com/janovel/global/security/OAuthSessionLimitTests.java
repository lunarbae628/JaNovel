package com.janovel.global.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.auth.app.AuthProperties;
import com.janovel.domain.auth.app.OAuthAuthorizationRequests;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import org.apache.catalina.session.TooManyActiveSessionsException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "janovel.auth.max-oauth-sessions=1")
class OAuthSessionLimitTests {

    @LocalServerPort
    private int port;

    @Autowired private JdbcClient jdbc;
    @Autowired private OAuthAuthorizationRequests blue;
    private OAuthAuthorizationRequests green;

    @BeforeEach
    void anotherInstance(@Autowired TransactionTemplate tx, @Autowired JsonMapper json, @Autowired AuthProperties auth) {
        green = new OAuthAuthorizationRequests(jdbc, tx, json, auth, 1);
    }

    @AfterEach
    void clearPending() {
        jdbc.sql("DELETE FROM janovel_oauth_pending").update();
    }

    @Test
    @DisplayName("공유 대기 세션이 상한에 도달하면 추가 로그인에 쿠키 없이 503을 반환한다")
    void limitsWaitingSessions() throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/oauth2/authorization/google"))
                .GET().build();
        try (var client = HttpClient.newHttpClient()) {
            var first = client.send(request, HttpResponse.BodyHandlers.discarding());
            assertThat(first.statusCode()).isEqualTo(302);
            var second = client.send(request, HttpResponse.BodyHandlers.ofString());
            assertThat(second.statusCode()).isEqualTo(503);
            assertThat(second.body()).contains("AUTH_BUSY");
            assertThat(second.headers().firstValue("Set-Cookie")).isEmpty();
        }
    }

    @Test
    @DisplayName("남은 한 자리에 두 서버가 동시에 로그인 요청을 넣어도 하나만 허용한다")
    void reservesOnlyOneSlot() throws Exception {
        var start = new CyclicBarrier(2);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> tryStart(blue, "one", start));
            var second = pool.submit(() -> tryStart(green, "two", start));
            assertThat(first.get()).isNotEqualTo(second.get());
        }
    }

    private boolean tryStart(OAuthAuthorizationRequests instance, String state, CyclicBarrier start) throws Exception {
        start.await();
        try {
            save(instance, null, state);
            return true;
        } catch (TooManyActiveSessionsException busy) {
            return false;
        }
    }

    @Test
    @DisplayName("다른 서버에서도 같은 브라우저만 로그인할 수 있고 동시 콜백은 한 번만 성공한다")
    void consumesOnceAcrossInstances() throws Exception {
        var browser = save(blue, null, "one");
        var other = new Cookie(browser.getName(), "x".repeat(43));
        assertThat(consume(green, other, "one")).isNull();
        assertThat(consume(green, null, "one")).isNull();
        assertThat(green.loadAuthorizationRequest(request(browser, "one"))).isEqualTo(login("one"));

        var start = new CyclicBarrier(2);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> {
                start.await();
                return consume(green, browser, "one");
            });
            var second = pool.submit(() -> {
                start.await();
                return consume(blue, browser, "one");
            });
            assertThat(new OAuth2AuthorizationRequest[] { first.get(), second.get() })
                    .containsExactlyInAnyOrder(login("one"), null);
        }
        assertThat(consume(blue, browser, "one")).isNull();
    }

    @Test
    @DisplayName("두 서버 합산 상한에서 같은 브라우저의 최근 네 요청만 보관하고 5분 만료 후 자리를 돌려준다")
    void limitsAcrossInstances() {
        var browser = save(blue, null, "one");
        assertThatThrownBy(() -> save(green, null, "other")).isInstanceOf(TooManyActiveSessionsException.class);
        save(green, browser, "two");
        save(blue, browser, "three");
        save(green, browser, "four");
        save(blue, browser, "five");
        assertThat(consume(green, browser, "one")).isNull();
        assertThat(consume(blue, browser, "two")).isEqualTo(login("two"));
        assertThat(consume(green, browser, "three")).isEqualTo(login("three"));
        assertThat(consume(blue, browser, "four")).isEqualTo(login("four"));
        assertThat(jdbc.sql("SELECT extract(epoch FROM expires_at - clock_timestamp()) FROM janovel_oauth_pending")
                .query(Double.class).single()).isBetween(290.0, 300.0);
        jdbc.sql("UPDATE janovel_oauth_pending SET expires_at = clock_timestamp()").update();
        assertThat(consume(green, browser, "five")).isNull();
        assertThat(save(green, null, "other")).isNotNull();
    }

    private Cookie save(OAuthAuthorizationRequests instance, Cookie cookie, String state) {
        var response = new MockHttpServletResponse();
        instance.saveAuthorizationRequest(login(state), request(cookie, state), response);
        var browser = response.getCookie("__Host-janovel_login");
        assertThat(browser).isNotNull();
        return browser;
    }

    private OAuth2AuthorizationRequest login(String state) {
        return OAuth2AuthorizationRequest.authorizationCode()
                .authorizationUri("https://accounts.google.com/o/oauth2/v2/auth")
                .redirectUri("https://api.example.test/login/oauth2/code/google")
                .clientId("test").state(state).scope("openid", "email")
                .attributes(Map.of("registration_id", "google", "nonce", "raw", "code_verifier", "verifier"))
                .additionalParameters(Map.of("nonce", "hashed", "code_challenge", "challenge")).build();
    }

    private OAuth2AuthorizationRequest consume(OAuthAuthorizationRequests instance, Cookie cookie, String state) {
        return instance.removeAuthorizationRequest(request(cookie, state), new MockHttpServletResponse());
    }

    private MockHttpServletRequest request(Cookie cookie, String state) {
        var request = new MockHttpServletRequest();
        if (cookie != null) request.setCookies(cookie);
        request.setParameter("state", state);
        return request;
    }
}
