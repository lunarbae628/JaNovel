package com.janovel;

import com.janovel.global.storage.ObjectStorage;
import com.janovel.global.storage.S3ObjectStorage;
import com.janovel.global.storage.StorageProperties;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.UUID;
import java.util.Arrays;
import org.flywaydb.core.Flyway;
import org.springframework.core.env.Environment;

/** 웹 서버가 뜨기 전에 운영 전용 제약을 확인한다. 값은 예외에 싣지 않는다. */
final class Production {
    private Production() {}

    static void check(Environment env) {
        if (!env.matchesProfiles("prod")) return;
        if (!Arrays.equals(env.getActiveProfiles(), new String[]{"prod"})) {
            throw new IllegalStateException("운영은 prod 프로필만 사용할 수 있습니다.");
        }
        for (String key : new String[]{"janovel.auth.signing-key", "janovel.storage.access-key",
                "janovel.storage.secret-key", "janovel.storage.bucket",
                "spring.security.oauth2.client.registration.google.client-id",
                "spring.security.oauth2.client.registration.google.client-secret"}) {
            var value = env.getProperty(key, "");
            if (value.isBlank() || "unset".equals(value)) throw invalid(key);
        }
        if (!env.getProperty("janovel.auth.allowed-email", "").matches("[^@,\\s]+@[^@,\\s]+")) {
            throw invalid("janovel.auth.allowed-email");
        }
        require(env, "janovel.auth.secure-cookie", "true");
        require(env, "server.servlet.session.cookie.secure", "true");
        require(env, "springdoc.swagger-ui.enabled", "false");
        require(env, "springdoc.api-docs.enabled", "false");
        String frontend = origin(env, "janovel.auth.allowed-origins");
        require(env, "janovel.auth.frontend-url", frontend + "/");
        origin(env, "janovel.mcp.public-url");
        origin(env, "janovel.storage.endpoint");
    }

    private static void require(Environment env, String key, String expected) {
        if (!expected.equals(env.getProperty(key))) throw invalid(key);
    }

    private static String origin(Environment env, String key) {
        String value = env.getProperty(key, "");
        try {
            URI uri = URI.create(value);
            if (uri.getHost() != null && value.equals("https://" + uri.getHost())) return value;
        } catch (IllegalArgumentException ignored) {
            // 원본 주소가 오류 메시지에 포함되지 않게 한다.
        }
        throw invalid(key);
    }

    private static IllegalStateException invalid(String key) {
        return new IllegalStateException("운영 설정을 확인하세요. " + key);
    }

    static void verifyStorage() {
        var properties = new StorageProperties(System.getenv("JANOVEL_STORAGE_ENDPOINT"), null,
                System.getenv("JANOVEL_STORAGE_BUCKET"), System.getenv("JANOVEL_STORAGE_ACCESS_KEY"),
                System.getenv("JANOVEL_STORAGE_SECRET_KEY"), "auto");
        try (var storage = new S3ObjectStorage(properties)) {
            verifyStorage(storage);
        } catch (Exception error) {
            // SDK 예외에는 서명 URL이나 요청 정보가 포함될 수 있다.
            throw new IllegalStateException("저장소 쓰기, 서명 조회, 삭제 중 실패했습니다.");
        }
    }

    static void verifyStorage(ObjectStorage storage) {
        String key = "checks/" + UUID.randomUUID();
        byte[] body = {1, 2, 3};
        storage.put(key, "application/octet-stream", body.length, new ByteArrayInputStream(body));
        try (var client = HttpClient.newHttpClient()) {
            var request = HttpRequest.newBuilder(storage.presignGet(key, Duration.ofMinutes(1)))
                    .timeout(Duration.ofSeconds(10)).build();
            var result = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (result.statusCode() != 200 || !Arrays.equals(result.body(), body)) {
                throw new IllegalStateException();
            }
        } catch (Exception error) {
            if (error instanceof InterruptedException) Thread.currentThread().interrupt();
            throw new IllegalStateException("저장소 서명 조회 실패");
        } finally {
            storage.delete(key);
        }
    }

    static void migrate() {
        Flyway.configure()
                .dataSource(System.getenv("SPRING_DATASOURCE_URL"),
                        System.getenv("SPRING_DATASOURCE_USERNAME"), System.getenv("SPRING_DATASOURCE_PASSWORD"))
                .cleanDisabled(true).lockRetryCount(10).load().migrate();
    }
}
