package com.janovel.domain.chat.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

@Schema(description = "문항 또는 내 경험 정리 대화에 저장한 메시지")
public record ChatMessageView(
        long id,
        String clientId,
        @Schema(allowableValues = {"user", "assistant"}) String role,
        @Schema(allowableValues = {"chat", "draft", "experience"}) String kind,
        @Schema(description = "AI 답변을 만든 구현", allowableValues = {"janovel", "preview", "codex"}) String responder,
        @JsonInclude(JsonInclude.Include.NON_NULL)
        @Schema(description = "local 프로필에서만 제공하는 답변의 모델 ID. 사용자 메시지, 예시, 모델 기록이 없는 답변에는 포함하지 않는다.") String model,
        String text,
        @Schema(description = "비교할 자소서 본문") String candidate,
        @Schema(description = "메시지를 보낼 때의 작성 본문") String baseText,
        @Schema(description = "메시지를 보낼 때 보고 있던 버전 또는 스냅샷") String source,
        List<UsedExperience> usedExperiences,
        List<ExperienceCandidate> experienceCandidates,
        @Schema(allowableValues = {"none", "pending", "saved", "dismissed"}) String candidatesStatus,
        @Schema(description = "문항 채팅 작업", allowableValues = {"feedback", "answer", "proofread", "extract"}) String action,
        @Schema(description = "피드백 응답의 구절별 조언과 지난 항목의 개선 여부") WritingFeedback feedback,
        Instant createdAt
) {
}
