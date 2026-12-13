package com.janovel;

import static org.junit.jupiter.api.Assertions.*;

import static org.mockito.Mockito.*;

import com.janovel.global.storage.ObjectStorage;
import java.net.URI;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.env.MockEnvironment;

class ProductionTests {
    private final MockEnvironment environment = new MockEnvironment();

    @Test
    @DisplayName("배포 점검에서 서명 주소 요청이 실패해도 시험 객체만 지운다")
    void cleansProbeAfterFailure() {
        var storage = mock(ObjectStorage.class);
        when(storage.presignGet(anyString(), any())).thenReturn(URI.create("invalid://storage"));
        assertThrows(IllegalStateException.class, () -> Production.verifyStorage(storage));
        verify(storage).delete(startsWith("checks/"));
    }

    @Test
    @DisplayName("운영 환경에서는 개발 프로필과의 혼용을 막고 설정 누락 시 시작하지 않는다")
    void rejectsUnsafeProfiles() {
        for (var profile : new String[]{"local", "test"}) {
            environment.setActiveProfiles("prod", profile);
            assertThrows(IllegalStateException.class, () -> Production.check(environment));
        }
        environment.setActiveProfiles("prod");
        assertThrows(IllegalStateException.class, () -> Production.check(environment));
        environment.setActiveProfiles("local");
        assertDoesNotThrow(() -> Production.check(environment));
    }

    @ParameterizedTest
    @ValueSource(strings = {"janovel.auth.signing-key", "janovel.auth.allowed-email", "janovel.storage.secret-key",
            "janovel.storage.access-key", "janovel.auth.secure-cookie", "server.servlet.session.cookie.secure",
            "spring.security.oauth2.client.registration.google.client-secret", "janovel.auth.allowed-origins",
            "springdoc.swagger-ui.enabled", "springdoc.api-docs.enabled", "janovel.storage.bucket"})
    @DisplayName("운영 인증과 저장소 필수값 또는 안전 설정이 누락되면 설정값을 출력하지 않고 거부한다")
    void validatesSettings(String key) {
        environment.setActiveProfiles("prod");
        for (var name : new String[]{"janovel.auth.signing-key", "janovel.storage.access-key",
                "janovel.storage.secret-key", "spring.security.oauth2.client.registration.google.client-secret",
                "spring.security.oauth2.client.registration.google.client-id", "janovel.storage.bucket"}) {
            environment.setProperty(name, "sample-secret");
        }
        Map.of("janovel.auth.allowed-email", "tester@example.com",
                "janovel.auth.secure-cookie", "true", "server.servlet.session.cookie.secure", "true",
                "springdoc.swagger-ui.enabled", "false", "springdoc.api-docs.enabled", "false",
                "janovel.auth.allowed-origins", "https://site.example",
                "janovel.auth.frontend-url", "https://site.example/",
                "janovel.mcp.public-url", "https://api.site.example",
                "janovel.storage.endpoint", "https://s3.example").forEach(environment::setProperty);
        Production.check(environment);
        environment.setProperty(key, "");
        var error = assertThrows(IllegalStateException.class, () -> Production.check(environment));
        assertFalse(error.getMessage().contains("sample-secret"));
    }
}
