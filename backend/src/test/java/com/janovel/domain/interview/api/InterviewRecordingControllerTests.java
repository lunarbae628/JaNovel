package com.janovel.domain.interview.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.http.HttpHeaders.ETAG;
import static org.springframework.http.HttpHeaders.IF_MATCH;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.global.storage.ObjectStorage;
import com.janovel.global.storage.StoredFiles;
import com.jayway.jsonpath.JsonPath;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;

/** 업로드는 별도 트랜잭션으로 커밋되므로 테스트 트랜잭션으로 감싸지 않는다. */
@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class InterviewRecordingControllerTests {

    private static final String QUESTIONS = """
            {"source":"","questions":[{"id":"q-1","prompt":"자기소개를 해 주세요."}],"records":[]}
            """;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private ObjectStorage storage;

    @MockitoSpyBean
    private StoredFiles storedFiles;

    private String key;
    private long userId;
    private long applicationId;

    @BeforeEach
    void setUp() throws Exception {
        storage.ensureBucket();
        userId = testUsers.create();
        key = testUsers.bearerFor(userId);
        applicationId = register(key);
        mvc.perform(put("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, key).header("If-Match", "0")
                .contentType(MediaType.APPLICATION_JSON).content(QUESTIONS)).andExpect(status().isOk());
    }

    private long register(String bearer) throws Exception {
        var result = mvc.perform(post("/api/applications").header(AUTHORIZATION, bearer)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"company\":\"예시 회사\",\"role\":\"백엔드\"}"))
                .andExpect(status().isCreated()).andReturn();
        return ((Number) JsonPath.read(result.getResponse().getContentAsString(StandardCharsets.UTF_8), "$.id")).longValue();
    }

    private String path(String clientId) {
        return "/api/applications/" + applicationId + "/interview/questions/" + clientId + "/recording";
    }

    private ResultActions upload(String bearer, String clientId, String type, byte[] bytes) throws Exception {
        return upload(bearer, clientId, type, bytes, "\"0\"");
    }

    private ResultActions upload(String bearer, String clientId, String type, byte[] bytes, String version) throws Exception {
        MockMultipartHttpServletRequestBuilder request = multipart(org.springframework.http.HttpMethod.PUT, path(clientId));
        if (version != null) {
            request.header(IF_MATCH, version);
        }
        return mvc.perform(request.file(new MockMultipartFile("audio", "a.webm", type, bytes))
                .header(AUTHORIZATION, bearer));
    }

    private UUID currentFile() {
        return jdbc.sql("SELECT recording_file_id FROM interview_questions WHERE application_id = :id AND client_id = 'q-1'")
                .param("id", applicationId).query(UUID.class).single();
    }

    private boolean deleteRequested(UUID id) {
        return jdbc.sql("SELECT delete_requested_at IS NOT NULL FROM stored_files WHERE id = :id")
                .param("id", id).query(Boolean.class).single();
    }

    private boolean hasRecordingInView() throws Exception {
        var body = mvc.perform(get("/api/applications/" + applicationId + "/interview").header(AUTHORIZATION, key))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        return JsonPath.read(body, "$.questions[0].hasRecording");
    }

    @Test
    @DisplayName("녹음을 올리고 서명 주소로 받는다")
    void uploadsAndDownloadsThroughSignedUrl() throws Exception {
        var bytes = new byte[1024];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) i;
        }
        var tag = upload(key, "q-1", "audio/webm;codecs=opus", bytes).andExpect(status().isNoContent())
                .andReturn().getResponse().getHeader(ETAG);
        assertThat(hasRecordingInView()).isTrue();
        var stored = jdbc.sql("SELECT content_type, status FROM stored_files WHERE id = :id").param("id", currentFile())
                .query((row, i) -> row.getString(1) + "/" + row.getString(2)).single();
        assertThat(stored).isEqualTo("audio/webm/ready");

        var response = mvc.perform(get(path("q-1")).header(AUTHORIZATION, key)).andExpect(status().isOk())
                .andExpect(header().string(CACHE_CONTROL, "no-store")).andReturn().getResponse();
        var json = response.getContentAsString(StandardCharsets.UTF_8);
        String version = JsonPath.read(json, "$.version");
        assertThat(tag).isEqualTo("\"" + version + "\"");
        var downloaded = HttpClient.newHttpClient().send(
                HttpRequest.newBuilder(URI.create(JsonPath.read(json, "$.url"))).build(),
                HttpResponse.BodyHandlers.ofByteArray());
        assertThat(downloaded.statusCode()).isEqualTo(200);
        assertThat(downloaded.body()).isEqualTo(bytes);
        var expiresAt = Instant.parse(JsonPath.read(json, "$.expiresAt"));
        assertThat(Duration.between(Instant.now(), expiresAt)).isBetween(Duration.ofMinutes(4), Duration.ofMinutes(5));
    }

    @Test
    @DisplayName("녹음을 교체하면 이전 파일에 삭제 요청이 찍힌다")
    void replacingMarksPreviousFileForDeletion() throws Exception {
        upload(key, "q-1", "audio/webm", new byte[]{1}).andExpect(status().isNoContent());
        var first = currentFile();
        upload(key, "q-1", "audio/ogg", new byte[]{2}, first.toString()).andExpect(status().isNoContent());

        var second = currentFile();
        assertThat(second).isNotEqualTo(first);
        assertThat(deleteRequested(first)).isTrue();
        assertThat(deleteRequested(second)).isFalse();
    }

    @Test
    @DisplayName("녹음을 지우면 연결이 끊기고 삭제 요청이 찍힌다")
    void deletingUnlinksAndMarksFile() throws Exception {
        upload(key, "q-1", "audio/mp4", new byte[]{1}).andExpect(status().isNoContent());
        var file = currentFile();

        mvc.perform(delete(path("q-1")).header(AUTHORIZATION, key).header(IF_MATCH, file))
                .andExpect(status().isNoContent());

        assertThat(deleteRequested(file)).isTrue();
        assertThat(hasRecordingInView()).isFalse();
        mvc.perform(get(path("q-1")).header(AUTHORIZATION, key)).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("RECORDING_NOT_FOUND"));
    }

    @Test
    @DisplayName("다른 탭이 교체한 녹음을 이전 버전으로 지울 수 없다")
    void staleDeleteKeepsReplacement() throws Exception {
        upload(key, "q-1", "audio/webm", new byte[]{1}).andExpect(status().isNoContent());
        var first = currentFile().toString();
        upload(key, "q-1", "audio/webm", new byte[]{2}, first).andExpect(status().isNoContent());
        var second = currentFile();

        mvc.perform(delete(path("q-1")).header(AUTHORIZATION, key).header(IF_MATCH, "\"" + first + "\""))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("RECORDING_CONFLICT"));

        assertThat(currentFile()).isEqualTo(second);
        assertThat(deleteRequested(second)).isFalse();
        assertThat(hasRecordingInView()).isTrue();
    }

    @Test
    @DisplayName("예전 버전이나 최초 저장 조건으로 최신 녹음을 덮어쓰지 않고 실패한 업로드만 정리한다")
    void staleUploadDoesNotReplaceCurrentRecording() throws Exception {
        upload(key, "q-1", "audio/webm", new byte[]{1}).andExpect(status().isNoContent());
        var first = currentFile().toString();
        upload(key, "q-1", "audio/webm", new byte[]{2}, first).andExpect(status().isNoContent());
        var second = currentFile();

        for (String version : new String[]{first, "0"}) {
            upload(key, "q-1", "audio/webm", new byte[]{3}, version)
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("RECORDING_CONFLICT"));
        }

        assertThat(currentFile()).isEqualTo(second);
        assertThat(jdbc.sql("SELECT id FROM stored_files WHERE user_id = :u AND delete_requested_at IS NULL")
                .param("u", userId).query(UUID.class).list()).containsExactly(second);
    }

    @Test
    @DisplayName("녹음 버전이 없는 예전 클라이언트와 잘못된 조건으로는 녹음을 교체하거나 지울 수 없다")
    void missingOrMalformedVersionsCannotChangeRecording() throws Exception {
        upload(key, "q-1", "audio/webm", new byte[]{1}).andExpect(status().isNoContent());
        var first = currentFile();
        for (String version : new String[]{null, "*", "bad-version"}) {
            upload(key, "q-1", "audio/webm", new byte[]{2}, version)
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_RECORDING_VERSION"));
            var request = delete(path("q-1")).header(AUTHORIZATION, key);
            if (version != null) {
                request.header(IF_MATCH, version);
            }
            mvc.perform(request).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("INVALID_RECORDING_VERSION"));
        }
        assertThat(currentFile()).isEqualTo(first);
        assertThat(deleteRequested(first)).isFalse();
    }

    @Test
    @DisplayName("지원하지 않는 형식은 415")
    void rejectsUnsupportedType() throws Exception {
        upload(key, "q-1", "audio/wav", new byte[]{1}).andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.error").value("RECORDING_TYPE_UNSUPPORTED"));
    }

    @Test
    @DisplayName("10MB를 넘으면 413")
    void rejectsTooLarge() throws Exception {
        upload(key, "q-1", "audio/webm", new byte[10 * 1024 * 1024 + 1]).andExpect(status().isContentTooLarge())
                .andExpect(jsonPath("$.error").value("RECORDING_TOO_LARGE"));
    }

    @Test
    @DisplayName("서버에 없는 질문은 404 INTERVIEW_QUESTION_NOT_FOUND")
    void unknownQuestionIsNotFound() throws Exception {
        upload(key, "q-9", "audio/webm", new byte[]{1}).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("INTERVIEW_QUESTION_NOT_FOUND"));
    }

    @Test
    @DisplayName("다른 사용자의 녹음 주소 요청은 404")
    void otherUsersRecordingIsNotFound() throws Exception {
        upload(key, "q-1", "audio/webm", new byte[]{1}).andExpect(status().isNoContent());

        mvc.perform(get(path("q-1")).header(AUTHORIZATION, testUsers.bearer())).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        upload(testUsers.bearer(), "q-1", "audio/webm", new byte[]{1}).andExpect(status().isNotFound());
        mvc.perform(delete(path("q-1")).header(AUTHORIZATION, testUsers.bearer()).header(IF_MATCH, currentFile()))
                .andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("비로그인은 401")
    void requiresLogin() throws Exception {
        mvc.perform(get(path("q-1"))).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("저장소에 올린 뒤 DB 저장이 실패하면 새 파일에 삭제 요청이 찍힌다")
    void marksNewFileWhenDatabaseStepFails() throws Exception {
        doThrow(new IllegalStateException("db down")).when(storedFiles).markReady(any());

        upload(key, "q-1", "audio/webm", new byte[]{1}).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("STORAGE_UNAVAILABLE"));

        var requested = jdbc.sql("SELECT delete_requested_at IS NOT NULL FROM stored_files WHERE user_id = :u")
                .param("u", userId).query(Boolean.class).single();
        assertThat(requested).isTrue();
        assertThat(hasRecordingInView()).isFalse();
    }

    /** 업로드가 질문 행을 잠근 채 멈춘 사이 {@code removal}을 다른 스레드에서 돌리고, 업로드를 풀어 준다. */
    private int uploadWhileRunning(String version, java.util.concurrent.Callable<Object> removal) throws Exception {
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(call -> {
            locked.countDown();
            release.await(10, TimeUnit.SECONDS);
            return call.callRealMethod();
        }).when(storedFiles).markReady(any());
        var upload = CompletableFuture.supplyAsync(() -> {
            try {
                return upload(key, "q-1", "audio/webm", new byte[]{1}, version).andReturn().getResponse().getStatus();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
        var removing = CompletableFuture.supplyAsync(() -> {
            try {
                return removal.call();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        Thread.sleep(500);
        release.countDown();
        removing.get(10, TimeUnit.SECONDS);
        return upload.get(10, TimeUnit.SECONDS);
    }

    private void assertNoLiveRecording() {
        var live = jdbc.sql("""
                SELECT count(*) FROM stored_files WHERE user_id = :u AND delete_requested_at IS NULL AND status = 'ready'
                """).param("u", userId).query(Long.class).single();
        assertThat(live).isZero();
    }

    @Test
    @DisplayName("교체가 질문 행을 잠근 동안 도착한 이전 녹음 삭제도 교체 완료 후 거절한다")
    void deleteWaitingForReplacementChecksVersionAfterLock() throws Exception {
        upload(key, "q-1", "audio/webm", new byte[]{1}).andExpect(status().isNoContent());
        var first = currentFile().toString();
        var uploadStatus = uploadWhileRunning(first, () -> mvc.perform(delete(path("q-1"))
                .header(AUTHORIZATION, key).header(IF_MATCH, first))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("RECORDING_CONFLICT")));
        assertThat(uploadStatus).isEqualTo(204);
        var second = currentFile();
        assertThat(second.toString()).isNotEqualTo(first);
        assertThat(deleteRequested(second)).isFalse();
    }

    @Test
    @DisplayName("업로드 중 질문을 빼고 면접 준비를 저장해도 새 녹음 파일은 삭제 요청이 찍힌다")
    void interviewSaveRemovingQuestionDuringUploadMarksNewFile() throws Exception {
        var removeQuestion = "{\"source\":\"\",\"questions\":[],\"records\":[]}";
        var uploadStatus = uploadWhileRunning("0", () -> mvc.perform(put("/api/applications/" + applicationId + "/interview")
                .header(AUTHORIZATION, key).header("If-Match", "1").contentType(MediaType.APPLICATION_JSON).content(removeQuestion))
                .andExpect(status().isOk()));
        assertThat(uploadStatus).isIn(204, 404);
        assertNoLiveRecording();
    }

    @Test
    @DisplayName("업로드 중 지원 건을 지워도 새 녹음 파일은 삭제 요청이 찍힌다")
    void applicationDeleteDuringUploadMarksNewFile() throws Exception {
        var uploadStatus = uploadWhileRunning("0", () -> mvc.perform(delete("/api/applications/" + applicationId)
                .header(AUTHORIZATION, key)).andExpect(status().isNoContent()));
        assertThat(uploadStatus).isIn(204, 404);
        assertNoLiveRecording();
    }
}
