package com.janovel.domain.chat.api;

import com.janovel.domain.chat.app.ChatMessages;
import com.janovel.domain.chat.dto.ChatMessageView;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "AI 채팅", description = "자소서 문항과 내 경험 정리 대화를 관리한다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
public class ChatController {

    private final ChatMessages messages;

    public ChatController(ChatMessages messages) {
        this.messages = messages;
    }

    @Operation(summary = "문항 대화 조회", description = "해당 문항의 최근 메시지 200개와 구절별 피드백, 지난 항목의 개선 여부를 오래된 순서로 조회한다.")
    @ApiResponse(responseCode = "200", description = "문항 대화 메시지 목록. 답변의 모델 ID는 local 프로필에서만 제공한다.")
    @ApiResponse(responseCode = "400", description = "문항 번호 형식 오류")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "CHAT_NOT_FOUND. 없거나 내 것이 아닌 문항")
    @GetMapping("/api/questions/{questionId}/chat")
    public ResponseEntity<List<ChatMessageView>> questionChat(@LoginUser long userId, @PathVariable long questionId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(messages.list(userId, questionId));
    }

    @Operation(summary = "내 경험 정리 대화 조회", description = "최근 메시지 200개를 오래된 순서로 조회한다.")
    @ApiResponse(responseCode = "200", description = "내 경험 정리 대화 메시지 목록. 답변의 모델 ID는 local 프로필에서만 제공한다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요 또는 토큰 만료")
    @GetMapping("/api/experience-chat")
    public ResponseEntity<List<ChatMessageView>> experienceChat(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(messages.list(userId, null));
    }

    @Operation(summary = "문항 대화 삭제", description = "해당 문항의 모든 대화 메시지를 삭제한다.")
    @ApiResponse(responseCode = "204", description = "대화 삭제 완료")
    @ApiResponse(responseCode = "400", description = "문항 번호 형식 오류")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "CHAT_NOT_FOUND. 없거나 내 것이 아닌 문항")
    @DeleteMapping("/api/questions/{questionId}/chat")
    public ResponseEntity<Void> deleteQuestionChat(@LoginUser long userId, @PathVariable long questionId) {
        messages.delete(userId, questionId);
        return ResponseEntity.noContent().build();
    }

    @Operation(summary = "내 경험 정리 대화 삭제", description = "내 경험 정리 대화 전체를 삭제한다. 저장한 경험은 남는다.")
    @ApiResponse(responseCode = "204", description = "대화 삭제 완료")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요 또는 토큰 만료")
    @DeleteMapping("/api/experience-chat")
    public ResponseEntity<Void> deleteExperienceChat(@LoginUser long userId) {
        messages.delete(userId, null);
        return ResponseEntity.noContent().build();
    }
}
