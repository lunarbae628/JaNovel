package com.janovel.global.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import com.janovel.TestcontainersConfiguration;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@Import(TestcontainersConfiguration.class)
@SpringBootTest
class ObjectStorageTests {

    private final HttpClient http = HttpClient.newHttpClient();

    @Autowired
    private ObjectStorage storage;

    @BeforeEach
    void prepareBucket() {
        storage.ensureBucket();
    }

    @Test
    @DisplayName("올린 객체를 서명 주소로 받는다")
    void putThenPresignedGet() throws Exception {
        var key = "tests/" + UUID.randomUUID();
        var body = "녹음 내용".getBytes(StandardCharsets.UTF_8);
        storage.put(key, "audio/webm", body.length, new ByteArrayInputStream(body));

        var response = get(storage.presignGet(key, Duration.ofMinutes(5)));

        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.body()).isEqualTo(body);
    }

    @Test
    @DisplayName("서명을 바꾸면 거절된다")
    void tamperedSignatureIsRejected() throws Exception {
        var key = "tests/" + UUID.randomUUID();
        var body = "녹음".getBytes(StandardCharsets.UTF_8);
        storage.put(key, "audio/webm", body.length, new ByteArrayInputStream(body));
        var signed = storage.presignGet(key, Duration.ofMinutes(5)).toString();

        var tampered = signed.replaceFirst("X-Amz-Signature=[0-9a-f]+", "X-Amz-Signature=" + "0".repeat(64));

        assertThat(tampered).isNotEqualTo(signed);
        assertThat(get(URI.create(tampered)).statusCode()).isEqualTo(403);
    }

    @Test
    @DisplayName("없는 객체 삭제는 성공한다")
    void deletingMissingObjectSucceeds() {
        storage.delete("tests/" + UUID.randomUUID());
    }

    @Test
    @DisplayName("저장소에 닿지 않으면 버킷 준비는 경고만 남긴다")
    void unreachableStorageOnlyWarnsOnReady() {
        var properties = new StorageProperties("http://127.0.0.1:1", null, "janovel", "key", "secret", "us-east-1");

        try (var unreachable = new S3ObjectStorage(properties)) {
            assertThatCode(unreachable::prepareBucket).doesNotThrowAnyException();
        }
    }

    private HttpResponse<byte[]> get(URI uri) throws Exception {
        return http.send(HttpRequest.newBuilder(uri).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
    }
}
