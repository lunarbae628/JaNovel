package com.janovel.domain.interview.api;

import static io.swagger.v3.oas.annotations.enums.ParameterIn.HEADER;

import com.janovel.domain.interview.app.AnswerFlowExtractor;
import com.janovel.domain.interview.app.InterviewPreparations;
import com.janovel.domain.interview.dto.AnswerFlowSuggestion;
import com.janovel.domain.interview.dto.InterviewPreparationView;
import com.janovel.domain.interview.dto.InterviewPreparationWrite;
import com.janovel.domain.interview.exception.InterviewErrorCode;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.exception.CustomException;
import com.janovel.global.security.LoginUser;
import com.janovel.global.web.EntityVersion;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "면접 준비", description = "지원 건의 면접 질문·답변·연습 기록을 저장하고 조회한다. 지원 건 하나에 면접 준비 하나가 있고, 다른 사용자의 지원 건은 보이지 않는다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/applications/{id}/interview")
public class InterviewController {

    private final InterviewPreparations preparations;
    private final AnswerFlowExtractor extractor;

    public InterviewController(InterviewPreparations preparations, AnswerFlowExtractor extractor) {
        this.preparations = preparations;
        this.extractor = extractor;
    }

    @Operation(summary = "면접 준비 조회", description = "지원 건의 모든 회차를 함께 반환한다. 저장한 적이 없으면 빈 값과 버전 0을 반환한다.")
    @ApiResponse(responseCode = "200", description = "면접 준비. `ETag`에 버전이 있다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @GetMapping
    public ResponseEntity<InterviewPreparationView> get(@LoginUser long userId, @PathVariable long id) {
        return versioned(preparations.get(userId, id));
    }

    @Operation(summary = "면접 준비 저장",
            description = "모든 회차의 질문과 연습 기록을 통째로 저장한다. 빠진 질문은 지우고 그 녹음 파일은 삭제를 요청한다. 남은 질문의 녹음과 생략한 회차·답변 흐름은 유지한다. 답변 흐름을 지우려면 빈 배열을 보낸다. `If-Match`는 처음 저장할 때 0, 수정할 때 조회한 버전(양수)을 보낸다.")
    @ApiResponse(responseCode = "200", description = "저장한 면접 준비. `ETag`에 새 버전이 있다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 값 규칙 오류·같은 id 중복. `INVALID_VERSION`: 잘못된 If-Match. `INVALID_INTERVIEW_ROUND`: 이 지원 건의 면접 일정이 아닌 회차를 지정했다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "409", description = "`INTERVIEW_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @PutMapping
    public ResponseEntity<InterviewPreparationView> save(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "면접 준비의 `version` 또는 저장 응답의 `ETag`")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable long id, @Valid @RequestBody InterviewPreparationWrite request) {
        return versioned(preparations.save(userId, id,
                requiredVersion(ifMatch), request));
    }

    @Operation(summary = "답변 흐름 추출", description = "현재 입력한 답변에서 말할 순서대로 키워드를 제안한다. 면접 준비를 저장하거나 개인 AI 사용 한도를 차감하지 않는다.")
    @ApiResponse(responseCode = "200", description = "적용 전에 검토할 답변 흐름")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST. 답변이 비었거나 12,000자를 초과함")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND. 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "429", description = "TOO_MANY_REQUESTS. 사용자별 답변 흐름 추출 요청이 최근 60초간 10회를 초과함. Retry-After 초 뒤에 재시도")
    @ApiResponse(responseCode = "502", description = "WRITING_CHAT_FAILED. 키워드 응답 형식 오류")
    @ApiResponse(responseCode = "503", description = "WRITING_CHAT_UNAVAILABLE. 모델 연결 불가. AI_BUSY. 설정한 서버별 대기 건수나 AI 호출 자리 대기 시간 초과 또는 OpenAI 요청 한도 초과")
    @ApiResponse(responseCode = "504", description = "WRITING_CHAT_TIMEOUT. 모델 응답 시간 초과")
    @PostMapping("/answer-flow")
    public ResponseEntity<AnswerFlowSuggestion> suggest(@LoginUser long userId, @PathVariable long id,
            @Valid @RequestBody AnswerFlowSuggestion.Request request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(extractor.suggest(userId, id, request.answer()));
    }

    private static Long requiredVersion(String ifMatch) {
        var version=EntityVersion.parse(ifMatch,InterviewErrorCode.INVALID_VERSION);
        if(version==null)throw new CustomException(InterviewErrorCode.INVALID_VERSION);
        return version;
    }

    private static ResponseEntity<InterviewPreparationView> versioned(InterviewPreparationView view) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(EntityVersion.tag(view.version()))
                .body(view);
    }
}
