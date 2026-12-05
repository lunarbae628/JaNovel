package com.janovel.domain.application.api;

import com.janovel.domain.application.app.OutcomeOptions;
import com.janovel.domain.application.dto.ApplicationOutcome;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "지원 결과 선택지")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
public class ApplicationOutcomeController {

    private final OutcomeOptions outcomes;

    public ApplicationOutcomeController(OutcomeOptions outcomes) {
        this.outcomes = outcomes;
    }

    @Operation(summary = "내 지원 결과 선택지 조회",
            description = "등록된 선택지가 없으면 기본 세 개를 만들고, 보관되지 않은 선택지를 순서대로 조회한다.")
    @ApiResponse(responseCode = "200", description = "내 지원 결과 선택지 목록")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @GetMapping("/api/application-outcomes")
    public ResponseEntity<List<ApplicationOutcome>> list(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(outcomes.list(userId));
    }
}
