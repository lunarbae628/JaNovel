package com.janovel.domain.device.auth;

import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.OffsetDateTime;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/device/approvals")
@ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "true")
@Tag(name = "기기 연결")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@ApiResponse(responseCode = "401", description = "웹 로그인 필요")
@ApiResponse(responseCode = "404", description = "없는 코드 또는 만료·사용한 코드")
@ApiResponse(responseCode = "429", description = "코드 조회와 승인 합계가 분당 10회를 초과함")
record DeviceApprovalController(DeviceApprovals approvals) {
    @Schema(description = "승인할 AI와 코드 만료 시각")
    record DeviceApprovalView(String agent, String name, OffsetDateTime expiresAt) {}

    @Schema(description = "연결 프로그램에 표시된 사용자 코드")
    record Approval(@NotBlank @Size(max = 32) String userCode) {}

    @GetMapping("/{userCode}")
    @Operation(summary = "기기 승인 코드 확인", description = "터미널의 코드와 일치하는지 확인할 AI 이름과 만료 시각을 조회한다.")
    @ApiResponse(responseCode = "200", description = "승인 대기 정보")
    DeviceApprovalView view(@PathVariable String userCode) {
        return approvals.view(userCode);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "기기 연결 승인", description = "현재 계정에 이 기기를 연결하고 같은 AI의 이전 연결을 끊는다.")
    @ApiResponse(responseCode = "204", description = "연결 승인 완료")
    @ApiResponse(responseCode = "400", description = "사용자 코드 누락 또는 형식 오류")
    void approve(@LoginUser long user, @Valid @RequestBody Approval input) {
        approvals.approve(user, input.userCode());
    }
}
