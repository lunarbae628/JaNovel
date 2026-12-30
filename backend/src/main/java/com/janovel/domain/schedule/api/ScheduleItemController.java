package com.janovel.domain.schedule.api;

import static io.swagger.v3.oas.annotations.enums.ParameterIn.HEADER;

import com.janovel.domain.interview.app.InterviewResearches;
import com.janovel.domain.schedule.app.ScheduleItems;
import com.janovel.domain.schedule.dto.ScheduleItemView;
import com.janovel.domain.schedule.dto.ScheduleItemWrite;
import com.janovel.domain.schedule.dto.ScheduleOccurrenceView;
import com.janovel.domain.schedule.dto.ScheduleOccurrenceWrite;
import com.janovel.domain.schedule.exception.ScheduleErrorCode;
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
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;
import java.util.List;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "일정", description = "개인 일정과 지원 건 일정을 저장·조회·삭제한다. 일정은 화면이 정한 `clientId`로 구분하고, 다른 사용자의 일정은 보이지 않는다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/schedule-items")
public class ScheduleItemController {

    private final ScheduleItems items;
    private final InterviewResearches research;

    public ScheduleItemController(ScheduleItems items, InterviewResearches research) {
        this.items = items;
        this.research = research;
    }

    @Operation(summary = "일정 목록", description = "내 일정을 만든 순서대로 반환한다.")
    @ApiResponse(responseCode = "200", description = "일정 목록. 없으면 빈 배열")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @GetMapping
    public ResponseEntity<List<ScheduleItemView>> list(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(items.list(userId));
    }

    @Operation(summary = "일정 저장",
            description = "`clientId`의 일정을 통째로 저장한다. 만든 뒤에는 지원 건을 바꿀 수 없다. `If-Match`는 필수다. 처음 저장할 때는 `0`, 수정할 때는 조회한 버전(양수)을 보낸다. 지원 마감은 지원 건의 기본 정보에서 설정한다.")
    @ApiResponse(responseCode = "200", description = "저장한 일정. `ETag`에 새 버전이 있다. 새 지원 건 면접은 저장 후 별도로 공개 자료 조사를 시작한다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 값·날짜·시각 규칙 오류 또는 지원 건에 체크리스트 연결. `SCHEDULE_APPLICATION_FIXED`: 만든 일정의 지원 건을 바꾸려 했다. `SCHEDULE_DEADLINE_RESERVED`: 마감 유형을 새로 지정했다. `INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`APPLICATION_NOT_FOUND`: 없거나 내 것이 아닌 지원 건")
    @ApiResponse(responseCode = "409", description = "`SCHEDULE_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다. 수정할 일정이 없어도 충돌한다.")
    @PutMapping("/{clientId}")
    public ResponseEntity<ScheduleItemView> save(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "일정의 `version` 또는 저장 응답의 `ETag`")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Parameter(description = "영문·숫자·`_`·`-` 1~100자") @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId,
            @Valid @RequestBody ScheduleItemWrite request) {
        var saved = items.save(userId, clientId, requiredVersion(ifMatch), request);
        if (saved.version() == 1 && saved.applicationId() != null && "면접".equals(saved.type())) {
            research.prepare(userId, saved.applicationId());
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(EntityVersion.tag(saved.version()))
                .body(saved);
    }

    @Operation(summary = "반복 일정의 한 날짜만 수정",
            description = "`If-Match`로 원본의 버전을 확인하고 지정한 날짜를 반복에서 제외한 뒤 별도 일정을 만든다. 어느 쪽이든 실패하면 두 변경 모두 취소한다.")
    @ApiResponse(responseCode = "200", description = "수정한 원본과 새 일정. `ETag`는 원본의 새 버전이다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_VERSION`: 원본 버전이 없거나 양수가 아니다. `INVALID_REQUEST`: 올바른 개인 단일 일정이 아니다. `SCHEDULE_SKIP_LIMIT`: 건너뛴 날짜 1,000개 초과")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "409", description = "`SCHEDULE_CONFLICT`: 내 일정에 해당 회차가 없거나 원본 버전이 바뀌었거나 새 일정 식별자가 이미 쓰이고 있다.")
    @PutMapping("/{clientId}/occurrences/{date}")
    public ResponseEntity<ScheduleOccurrenceView> replaceOccurrence(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "반복 일정의 양수 버전")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Parameter(description = "반복 일정 식별자") @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId,
            @Parameter(description = "수정 전 회차 날짜") @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @Valid @RequestBody ScheduleOccurrenceWrite request) {
        long version = requiredVersion(ifMatch);
        if (version == 0) throw new CustomException(ScheduleErrorCode.INVALID_VERSION);
        var saved = items.replaceOccurrence(userId, clientId, version, date, request);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(EntityVersion.tag(saved.original().version()))
                .body(saved);
    }

    @Operation(summary = "일정 삭제",
            description = "조회한 버전의 일정을 삭제한다. `If-Match`는 필수다.")
    @ApiResponse(responseCode = "204", description = "삭제했다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "400", description = "`INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "409", description = "`SCHEDULE_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다. 삭제할 일정이 없어도 충돌한다.")
    @DeleteMapping("/{clientId}")
    public ResponseEntity<Void> delete(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "삭제할 일정의 `version`")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId) {
        items.delete(userId, clientId, requiredVersion(ifMatch));
        return ResponseEntity.noContent().build();
    }
    private static Long requiredVersion(String ifMatch) {
        var version = EntityVersion.parse(ifMatch, ScheduleErrorCode.INVALID_VERSION);
        if (version == null) throw new CustomException(ScheduleErrorCode.INVALID_VERSION);
        return version;
    }

}
