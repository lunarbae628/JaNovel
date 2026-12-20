package com.janovel.domain.chat.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;

@Schema(description = "보낼 메시지. 내 경험 정리 대화는 clientId, text, responder와 로컬에서 선택한 model만 사용한다.")
public record ChatSend(
        @Schema(description = "계정별 요청 키. 같은 키로 재전송한 답변은 한 번만 집계한다.")
        @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId,
        @Schema(allowableValues = {"chat", "draft"}) String kind,
        @NotBlank @Size(max = 4000) @Pattern(regexp = "[^\\x00]*") String text,
        @Schema(description = "현재 보고 있는 작성 본문", maxLength = 100000) String baseText,
        @Schema(description = "현재 보고 있는 버전 또는 스냅샷", maxLength = 100) String source,
        @Schema(description = "초안 생성에 사용할 경험의 클라이언트 ID 목록") List<String> experienceIds,
        @Schema(description = "local 프로필에서만 모델을 선택할 수 있다. 생략하거나 그 외 환경이면 작업별 기본 모델로 보낸다. 허용 목록 밖의 값은 거절한다.",
                allowableValues = {"gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"}) String model,
        @Schema(description = "문항 chat의 선택 작업. 피드백·답변 반영·맞춤법·경험 추출은 본문과 draft:server-version-{id}가 필요하다.",
                allowableValues = {"feedback", "answer", "proofread", "extract"}) String action,
        @Schema(allowableValues = {"janovel", "codex"}) @Pattern(regexp = "janovel|codex") String responder
) {
    public ChatSend(String clientId, String kind, String text, String baseText, String source,
                    List<String> experienceIds, String model, String action) {
        this(clientId, kind, text, baseText, source, experienceIds, model, action, null);
    }

    public ChatSend(String clientId, String kind, String text, String baseText, String source,
                    List<String> experienceIds, String model) {
        this(clientId, kind, text, baseText, source, experienceIds, model, null);
    }
}
