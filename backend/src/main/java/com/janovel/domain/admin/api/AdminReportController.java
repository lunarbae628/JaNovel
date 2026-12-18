package com.janovel.domain.admin.api;

import com.janovel.domain.admin.app.AdminReports;
import com.janovel.domain.admin.dto.AdminDashboard;
import com.janovel.domain.admin.dto.AiUsageReport;
import com.janovel.global.openapi.OpenApiConfig;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Pattern;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin")
@Tag(name = "운영자 통계")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@ApiResponse(responseCode = "400", description = "조회 기간은 7일 또는 30일")
@ApiResponse(responseCode = "401", description = "웹 로그인 필요")
@ApiResponse(responseCode = "403", description = "운영자(ADMIN) 권한 필요")
class AdminReportController {
    private final AdminReports reports;

    AdminReportController(AdminReports reports) {
        this.reports = reports;
    }

    @GetMapping("/dashboard")
    @Operation(summary = "운영자 대시보드", description = "한국 날짜 기준 회원과 AI 호출 추이, 이번 달 예상 비용과 최근 개선 요청을 조회한다. 의견은 읽음 처리하지 않는다.")
    @ApiResponse(responseCode = "200", description = "운영 현황과 기간별 통계")
    AdminDashboard dashboard(@Parameter(description = "오늘을 포함한 일수") @RequestParam(defaultValue = "7")
                             @Pattern(regexp = "7|30") String days) {
        return reports.dashboard(Integer.parseInt(days));
    }

    @GetMapping("/ai-usage")
    @Operation(summary = "AI 사용량 통계", description = "한국 날짜 기준 기능별·모델별 호출과 예상 비용, 회원 번호별 상위 사용량을 조회한다. 미산정 비용은 합계에서 제외한다.")
    @ApiResponse(responseCode = "200", description = "기록된 AI 호출 통계와 회원별 순위")
    AiUsageReport usage(@Parameter(description = "오늘을 포함한 일수") @RequestParam(defaultValue = "7")
                        @Pattern(regexp = "7|30") String days) {
        return reports.usage(Integer.parseInt(days));
    }
}
