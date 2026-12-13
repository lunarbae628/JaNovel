package com.janovel.global.storage;

import static org.assertj.core.api.Assertions.assertThat;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 예약은 별도 트랜잭션으로 커밋되므로 테스트 트랜잭션으로 감싸지 않는다. */
@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
class StoredFileCleanupTests {

    private static final byte[] AUDIO = {1, 2, 3, 4};

    private final HttpClient http = HttpClient.newHttpClient();

    @Autowired
    private ObjectStorage storage;

    @Autowired
    private StoredFiles storedFiles;

    @Autowired
    private StoredFileCleanup cleanup;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private DataSource dataSource;

    @BeforeEach
    void prepareBucket() {
        storage.ensureBucket();
    }

    @Test
    @DisplayName("백업 세션이 잠금을 가진 동안 삭제 요청을 받고 잠금 해제 후에만 객체와 행을 지운다")
    void postponesCleanupDuringBackup() throws Exception {
        var file = upload(testUsers.create());
        storedFiles.markReady(file.id());
        try (var connection = dataSource.getConnection(); var sql = connection.createStatement()) {
            sql.execute("SELECT pg_advisory_lock(7261543952)");
            try {
                storedFiles.requestDelete(List.of(file.id()));
                cleanup.run(Instant.now());

                assertThat(rowExists(file.id())).isTrue();
                assertThat(objectStatus(file.objectKey())).isEqualTo(200);
            } finally {
                sql.execute("SELECT pg_advisory_unlock(7261543952)");
            }
        }

        cleanup.run(Instant.now());

        assertThat(rowExists(file.id())).isFalse();
        assertThat(objectStatus(file.objectKey())).isEqualTo(404);
        assertThat(jdbc.sql("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted")
                .query(Long.class).single()).isZero();
    }

    @Test
    @DisplayName("삭제 요청된 파일의 객체와 행을 지운다")
    void removesFilesRequestedForDeletion() throws Exception {
        var file = upload(testUsers.create());
        storedFiles.markReady(file.id());
        storedFiles.requestDelete(List.of(file.id()));

        cleanup.run(Instant.now());

        assertThat(rowExists(file.id())).isFalse();
        assertThat(objectStatus(file.objectKey())).isEqualTo(404);
    }

    @Test
    @DisplayName("1시간 넘은 uploading 행과 객체를 지운다")
    void removesStaleUploads() throws Exception {
        var userId = testUsers.create();
        var stale = upload(userId);
        var recent = upload(userId);
        age(stale.id(), Duration.ofHours(2));
        age(recent.id(), Duration.ofMinutes(10));

        cleanup.run(Instant.now());

        assertThat(rowExists(stale.id())).isFalse();
        assertThat(objectStatus(stale.objectKey())).isEqualTo(404);
        assertThat(rowExists(recent.id())).isTrue();
        assertThat(objectStatus(recent.objectKey())).isEqualTo(200);
    }

    @Test
    @DisplayName("저장소 삭제가 실패하면 행을 남겨 다음 회차에 다시 지운다")
    void keepsRowWhenStorageDeleteFails() throws Exception {
        var file = upload(testUsers.create());
        storedFiles.requestDelete(List.of(file.id()));

        new StoredFileCleanup(storedFiles, new FailingStorage(), dataSource).run(Instant.now());
        assertThat(rowExists(file.id())).isTrue();

        cleanup.run(Instant.now());
        assertThat(rowExists(file.id())).isFalse();
        assertThat(objectStatus(file.objectKey())).isEqualTo(404);
    }

    @Test
    @DisplayName("예약한 파일은 사용자·용도별 객체 키를 받는다")
    void reserveBuildsObjectKey() {
        var userId = testUsers.create();

        var file = storedFiles.reserve(userId, FilePurpose.INTERVIEW_RECORDING, "audio/webm", AUDIO.length);

        assertThat(file.objectKey()).isEqualTo("users/" + userId + "/interview_recording/" + file.id());
        assertThat(file.status()).isEqualTo("uploading");
        assertThat(file.sizeBytes()).isEqualTo(AUDIO.length);
    }

    private StoredFile upload(long userId) {
        var file = storedFiles.reserve(userId, FilePurpose.INTERVIEW_RECORDING, "audio/webm", AUDIO.length);
        storage.put(file.objectKey(), file.contentType(), file.sizeBytes(), new ByteArrayInputStream(AUDIO));
        return file;
    }

    private void age(UUID id, Duration age) {
        jdbc.sql("UPDATE stored_files SET created_at = :createdAt WHERE id = :id")
                .param("createdAt", Timestamp.from(Instant.now().minus(age)))
                .param("id", id)
                .update();
    }

    private boolean rowExists(UUID id) {
        return jdbc.sql("SELECT count(*) FROM stored_files WHERE id = :id").param("id", id)
                .query(Long.class).single() > 0;
    }

    private int objectStatus(String key) throws Exception {
        var request = HttpRequest.newBuilder(storage.presignGet(key, Duration.ofMinutes(1))).GET().build();
        return http.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
    }

    private static final class FailingStorage implements ObjectStorage {

        @Override
        public void put(String key, String contentType, long size, InputStream body) {
            throw new IllegalStateException("저장소에 연결할 수 없습니다.");
        }

        @Override
        public void delete(String key) {
            throw new IllegalStateException("저장소에 연결할 수 없습니다.");
        }

        @Override
        public URI presignGet(String key, Duration ttl) {
            throw new IllegalStateException("저장소에 연결할 수 없습니다.");
        }

        @Override
        public void ensureBucket() {
            throw new IllegalStateException("저장소에 연결할 수 없습니다.");
        }
    }
}
