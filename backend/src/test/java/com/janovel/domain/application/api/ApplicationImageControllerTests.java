package com.janovel.domain.application.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.global.storage.ObjectStorage;
import com.jayway.jsonpath.JsonPath;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class ApplicationImageControllerTests {

    private static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJWEAAAAASUVORK5CYII=");

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    @MockitoSpyBean
    private ObjectStorage storage;

    private String key;
    private String applicationPath;
    private long userId;
    private long applicationId;

    @BeforeEach
    void createApplication() throws Exception {
        storage.ensureBucket();
        userId = testUsers.create();
        key = testUsers.bearerFor(userId);
        var created = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"company":"이미지 공고 회사","role":"백엔드"}
                                """))
                .andExpect(status().isCreated()).andReturn().getResponse();
        applicationPath = created.getHeader("Location");
        applicationId = ((Number) JsonPath.read(created.getContentAsString(StandardCharsets.UTF_8), "$.id")).longValue();
    }

    @Test
    @DisplayName("이미지를 올리면 상세에 표시되고 5분짜리 서명 주소로 같은 파일을 받는다")
    void uploadsAndDownloadsImage() throws Exception {
        upload(key, "image/png", PNG).andExpect(status().isNoContent());
        detail(true);

        var link = mvc.perform(get(imagePath()).header(AUTHORIZATION, key))
                .andExpect(status().isOk()).andExpect(header().string(CACHE_CONTROL, "no-store"))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        var downloaded = HttpClient.newHttpClient().send(
                HttpRequest.newBuilder(URI.create(JsonPath.read(link, "$.url"))).timeout(Duration.ofSeconds(10)).build(),
                HttpResponse.BodyHandlers.ofByteArray());
        assertThat(downloaded.statusCode()).isEqualTo(200);
        assertThat(downloaded.body()).isEqualTo(PNG);
        assertThat(downloaded.headers().firstValue("Content-Type")).contains("image/png");
        var expiry = Instant.parse(JsonPath.read(link, "$.expiresAt"));
        assertThat(Duration.between(Instant.now(), expiry)).isBetween(Duration.ofMinutes(4), Duration.ofMinutes(5));
    }

    @Test
    @DisplayName("공고 이미지를 교체하거나 지우면 이전 파일에 삭제 요청을 남긴다")
    void replacesAndDeletesImage() throws Exception {
        upload(key, "image/png", PNG).andExpect(status().isNoContent());
        var first = currentFile();
        upload(key, "image/png", PNG).andExpect(status().isNoContent());
        var second = currentFile();

        assertThat(second).isNotEqualTo(first);
        assertThat(deleteRequested(first)).isTrue();
        assertThat(deleteRequested(second)).isFalse();

        mvc.perform(delete(imagePath()).header(AUTHORIZATION, key)).andExpect(status().isNoContent());
        assertThat(deleteRequested(second)).isTrue();
        detail(false);
        mvc.perform(get(imagePath()).header(AUTHORIZATION, key)).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("IMAGE_NOT_FOUND"));
        mvc.perform(delete(imagePath()).header(AUTHORIZATION, key)).andExpect(status().isNoContent());
    }

    @Test
    @DisplayName("지원 건을 지울 때 연결된 이미지 파일도 삭제를 요청한다")
    void applicationDeletionMarksImage() throws Exception {
        upload(key, "image/png", PNG).andExpect(status().isNoContent());
        var file = currentFile();

        mvc.perform(delete(applicationPath).header(AUTHORIZATION, key).header("If-Match", "0"))
                .andExpect(status().isNoContent());
        assertThat(deleteRequested(file)).isTrue();
    }

    @Test
    @DisplayName("이미지 저장소가 실패하면 503이고 예약한 파일에 삭제 요청이 찍힌다")
    void failedUploadMarksReservation() throws Exception {
        upload(key, "image/png", PNG).andExpect(status().isNoContent());
        var original = currentFile();
        doThrow(new IllegalStateException("MinIO 오류")).when(storage).put(anyString(), anyString(), anyLong(), any());

        upload(key, "image/png", PNG).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("IMAGE_STORAGE_UNAVAILABLE"));
        assertThat(currentFile()).isEqualTo(original);
        assertThat(deleteRequested(original)).isFalse();
        var requested = jdbc.sql("""
                SELECT delete_requested_at IS NOT NULL FROM stored_files
                WHERE user_id = :userId AND purpose = 'posting_image' AND status = 'uploading'
                """).param("userId", userId).query(Boolean.class).single();
        assertThat(requested).isTrue();
        detail(true);
    }

    @Test
    @DisplayName("다른 사용자는 이미지를 읽거나 교체하거나 삭제할 수 없다")
    void rejectsOtherUsers() throws Exception {
        upload(key, "image/png", PNG).andExpect(status().isNoContent());
        String other = testUsers.bearer();
        mvc.perform(get(imagePath()).header(AUTHORIZATION, other)).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        upload(other, "image/png", PNG).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        mvc.perform(delete(imagePath()).header(AUTHORIZATION, other)).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
    }

    @Test
    @DisplayName("지원하지 않는 이미지 형식은 400, 10MB를 넘긴 이미지는 413으로 거절한다")
    void rejectsUnsupportedTypeAndSize() throws Exception {
        upload(key, "image/gif", new byte[]{1}).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("IMAGE_TYPE_UNSUPPORTED"));
        upload(key, "image/png", new byte[10 * 1024 * 1024 + 1]).andExpect(status().isContentTooLarge());
    }

    private String imagePath() {
        return applicationPath + "/image";
    }

    private ResultActions upload(String bearer, String type, byte[] bytes) throws Exception {
        return mvc.perform(multipart(HttpMethod.PUT, imagePath())
                .file(new MockMultipartFile("image", "posting.png", type, bytes))
                .header(AUTHORIZATION, bearer));
    }

    private void detail(boolean hasImage) throws Exception {
        mvc.perform(get(applicationPath).header(AUTHORIZATION, key)).andExpect(status().isOk())
                .andExpect(jsonPath("$.hasImage").value(hasImage)).andExpect(jsonPath("$.version").value(0));
    }

    private UUID currentFile() {
        return jdbc.sql("SELECT source_image_file_id FROM applications WHERE id = :id")
                .param("id", applicationId).query(UUID.class).single();
    }

    private boolean deleteRequested(UUID file) {
        return jdbc.sql("SELECT delete_requested_at IS NOT NULL FROM stored_files WHERE id = :id")
                .param("id", file).query(Boolean.class).single();
    }
}
