package com.janovel.domain.chat.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;

@Schema(description = "보낼 메시지. 내 경험 정리 대화는 clientId, text와 선택한 model만 사용한다.")
public record ChatSend(
        @Schema(description = "계정별 요청 키. 같은 키로 재전송한 답변은 한 번만 집계한다.")
        @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId,
        @Schema(allowableValues = {"chat", "draft"}) String kind,
        @NotBlank @Size(max = 4000) @Pattern(regexp = "[^\\x00]*") String text,
        @Schema(description = "현재 보고 있는 작성 본문", maxLength = 100000) String baseText,
        @Schema(description = "현재 보고 있는 버전 또는 스냅샷", maxLength = 100) String source,
        @Schema(description = "초안 생성에 사용할 경험의 클라이언트 ID 목록") List<String> experienceIds,
        @Schema(description = "생략하면 작업별 기본 모델로 보낸다.",
                allowableValues = {"gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"}) String model
) {
}
