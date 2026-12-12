package com.janovel.domain.application.api;

import static io.swagger.v3.oas.annotations.enums.ParameterIn.HEADER;

import com.janovel.domain.application.app.ApplicationService;
import com.janovel.domain.application.app.ApplicationVersion;
import com.janovel.domain.application.app.Versioned;
import com.janovel.domain.application.dto.ApplicationDetail;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.application.dto.ApplicationStatusChange;
import com.janovel.domain.application.dto.ApplicationSummary;
import com.janovel.domain.application.dto.ApplicationUpdate;
import com.janovel.domain.application.dto.SectionsReplacement;
import com.janovel.domain.application.dto.StagesUpdate;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.net.URI;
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

@Tag(name = "지원 건", description = "회사·직무·마감·공고 원문·항목·전형·자소서 문항을 저장·조회·수정·삭제한다. 다른 사용자의 지원 건은 없는 지원 건과 같은 `404`로 응답한다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/applications")
public class ApplicationController {

    private static final String VERSION = "지원 건 목록·상세의 `version` 또는 상세 응답의 `ETag`";

    private final ApplicationService applications;

    public ApplicationController(ApplicationService applications) {
        this.applications = applications;
    }

    @Operation(summary = "지원 건 등록",
            description = "마감, 원문, 공고 항목, 전형, 자소서 문항을 한 번에 등록한다. 항목·전형·문항은 보낸 순서대로 저장하고 새 지원 건은 시작 전 묶음의 첫 상태를 쓰고, 시작 전 상태가 없으면 전체 첫 상태를 쓴다.")
    @ApiResponse(responseCode = "201", description = "등록했다. `Location`에 상세 주소가 있다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 필수값 누락, 길이·형식·마감 조합 오류")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @PostMapping
    public ResponseEntity<ApplicationDetail> register(
            @LoginUser long userId,
            @Valid @RequestBody ApplicationRegistration request) {
        var detail = applications.register(userId, request);
        return ResponseEntity.created(URI.create("/api/applications/" + detail.id()))
                .cacheControl(CacheControl.noStore()).eTag(ApplicationVersion.tag(detail.version())).body(detail);
    }

    @Operation(summary = "지원 건 목록", description = "내 지원 건을 최근에 등록한 순서로 반환한다.")
    @ApiResponse(responseCode = "200", description = "지원 건 목록. 없으면 빈 배열")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @GetMapping
    public ResponseEntity<List<ApplicationSummary>> list(
            @LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(applications.findAllByUser(userId));
    }

    @Operation(summary = "지원 건 상세", description = "공고 항목, 전형, 자소서 문항을 등록한 순서대로 함께 반환한다.")
    @ApiResponse(responseCode = "200", description = "지원 건 상세")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @GetMapping("/{id}")
    public ResponseEntity<ApplicationDetail> find(
            @LoginUser long userId,
            @PathVariable long id) {
        return versioned(applications.find(userId, id));
    }

    @Operation(summary = "지원 건 기본 정보 수정",
            description = "회사, 직무, 마감, 공고 주소·원문을 보낸 값으로 바꾼다. 생략하거나 `null`인 마감·주소·원문은 지운다. 항목·전형·문항은 각자의 API로 고친다. `If-Match`는 선택 사항이다. 생략하거나 비워 두면 버전을 확인하지 않는다.")
    @ApiResponse(responseCode = "200", description = "수정한 지원 건 상세")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 필수값 누락, 길이·형식·마감 조합 오류. `INVALID_VERSION`: `If-Match` 값이 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "409", description = "`APPLICATION_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @PutMapping("/{id}")
    public ResponseEntity<ApplicationDetail> update(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = false, description = VERSION)
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable long id, @Valid @RequestBody ApplicationUpdate request) {
        return versioned(applications.update(userId, id, ApplicationVersion.parse(ifMatch), request));
    }

    @Operation(summary = "지원 건의 상태 변경",
            description = "이 계정의 상태 목록에서 항목 하나를 지정한다. 변경한 지원 건의 버전이 오른다. `If-Match`는 선택 사항이다. 생략하거나 비워 두면 버전을 확인하지 않는다.")
    @ApiResponse(responseCode = "200", description = "변경한 지원 건 상세")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 상태 번호가 빠졌거나 정수가 아니다. `STATUS_NOT_FOUND`: 없거나 다른 계정의 상태다. `INVALID_VERSION`: `If-Match` 값이 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "409", description = "`APPLICATION_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @PutMapping("/{id}/status")
    public ResponseEntity<ApplicationDetail> changeStatus(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = false, description = VERSION)
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable long id, @Valid @RequestBody ApplicationStatusChange request) {
        return versioned(applications.changeStatus(userId, id, ApplicationVersion.parse(ifMatch),
                request));
    }

    @Operation(summary = "공고 항목 교체",
            description = "공고 항목을 보낸 목록으로 통째 바꾼다. 항목 번호는 새로 매겨진다. `If-Match`는 선택 사항이다. 생략하거나 비워 두면 버전을 확인하지 않는다.")
    @ApiResponse(responseCode = "200", description = "새 공고 항목. 보낸 순서")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 항목 제목 누락, 길이·개수 오류. `INVALID_VERSION`: `If-Match` 값이 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "409", description = "`APPLICATION_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @PutMapping("/{id}/sections")
    public ResponseEntity<List<ApplicationDetail.Section>> replaceSections(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = false, description = VERSION)
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable long id, @Valid @RequestBody SectionsReplacement request) {
        return versioned(applications.replaceSections(userId, id, ApplicationVersion.parse(ifMatch),
                request.sections()));
    }

    @Operation(summary = "채용 전형 수정",
            description = "보낸 목록이 새 전형 목록이 된다. 번호가 있는 전형은 이름과 순서를 바꾸고, 번호가 없으면 새로 만들며, 빠진 전형은 지운다. 현재 전형을 지우면 현재 전형 선택이 비워진다. `If-Match`는 선택 사항이다. 생략하거나 비워 두면 버전을 확인하지 않는다.")
    @ApiResponse(responseCode = "200", description = "새 전형 목록. 보낸 순서")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 이름 누락, 길이·개수 오류. `STAGE_MISMATCH`: 모르는 번호나 겹치는 번호. `INVALID_VERSION`: `If-Match` 값이 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "409", description = "`APPLICATION_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @PutMapping("/{id}/stages")
    public ResponseEntity<List<ApplicationDetail.Stage>> updateStages(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = false, description = VERSION)
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable long id, @Valid @RequestBody StagesUpdate request) {
        return versioned(applications.updateStages(userId, id, ApplicationVersion.parse(ifMatch),
                request.stages()));
    }

    @Operation(summary = "지원 건 삭제",
            description = "지원 건과 항목·전형·문항·작성본·제출 답안을 모두 지운다. 되돌릴 수 없다. `If-Match`는 선택 사항이다. 생략하거나 비워 두면 버전을 확인하지 않는다.")
    @ApiResponse(responseCode = "204", description = "삭제했다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_VERSION`: `If-Match` 값이 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "409", description = "`APPLICATION_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = false, description = VERSION)
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable long id) {
        applications.delete(userId, id, ApplicationVersion.parse(ifMatch));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    private static ResponseEntity<ApplicationDetail> versioned(ApplicationDetail detail) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(ApplicationVersion.tag(detail.version()))
                .body(detail);
    }

    private static <T> ResponseEntity<T> versioned(Versioned<T> result) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(ApplicationVersion.tag(result.version()))
                .body(result.body());
    }
}
