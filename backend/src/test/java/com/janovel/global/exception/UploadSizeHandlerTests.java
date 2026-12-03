package com.janovel.global.exception;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class UploadSizeHandlerTests {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    @Test
    @DisplayName("공고 이미지 업로드 한도 초과는 POSTING_IMAGE_TOO_LARGE로 응답한다")
    void postingImageKeepsItsCode() {
        var response = handler.handleUploadSizeExceeded(new MockHttpServletRequest("POST", "/api/postings/import-image"));

        assertThat(response.getStatusCode().value()).isEqualTo(413);
        assertThat(response.getBody().error()).isEqualTo("POSTING_IMAGE_TOO_LARGE");
    }

    @Test
    @DisplayName("녹음 업로드 한도 초과는 RECORDING_TOO_LARGE로 응답한다")
    void recordingUsesItsOwnCode() {
        var response = handler.handleUploadSizeExceeded(
                new MockHttpServletRequest("PUT", "/api/applications/1/interview/questions/q-1/recording"));

        assertThat(response.getBody().error()).isEqualTo("RECORDING_TOO_LARGE");
    }
}
