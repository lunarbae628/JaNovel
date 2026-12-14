package com.janovel.domain.chat.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

@Schema(description = "문항 또는 내 경험 정리 대화에 저장한 메시지")
public record ChatMessageView(
        long id,
        String clientId,
        @Schema(allowableValues = {"user", "assistant"}) String role,
        @Schema(allowableValues = {"chat", "draft", "experience"}) String kind,
        @Schema(description = "AI 답변을 만든 구현", allowableValues = {"janovel", "preview"}) String responder,
        @Schema(description = "호출에 사용한 모델 ID. 사용자 메시지와 예시, 과거 미기록 답변은 비어 있다.") String model,
        String text,
        @Schema(description = "비교할 자소서 본문") String candidate,
        @Schema(description = "메시지를 보낼 때의 작성 본문") String baseText,
        @Schema(description = "메시지를 보낼 때 보고 있던 버전 또는 스냅샷") String source,
        List<UsedExperience> usedExperiences,
        List<ExperienceCandidate> experienceCandidates,
        @Schema(allowableValues = {"none", "pending", "saved", "dismissed"}) String candidatesStatus,
        Instant createdAt
) {
}
