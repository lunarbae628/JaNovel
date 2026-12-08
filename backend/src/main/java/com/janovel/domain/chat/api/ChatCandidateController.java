package com.janovel.domain.chat.api;

import com.janovel.domain.chat.app.ChatCandidates;
import com.janovel.domain.chat.dto.ChatCandidateSelection;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "AI 채팅")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
public class ChatCandidateController {

    private final ChatCandidates candidates;

    public ChatCandidateController(ChatCandidates candidates) {
        this.candidates = candidates;
    }

    @Operation(summary = "채팅의 경험 후보 처리",
            description = "고른 후보를 내 경험에 저장한다. 빈 목록으로 후보를 닫는다. 이미 처리한 후보는 현재 상태를 반환한다.")
    @ApiResponse(responseCode = "200", description = "후보 처리 상태와 새로 저장하거나 건너뛴 경험 수")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST. 키 목록 오류 또는 없는 키. EXPERIENCE_LIMIT_EXCEEDED. 계정당 500개 초과")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "CHAT_NOT_FOUND. 후보 메시지가 없거나 다른 계정의 메시지")
    @PostMapping("/api/chat-messages/{messageId}/experience-candidates")
    public ResponseEntity<ChatCandidateSelection.Result> resolve(
            @LoginUser long userId, @PathVariable long messageId, @Valid @RequestBody ChatCandidateSelection request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(candidates.resolve(userId, messageId, request));
    }
}
