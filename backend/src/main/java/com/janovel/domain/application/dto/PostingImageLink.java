package com.janovel.domain.application.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.net.URI;
import java.time.Instant;

@Schema(description = "공고 이미지 서명 주소")
public record PostingImageLink(
        @Schema(description = "공고 이미지 GET 주소") URI url,
        @Schema(description = "주소가 만료되는 시각") Instant expiresAt) {
}
