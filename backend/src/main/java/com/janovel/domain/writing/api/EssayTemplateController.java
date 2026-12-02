package com.janovel.domain.writing.api;

import com.janovel.domain.writing.app.EssayTemplateService;
import com.janovel.domain.writing.dto.EssayTemplate;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "내 공통 자소서", description = "자주 쓰는 문항과 답변 초안을 하나의 세트로 저장한다. 로그인한 사용자별로 저장하며 `local` 프로필에서만 켜진다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@Profile("local")
@RestController
@RequestMapping("/api/me/essay-template")
public class EssayTemplateController {

    private final EssayTemplateService templates;

    public EssayTemplateController(EssayTemplateService templates) {
        this.templates = templates;
    }

    @Operation(summary = "공통 자소서 조회", description = "저장한 내용이 없으면 빈 배열을 반환한다.")
    @ApiResponse(responseCode = "200", description = "저장한 공통 자소서")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료",
            headers = @Header(name = "WWW-Authenticate", description = "`Bearer`"))
    @GetMapping
    public ResponseEntity<EssayTemplate> find(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(templates.find(userId));
    }

    @Operation(summary = "공통 자소서 저장", description = "세트 전체를 저장한 순서대로 교체한다. 빈 배열은 현재 세트를 비운다.")
    @ApiResponse(responseCode = "204", description = "저장했다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 배열 또는 항목 형식이나 길이 범위 오류")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료",
            headers = @Header(name = "WWW-Authenticate", description = "`Bearer`"))
    @PutMapping
    public ResponseEntity<Void> replace(@LoginUser long userId, @Valid @RequestBody EssayTemplate request) {
        templates.replace(userId, request.items());
        return ResponseEntity.noContent().build();
    }

}
