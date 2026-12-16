package com.janovel.domain.improvement.api;

import com.janovel.domain.improvement.app.ImprovementRequests;
import com.janovel.domain.improvement.dto.ImprovementPage;
import com.janovel.domain.improvement.dto.ImprovementWrite;
import com.janovel.global.openapi.OpenApiConfig;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
@Tag(name = "개선 요청")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@ApiResponse(responseCode = "401", description = "웹 로그인 필요")
class ImprovementRequestController {
    private final ImprovementRequests requests;

    ImprovementRequestController(ImprovementRequests requests) {
        this.requests = requests;
    }

    @PostMapping("/improvement-requests")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "의견 보내기", description = "로그인한 사용자의 의견을 작성자 정보 없이 접수한다. 재시도에는 같은 요청 번호를 사용한다.")
    @ApiResponse(responseCode = "204", description = "접수 완료 또는 이미 접수한 요청 번호")
    @ApiResponse(responseCode = "400", description = "요청 번호 누락, 빈 글, 잘못된 문자 또는 1,000자 초과")
    @ApiResponse(responseCode = "429", description = "사용자별 60초 동안 10회 초과")
    void submit(@Valid @RequestBody ImprovementWrite write) {
        requests.submit(write);
    }

    @GetMapping("/admin/improvement-requests")
    @Operation(summary = "운영자의 개선 요청 목록", description = "최신 30건과 전체·안 읽은 건수를 조회한다. 조회만으로는 읽음이 되지 않는다.")
    @ApiResponse(responseCode = "200", description = "개선 요청 목록과 다음 조회 기준")
    @ApiResponse(responseCode = "400", description = "잘못된 조회 조건")
    @ApiResponse(responseCode = "403", description = "운영자(ADMIN) 권한 필요")
    ImprovementPage list(
            @Parameter(description = "안 읽은 의견만 조회") @RequestParam(defaultValue = "false") boolean unread,
            @Parameter(description = "이 번호보다 이전의 의견 조회") @RequestParam(required = false) @Positive Long before) {
        return requests.list(unread, before);
    }

    @PutMapping("/admin/improvement-requests/{id}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "개선 요청 읽음 처리", description = "운영자끼리 공유하는 최초 열람 시각을 한 번만 기록한다.")
    @ApiResponse(responseCode = "204", description = "해당 번호에 읽지 않은 의견이 있으면 읽음으로 변경")
    @ApiResponse(responseCode = "400", description = "잘못된 의견 번호")
    @ApiResponse(responseCode = "403", description = "운영자(ADMIN) 권한 필요")
    void read(@PathVariable @Positive long id) {
        requests.read(id);
    }
}
