package com.janovel.domain.experience.api;

import static io.swagger.v3.oas.annotations.enums.ParameterIn.HEADER;

import com.janovel.domain.experience.app.Experiences;
import com.janovel.domain.experience.dto.ExperienceImportWrite;
import com.janovel.domain.experience.dto.ExperienceView;
import com.janovel.domain.experience.dto.ExperienceWrite;
import com.janovel.domain.experience.exception.ExperienceErrorCode;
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

@Tag(name = "내 경험", description = "내 경험을 저장·조회·삭제한다. 경험은 화면이 정한 `clientId`로 구분하고, 다른 사용자의 경험은 보이지 않는다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/experiences")
public class ExperienceController {

    private final Experiences items;

    public ExperienceController(Experiences items) {
        this.items = items;
    }

    @Operation(summary = "경험 목록", description = "내 경험을 만든 순서대로 반환한다.")
    @ApiResponse(responseCode = "200", description = "경험 목록. 없으면 빈 배열")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @GetMapping
    public ResponseEntity<List<ExperienceView>> list(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(items.list(userId));
    }

    @Operation(summary = "경험 저장",
            description = "`clientId`의 경험을 통째로 저장한다. `If-Match`는 필수다. 처음 저장할 때는 `0`, 수정할 때는 조회한 버전(양수)을 보낸다.")
    @ApiResponse(responseCode = "200", description = "저장한 경험. `ETag`에 새 버전이 있다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 허용되지 않는 분류·칸 조합 또는 항목 값 오류. `EXPERIENCE_LIMIT_EXCEEDED`: 1,000개 초과. `INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "`EXPERIENCE_NOT_FOUND`: 없거나 내 것이 아닌 경험")
    @ApiResponse(responseCode = "409", description = "`EXPERIENCE_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @PutMapping("/{clientId}")
    public ResponseEntity<ExperienceView> save(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "경험의 `version` 또는 저장 응답의 `ETag`")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Parameter(description = "영문·숫자·`_`·`-` 1~100자") @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId,
            @Valid @RequestBody ExperienceWrite request) {
        var saved = items.save(userId, clientId, requiredVersion(ifMatch), request);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(EntityVersion.tag(saved.version()))
                .body(saved);
    }

    @Operation(summary = "경험 가져오기", description = "선택한 항목을 함께 저장한다. 이미 저장한 식별자는 건너뛴다.")
    @ApiResponse(responseCode = "200", description = "저장·건너뛴 수와 요청한 항목의 현재 값")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 잘못된 값, 중복 식별자 또는 1~100개 범위 밖. `EXPERIENCE_LIMIT_EXCEEDED`: 계정당 1,000개 초과")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @PostMapping("/import")
    public ResponseEntity<ExperienceImportWrite.Result> importItems(@LoginUser long userId, @Valid @RequestBody ExperienceImportWrite request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(items.importItems(userId, request));
    }

    @Operation(summary = "경험 삭제",
            description = "조회한 버전의 경험을 삭제한다. `If-Match`는 필수다.")
    @ApiResponse(responseCode = "204", description = "삭제했다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "400", description = "`INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "404", description = "`EXPERIENCE_NOT_FOUND`: 없거나 내 것이 아닌 경험")
    @ApiResponse(responseCode = "409", description = "`EXPERIENCE_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @DeleteMapping("/{clientId}")
    public ResponseEntity<Void> delete(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "삭제할 경험의 `version`")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId) {
        items.delete(userId, clientId, requiredVersion(ifMatch));
        return ResponseEntity.noContent().build();
    }

    private static long requiredVersion(String ifMatch) {
        var version = EntityVersion.parse(ifMatch, ExperienceErrorCode.INVALID_VERSION);
        if (version == null) throw new CustomException(ExperienceErrorCode.INVALID_VERSION);
        return version;
    }
}
