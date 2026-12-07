package com.janovel.domain.context.api;

import com.janovel.domain.context.app.ContextItems;
import com.janovel.domain.context.dto.ContextImportWrite;
import com.janovel.domain.context.dto.ContextItemView;
import com.janovel.domain.context.dto.ContextItemWrite;
import com.janovel.domain.context.exception.ContextErrorCode;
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

@Tag(name = "내 맥락", description = "내 맥락을 저장·조회·삭제한다. 맥락은 화면이 정한 `clientId`로 구분하고, 다른 사용자의 맥락은 보이지 않는다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/context-items")
public class ContextItemController {

    private final ContextItems items;

    public ContextItemController(ContextItems items) {
        this.items = items;
    }

    @Operation(summary = "맥락 목록", description = "내 맥락을 만든 순서대로 반환한다.")
    @ApiResponse(responseCode = "200", description = "맥락 목록. 없으면 빈 배열")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @GetMapping
    public ResponseEntity<List<ContextItemView>> list(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(items.list(userId));
    }

    @Operation(summary = "맥락 저장",
            description = "`clientId`의 맥락을 통째로 저장한다. `If-Match` 0은 생성, 양수는 읽은 버전의 수정이다. 헤더는 필수다. 출처는 처음 저장한 값을 유지한다.")
    @ApiResponse(responseCode = "200", description = "저장한 맥락. `ETag`에 새 버전이 있다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 항목 값 오류. `CONTEXT_LIMIT_EXCEEDED`: 500개 초과. `INVALID_VERSION`: `If-Match`가 없거나 버전 번호가 아니다")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`CONTEXT_NOT_FOUND`: 없거나 내 것이 아닌 맥락")
    @ApiResponse(responseCode = "409", description = "`CONTEXT_CONFLICT`: 다른 곳에서 먼저 바뀌어 `If-Match` 버전이 지금 버전과 다르다")
    @PutMapping("/{clientId}")
    public ResponseEntity<ContextItemView> save(
            @LoginUser long userId,
            @Parameter(description = "받아 둔 맥락 버전. 지금 버전과 다르면 409로 거절한다. 반드시 보낸다.")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Parameter(description = "영문·숫자·`_`·`-` 1~100자") @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId,
            @Valid @RequestBody ContextItemWrite request) {
        var saved = items.save(userId, clientId, requiredVersion(ifMatch), request);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(EntityVersion.tag(saved.version()))
                .body(saved);
    }

    @Operation(summary = "맥락 가져오기", description = "선택한 항목을 함께 저장한다. 이미 저장한 식별자는 건너뛴다.")
    @ApiResponse(responseCode = "200", description = "저장·건너뛴 수와 요청한 항목의 현재 값")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 잘못된 값, 중복 식별자 또는 1~100개 범위 밖. `CONTEXT_LIMIT_EXCEEDED`: 계정당 500개 초과")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @PostMapping("/import")
    public ResponseEntity<ContextImportWrite.Result> importItems(@LoginUser long userId, @Valid @RequestBody ContextImportWrite request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(items.importItems(userId, request));
    }

    @Operation(summary = "맥락 삭제", description = "`If-Match`가 있으면 읽은 버전만 삭제하고 버전이 바뀌었으면 409다. 헤더를 생략하면 400이다.")
    @ApiResponse(responseCode = "204", description = "삭제했다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "400", description = "`INVALID_VERSION`: 버전 번호가 아닌 If-Match")
    @ApiResponse(responseCode = "404", description = "`CONTEXT_NOT_FOUND`: 없거나 내 것이 아닌 맥락")
    @ApiResponse(responseCode = "409", description = "`CONTEXT_CONFLICT`: 읽은 버전과 다른 맥락")
    @DeleteMapping("/{clientId}")
    public ResponseEntity<Void> delete(
            @LoginUser long userId,
            @Parameter(description = "삭제할 맥락의 버전. 반드시 보낸다.")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId) {
        items.delete(userId, clientId, requiredVersion(ifMatch));
        return ResponseEntity.noContent().build();
    }

    private static long requiredVersion(String ifMatch) {
        var version = EntityVersion.parse(ifMatch, ContextErrorCode.INVALID_VERSION);
        if (version == null) throw new CustomException(ContextErrorCode.INVALID_VERSION);
        return version;
    }
}
