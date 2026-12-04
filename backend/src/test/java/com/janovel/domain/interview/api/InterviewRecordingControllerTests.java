package com.janovel.domain.interview.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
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
        MockMultipartHttpServletRequestBuilder request = multipart(org.springframework.http.HttpMethod.PUT, path(clientId));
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
        upload(key, "q-1", "audio/webm;codecs=opus", bytes).andExpect(status().isNoContent());
        assertThat(hasRecordingInView()).isTrue();
        var stored = jdbc.sql("SELECT content_type, status FROM stored_files WHERE id = :id").param("id", currentFile())
                .query((row, i) -> row.getString(1) + "/" + row.getString(2)).single();
        assertThat(stored).isEqualTo("audio/webm/ready");

        var response = mvc.perform(get(path("q-1")).header(AUTHORIZATION, key)).andExpect(status().isOk())
                .andExpect(header().string(CACHE_CONTROL, "no-store")).andReturn().getResponse();
        var json = response.getContentAsString(StandardCharsets.UTF_8);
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
        upload(key, "q-1", "audio/ogg", new byte[]{2}).andExpect(status().isNoContent());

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

        mvc.perform(delete(path("q-1")).header(AUTHORIZATION, key)).andExpect(status().isNoContent());

        assertThat(deleteRequested(file)).isTrue();
        assertThat(hasRecordingInView()).isFalse();
        mvc.perform(get(path("q-1")).header(AUTHORIZATION, key)).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("RECORDING_NOT_FOUND"));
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
        mvc.perform(delete(path("q-1")).header(AUTHORIZATION, testUsers.bearer())).andExpect(status().isNotFound());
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
    private int uploadWhileRunning(java.util.concurrent.Callable<Object> removal) throws Exception {
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(call -> {
            locked.countDown();
            release.await(10, TimeUnit.SECONDS);
            return call.callRealMethod();
        }).when(storedFiles).markReady(any());
        var upload = CompletableFuture.supplyAsync(() -> {
            try {
                return upload(key, "q-1", "audio/webm", new byte[]{1}).andReturn().getResponse().getStatus();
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
    @DisplayName("업로드 중 질문을 빼고 면접 준비를 저장해도 새 녹음 파일은 삭제 요청이 찍힌다")
    void interviewSaveRemovingQuestionDuringUploadMarksNewFile() throws Exception {
        var removeQuestion = "{\"source\":\"\",\"questions\":[],\"records\":[]}";
        var uploadStatus = uploadWhileRunning(() -> mvc.perform(put("/api/applications/" + applicationId + "/interview")
                .header(AUTHORIZATION, key).header("If-Match", "1").contentType(MediaType.APPLICATION_JSON).content(removeQuestion))
                .andExpect(status().isOk()));
        assertThat(uploadStatus).isIn(204, 404);
        assertNoLiveRecording();
    }

    @Test
    @DisplayName("업로드 중 지원 건을 지워도 새 녹음 파일은 삭제 요청이 찍힌다")
    void applicationDeleteDuringUploadMarksNewFile() throws Exception {
        var uploadStatus = uploadWhileRunning(() -> mvc.perform(delete("/api/applications/" + applicationId)
                .header(AUTHORIZATION, key)).andExpect(status().isNoContent()));
        assertThat(uploadStatus).isIn(204, 404);
        assertNoLiveRecording();
    }
}
