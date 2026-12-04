package com.janovel.domain.interview.api;

import com.janovel.domain.interview.app.InterviewPreparations;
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

    public InterviewController(InterviewPreparations preparations) {
        this.preparations = preparations;
    }

    @Operation(summary = "면접 준비 조회", description = "저장한 적이 없으면 빈 값과 버전 0을 반환한다.")
    @ApiResponse(responseCode = "200", description = "면접 준비. `ETag`에 버전이 있다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @GetMapping
    public ResponseEntity<InterviewPreparationView> get(@LoginUser long userId, @PathVariable long id) {
        return versioned(preparations.get(userId, id));
    }

    @Operation(summary = "면접 준비 저장",
            description = "질문과 연습 기록을 통째로 저장한다. 저장한 적이 없으면 만든다. 요청에서 빠진 질문은 지우고 그 녹음 파일은 삭제를 요청한다. 남은 질문의 녹음은 유지한다.")
    @ApiResponse(responseCode = "200", description = "저장한 면접 준비. `ETag`에 새 버전이 있다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 값 규칙 오류·같은 id 중복. `INVALID_VERSION`: `If-Match`가 없거나 버전 번호가 아니다")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "409", description = "`INTERVIEW_CONFLICT`: 다른 곳에서 먼저 바뀌어 `If-Match` 버전이 지금 버전과 다르다")
    @PutMapping
    public ResponseEntity<InterviewPreparationView> save(
            @LoginUser long userId,
            @Parameter(description = "받아 둔 면접 준비 버전. 지금 버전과 다르면 409로 거절한다. 저장한 적이 없으면 `0`. 반드시 보낸다.")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable long id, @Valid @RequestBody InterviewPreparationWrite request) {
        return versioned(preparations.save(userId, id,
                requiredVersion(ifMatch), request));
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
