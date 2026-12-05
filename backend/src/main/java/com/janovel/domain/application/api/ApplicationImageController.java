package com.janovel.domain.application.api;

import com.janovel.domain.application.app.PostingImages;
import com.janovel.domain.application.dto.PostingImageLink;
import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.io.IOException;
import java.util.List;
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
import org.springframework.web.multipart.MultipartFile;

@Tag(name = "공고 이미지")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/applications/{id}/image")
public class ApplicationImageController {

    private static final long MAX_BYTES = 10L * 1024 * 1024;
    private static final List<String> IMAGE_TYPES = List.of("image/png", "image/jpeg", "image/webp");

    private final PostingImages images;

    public ApplicationImageController(PostingImages images) {
        this.images = images;
    }

    @Operation(summary = "공고 이미지 올리기",
            description = "`image` 파트로 PNG·JPEG·WebP 이미지 하나를 최대 10 MiB까지 올린다. 교체하면 이전 파일은 삭제를 요청한다.")
    @ApiResponse(responseCode = "204", description = "올렸다.")
    @ApiResponse(responseCode = "400", description = "`IMAGE_TYPE_UNSUPPORTED`: 지원하지 않는 형식. `INVALID_REQUEST`: 이미지 파트 없음.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "413", description = "`POSTING_IMAGE_TOO_LARGE`: 이미지는 최대 10 MiB")
    @ApiResponse(responseCode = "503", description = "`IMAGE_STORAGE_UNAVAILABLE`: 이미지 저장 실패")
    @PutMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Void> upload(@LoginUser long userId, @PathVariable long id,
            @Parameter(description = "공고 이미지 파일") @RequestPart("image") MultipartFile image) throws IOException {
        String type = image.getContentType();
        if (type == null || !IMAGE_TYPES.contains(type)) {
            throw new CustomException(ApplicationErrorCode.IMAGE_TYPE_UNSUPPORTED);
        }
        if (image.getSize() > MAX_BYTES) {
            throw new CustomException(PostingErrorCode.POSTING_IMAGE_TOO_LARGE);
        }
        try (var body = image.getInputStream()) {
            images.upload(userId, id, type, image.getSize(), body);
        }
        return ResponseEntity.noContent().build();
    }

    @Operation(summary = "공고 이미지 서명 주소 받기", description = "5분 동안 다운로드할 수 있는 주소를 준다.")
    @ApiResponse(responseCode = "200", description = "서명된 주소와 만료 시각")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건. `IMAGE_NOT_FOUND`: 연결된 이미지 없음.")
    @GetMapping
    public ResponseEntity<PostingImageLink> link(@LoginUser long userId, @PathVariable long id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(images.link(userId, id));
    }

    @Operation(summary = "공고 이미지 삭제", description = "이미지 연결을 끊고 삭제를 요청한다. 연결된 이미지가 없어도 성공한다.")
    @ApiResponse(responseCode = "204", description = "이미지 연결이 없다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @DeleteMapping
    public ResponseEntity<Void> delete(@LoginUser long userId, @PathVariable long id) {
        images.delete(userId, id);
        return ResponseEntity.noContent().build();
    }
}
