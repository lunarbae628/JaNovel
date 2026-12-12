package com.janovel.domain.writing.api;

import static io.swagger.v3.oas.annotations.enums.ParameterIn.HEADER;

import com.janovel.domain.application.app.ApplicationVersion;
import com.janovel.domain.application.app.Versioned;
import com.janovel.domain.application.dto.ApplicationDetail;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.application.dto.QuestionOrder;
import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.writing.app.EssayTemplateService;
import com.janovel.domain.writing.dto.EssayTemplate;
import com.janovel.global.exception.CustomException;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "내 공통 자소서", description = "로그인한 사용자별 공통 자소서 문항 묶음을 관리한다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/me/essay-template")
public class EssayTemplateController {

    private static final String VERSION = "공통 자소서의 `version` 또는 문항 변경 응답의 `ETag`";
    private final EssayTemplateService templates;

    public EssayTemplateController(EssayTemplateService templates) {
        this.templates = templates;
    }

    @Operation(summary = "공통 자소서 조회", description = "문항과 마지막으로 연 버전의 작성 중인 글을 읽는다. 묶음이 없으면 빈 문항 목록과 버전 0을 반환한다.")
    @ApiResponse(responseCode = "200", description = "공통 자소서 문항 묶음")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @GetMapping
    public ResponseEntity<EssayTemplate> find(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(templates.find(userId));
    }

    @Operation(summary = "공통 문항 추가",
            description = "문항을 맨 뒤에 추가한다. 묶음이 없으면 `0`을 보내 묶음을 만든다. `If-Match`는 필수다.")
    @ApiResponse(responseCode = "200", description = "추가한 문항과 ETag의 새 문항 묶음 버전")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 문항 내용 누락, 길이·형식 오류. `INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "409", description = "`QUESTION_LIMIT_EXCEEDED`: 이미 문항이 30개다. `QUESTION_SET_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @PostMapping("/questions")
    public ResponseEntity<ApplicationDetail.Question> add(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "묶음이 없으면 `0`, 있으면 조회한 문항 묶음의 `version`")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody ApplicationRegistration.Question request) {
        return versioned(templates.add(userId, requireVersion(ifMatch), request));
    }

    @Operation(summary = "공통 문항 수정",
            description = "문항 내용과 글자 수 제한을 바꾼다. `If-Match`는 필수다.")
    @ApiResponse(responseCode = "200", description = "수정한 문항과 ETag의 새 문항 묶음 버전")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 문항 내용 누락, 길이·형식 오류. `INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "QUESTION_NOT_FOUND: 내 묶음에 없는 문항")
    @ApiResponse(responseCode = "409", description = "`QUESTION_SET_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다. 묶음이 없거나 `0`을 보낸 경우에도 충돌한다.")
    @PutMapping("/questions/{questionId}")
    public ResponseEntity<ApplicationDetail.Question> update(
            @LoginUser long userId, @PathVariable long questionId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = VERSION)
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody ApplicationRegistration.Question request) {
        return versioned(templates.update(userId, questionId, requireVersion(ifMatch), request));
    }

    @Operation(summary = "공통 문항 삭제",
            description = "문항과 딸린 작성 이력을 삭제한다. `If-Match`는 필수다.")
    @ApiResponse(responseCode = "204", description = "삭제 성공. ETag에 새 문항 묶음 버전이 있다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "QUESTION_NOT_FOUND: 내 묶음에 없는 문항")
    @ApiResponse(responseCode = "409", description = "`QUESTION_SET_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다. 묶음이 없거나 `0`을 보낸 경우에도 충돌한다.")
    @DeleteMapping("/questions/{questionId}")
    public ResponseEntity<Void> delete(
            @LoginUser long userId, @PathVariable long questionId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = VERSION)
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch) {
        long version = templates.delete(userId, questionId, requireVersion(ifMatch));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).eTag(ApplicationVersion.tag(version)).build();
    }

    @Operation(summary = "공통 문항 순서 변경",
            description = "현재 문항 번호를 원하는 순서대로 한 번씩 보낸다. `If-Match`는 필수다.")
    @ApiResponse(responseCode = "200", description = "재배치한 문항과 ETag의 새 문항 묶음 버전")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST` 또는 `QUESTION_ORDER_MISMATCH`: 번호가 빠졌거나 겹치거나 모르는 번호가 있다. `INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "409", description = "`QUESTION_SET_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다. 묶음이 없거나 `0`을 보낸 경우에도 충돌한다.")
    @PutMapping("/questions/order")
    public ResponseEntity<List<ApplicationDetail.Question>> reorder(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = VERSION)
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody QuestionOrder request) {
        return versioned(templates.reorder(userId, requireVersion(ifMatch), request.ids()));
    }

    private static long requireVersion(String ifMatch) {
        Long version = ApplicationVersion.parse(ifMatch);
        if (version == null) {
            throw new CustomException(ApplicationErrorCode.INVALID_VERSION);
        }
        return version;
    }

    private static <T> ResponseEntity<T> versioned(Versioned<T> result) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(ApplicationVersion.tag(result.version()))
                .body(result.body());
    }
}
