package com.janovel.domain.improvement.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@Schema(description = "작성자 정보 없이 보내는 개선 요청")
public record ImprovementWrite(
        @Schema(description = "재시도할 때 유지하는 임의의 요청 번호") @NotNull UUID requestId,
        @Schema(description = "의견 본문") @NotNull @Size(min = 1, max = 1000) String content) {

    @JsonIgnore
    @AssertTrue
    public boolean isValidContent() {
        return content != null && content.indexOf('\0') < 0 && StandardCharsets.UTF_8.newEncoder().canEncode(content)
                && content.codePoints().anyMatch(c -> !Character.isWhitespace(c) && !Character.isSpaceChar(c) && c != 0xFEFF);
    }
}
