package com.janovel.global.security;

import static org.assertj.core.api.Assertions.assertThat;

import com.janovel.TestcontainersConfiguration;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;

@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "janovel.auth.max-oauth-sessions=1")
class OAuthSessionLimitTests {

    @LocalServerPort
    private int port;

    @Test
    @DisplayName("Tomcat 대기 세션이 상한에 도달하면 추가 로그인에 503을 반환한다")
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
}
