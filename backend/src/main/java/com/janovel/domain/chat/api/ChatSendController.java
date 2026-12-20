package com.janovel.domain.chat.api;

import com.janovel.domain.chat.app.ChatSender;
import com.janovel.domain.chat.dto.ChatExchange;
import com.janovel.domain.chat.dto.ChatSend;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.headers.Header;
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

@Tag(name = "AI 채팅", description = "자소서 문항과 내 경험 정리 대화를 관리한다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
public class ChatSendController {

    private final ChatSender sender;

    public ChatSendController(ChatSender sender) {
        this.sender = sender;
    }

    @Operation(summary = "문항 대화 메시지 보내기", description = "문항 대화, 초안, 작성 중인 버전의 피드백·재검토, 답변 반영, 맞춤법 검사, 경험 추출을 요청한다. JaNovel AI에서 초안 외에는 문항 대화 한도를 적용한다. 경험 추출은 본문을 바꾸지 않고 저장 전 후보를 반환한다. 모델 선택과 답변의 모델 ID 제공은 local 프로필에서만 지원한다. 저장된 답변 재전송은 개인 한도를 다시 차감하지 않는다. 내 PC의 Codex는 JaNovel AI 사용량을 차감하지 않는다.")
    @ApiResponse(responseCode = "200", description = "저장한 메시지와 AI 답변")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST. 요청 형식, 모델, 경험 ID 또는 작업 오류. action을 지정하면 본문과 작성 버전이 필요하다. CHAT_EXPERIENCE_TOO_LONG. 선택한 경험의 길이 초과")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "CHAT_NOT_FOUND. 없거나 내 것이 아닌 문항·버전 또는 이 대화의 메시지 키가 아님")
    @ApiResponse(responseCode = "409", description = "DEVICE_BUSY. 기기가 다른 요청을 처리 중. CHAT_CLEARED. 요청 중 대화를 삭제해 응답을 저장하지 않음")
    @ApiResponse(responseCode = "429", description = "TOO_MANY_REQUESTS. 분당 한도 초과. AI_MONTHLY_LIMIT_EXCEEDED. 월 요청 한도 초과. AI_DAILY_LIMIT_EXCEEDED. 하루 한도 초과. AI_DRAFT_LIMIT_EXCEEDED. 초안 한도 초과",
            headers = @Header(name = "Retry-After", description = "분당 한도 초과 시 다시 요청할 수 있을 때까지 남은 초"))
    @ApiResponse(responseCode = "502", description = "WRITING_CHAT_FAILED. 모델 응답 형식 오류")
    @ApiResponse(responseCode = "503", description = "DEVICE_NOT_CONNECTED. 기기 연결이 끊김. WRITING_CHAT_UNAVAILABLE. 모델을 사용할 수 없음. AI_BUSY. 설정한 서버별 대기 건수나 AI 호출 자리 대기 시간 초과 또는 OpenAI 요청 한도 초과")
    @ApiResponse(responseCode = "504", description = "DEVICE_TIMEOUT. 기기 응답 제한 시간 초과. WRITING_CHAT_TIMEOUT. 모델 응답 제한 시간 초과")
    @PostMapping("/api/questions/{questionId}/chat")
    public ResponseEntity<ChatExchange> sendQuestionMessage(
            @LoginUser long userId, @PathVariable long questionId, @Valid @RequestBody ChatSend request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(sender.send(userId, questionId, request));
    }

    @Operation(summary = "내 경험 정리 대화 메시지 보내기", description = "경험 정리의 기본 모델로 답변한다. 모델 선택과 답변의 모델 ID 제공은 local 프로필에서만 지원한다. 저장된 답변 재전송은 개인 한도를 다시 차감하지 않는다. 내 PC의 Codex는 JaNovel AI 사용량을 차감하지 않는다. 대화에서 정리한 경험이 있으면 후보를 함께 반환한다. JaNovel AI의 경험 정리는 별도 일 한도를 적용한다.")
    @ApiResponse(responseCode = "200", description = "저장한 메시지와 AI 답변")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST. 요청 형식 또는 모델 오류")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "CHAT_NOT_FOUND. 이 대화의 메시지 키가 아님")
    @ApiResponse(responseCode = "409", description = "DEVICE_BUSY. 기기가 다른 요청을 처리 중. CHAT_CLEARED. 요청 중 대화를 삭제해 응답을 저장하지 않음")
    @ApiResponse(responseCode = "429", description = "TOO_MANY_REQUESTS. 분당 한도 초과. AI_MONTHLY_LIMIT_EXCEEDED. 월 요청 한도 초과. AI_DAILY_LIMIT_EXCEEDED. 하루 한도 초과",
            headers = @Header(name = "Retry-After", description = "분당 한도 초과 시 다시 요청할 수 있을 때까지 남은 초"))
    @ApiResponse(responseCode = "502", description = "WRITING_CHAT_FAILED. 모델 응답 형식 오류")
    @ApiResponse(responseCode = "503", description = "DEVICE_NOT_CONNECTED. 기기 연결이 끊김. WRITING_CHAT_UNAVAILABLE. 모델을 사용할 수 없음. AI_BUSY. 설정한 서버별 대기 건수나 AI 호출 자리 대기 시간 초과 또는 OpenAI 요청 한도 초과")
    @ApiResponse(responseCode = "504", description = "DEVICE_TIMEOUT. 기기 응답 제한 시간 초과. WRITING_CHAT_TIMEOUT. 모델 응답 제한 시간 초과")
    @PostMapping("/api/experience-chat")
    public ResponseEntity<ChatExchange> sendExperienceMessage(@LoginUser long userId, @Valid @RequestBody ChatSend request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(sender.send(userId, null, request));
    }
}
