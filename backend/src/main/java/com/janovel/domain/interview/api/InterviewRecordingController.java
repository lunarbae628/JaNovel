package com.janovel.domain.interview.api;

import com.janovel.domain.interview.app.InterviewRecordings;
import com.janovel.domain.interview.dto.RecordingLink;
import com.janovel.domain.interview.exception.InterviewErrorCode;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.exception.CustomException;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.io.IOException;
import java.util.Locale;
import java.util.Set;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartFile;

@Tag(name = "면접 녹음", description = "면접 질문마다 녹음 하나를 올리고, 서명된 주소로 내려받고, 지운다. 질문은 먼저 면접 준비 저장으로 만들어 둔다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/applications/{id}/interview/questions/{clientId}/recording")
public class InterviewRecordingController {

    static final long MAX_BYTES = 10L * 1024 * 1024;
    private static final Set<String> TYPES = Set.of("audio/webm", "audio/ogg", "audio/mp4");

    private final InterviewRecordings recordings;

    public InterviewRecordingController(InterviewRecordings recordings) {
        this.recordings = recordings;
    }

    @Operation(summary = "녹음 올리기",
            description = "`multipart/form-data`의 `audio` 파트 한 개(webm·ogg·mp4, 최대 10 MiB)를 올린다. 이미 녹음이 있으면 바꾸고 이전 파일은 삭제를 요청한다. `codecs` 같은 콘텐츠 타입 매개변수는 떼고 저장한다.")
    @ApiResponse(responseCode = "204", description = "올렸다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: `audio` 파트가 없다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건. `INTERVIEW_QUESTION_NOT_FOUND`: 서버에 없는 질문")
    @ApiResponse(responseCode = "413", description = "`RECORDING_TOO_LARGE`: 파일이 10 MiB를 넘는다.")
    @ApiResponse(responseCode = "415", description = "`RECORDING_TYPE_UNSUPPORTED`: webm·ogg·mp4가 아니다.")
    @ApiResponse(responseCode = "503", description = "`STORAGE_UNAVAILABLE`: 저장하지 못했다. 다시 시도한다.")
    @PutMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Void> upload(
            @LoginUser long userId, @PathVariable long id, @PathVariable String clientId,
            @Parameter(description = "녹음 파일. 파트 이름은 `audio`") @RequestPart("audio") MultipartFile audio)
            throws IOException {
        var type = baseType(audio.getContentType());
        if (!TYPES.contains(type)) {
            throw new CustomException(InterviewErrorCode.RECORDING_TYPE_UNSUPPORTED);
        }
        if (audio.getSize() > MAX_BYTES) {
            throw new MaxUploadSizeExceededException(MAX_BYTES);
        }
        try (var body = audio.getInputStream()) {
            recordings.upload(userId, id, clientId, type, audio.getSize(), body);
        }
        return ResponseEntity.noContent().build();
    }

    @Operation(summary = "녹음 주소 받기", description = "5분 동안 쓸 수 있는 서명된 GET 주소를 준다. 브라우저가 이 주소로 바로 내려받는다.")
    @ApiResponse(responseCode = "200", description = "서명된 주소와 만료 시각")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`, `INTERVIEW_QUESTION_NOT_FOUND`: 없는 지원 건·질문. `RECORDING_NOT_FOUND`: 올린 녹음이 없다.")
    @GetMapping
    public ResponseEntity<RecordingLink> link(@LoginUser long userId, @PathVariable long id,
                                              @PathVariable String clientId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(recordings.link(userId, id, clientId));
    }

    @Operation(summary = "녹음 지우기", description = "질문과 녹음의 연결을 끊고 파일은 삭제를 요청한다. 녹음이 없어도 성공으로 본다.")
    @ApiResponse(responseCode = "204", description = "지웠다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`, `INTERVIEW_QUESTION_NOT_FOUND`: 없는 지원 건·질문")
    @DeleteMapping
    public ResponseEntity<Void> delete(@LoginUser long userId, @PathVariable long id, @PathVariable String clientId) {
        recordings.delete(userId, id, clientId);
        return ResponseEntity.noContent().build();
    }

    private static String baseType(String contentType) {
        if (contentType == null) {
            return "";
        }
        int semicolon = contentType.indexOf(';');
        return (semicolon < 0 ? contentType : contentType.substring(0, semicolon)).trim().toLowerCase(Locale.ROOT);
    }
}
