package com.janovel.domain.interview.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.net.URI;
import java.time.Instant;
import java.util.UUID;

@Schema(description = "녹음을 내려받는 서명된 주소")
public record RecordingLink(
        @Schema(description = "브라우저가 로그인 없이 바로 GET할 수 있는 주소") URI url,
        @Schema(description = "이 주소가 만료되는 시각") Instant expiresAt,
        @Schema(description = "교체·삭제할 때 If-Match에 보낼 녹음 버전") UUID version) {
}
