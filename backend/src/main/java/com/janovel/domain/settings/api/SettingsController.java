package com.janovel.domain.settings.api;

import static io.swagger.v3.oas.annotations.enums.ParameterIn.HEADER;

import com.janovel.domain.settings.app.UserSettings;
import com.janovel.domain.settings.dto.SettingsView;
import com.janovel.domain.settings.dto.SettingsWrite;
import com.janovel.domain.settings.exception.SettingsErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import com.janovel.global.web.EntityVersion;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "개인 설정", description = "로그인한 계정의 희망 직무와 문체 선호를 조회하고 저장한다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/me/settings")
public class SettingsController {

    private final UserSettings settings;

    public SettingsController(UserSettings settings) {
        this.settings = settings;
    }

    @Operation(summary = "개인 설정 조회", description = "저장한 설정이 없으면 빈 문자열과 버전 0을 반환한다.")
    @ApiResponse(responseCode = "200", description = "내 개인 설정",
            headers = @Header(name = HttpHeaders.ETAG, description = "조회한 설정 버전",
                    schema = @Schema(type = "string", example = "\"0\"")))
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @GetMapping
    public ResponseEntity<SettingsView> find(@LoginUser long userId) {
        return response(settings.find(userId));
    }

    @Operation(summary = "개인 설정 저장",
            description = "희망 직무와 문체 선호를 저장한다. `If-Match`는 필수다. 처음 저장할 때는 `0`, 수정할 때는 조회한 버전(양수)을 보낸다.")
    @ApiResponse(responseCode = "200", description = "저장한 개인 설정",
            headers = @Header(name = HttpHeaders.ETAG, description = "저장한 설정의 새 버전",
                    schema = @Schema(type = "string", example = "\"1\"")))
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 본문 오류. `INVALID_VERSION`: `If-Match`가 없거나 비어 있거나 버전 번호 형식에 맞지 않는다.")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "409", description = "`SETTINGS_CONFLICT`: `If-Match`의 버전이 현재 버전과 다르다.")
    @PutMapping
    public ResponseEntity<SettingsView> save(
            @LoginUser long userId,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "개인 설정의 `version` 또는 저장 응답의 `ETag`")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody SettingsWrite request) {
        var version = EntityVersion.parse(ifMatch, SettingsErrorCode.INVALID_VERSION);
        if (version == null) {
            throw new CustomException(SettingsErrorCode.INVALID_VERSION);
        }
        return response(settings.save(userId, version, request));
    }

    private static ResponseEntity<SettingsView> response(SettingsView settings) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .eTag(EntityVersion.tag(settings.version())).body(settings);
    }
}
