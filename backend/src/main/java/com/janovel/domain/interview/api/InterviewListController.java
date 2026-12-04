package com.janovel.domain.interview.api;

import com.janovel.domain.interview.app.InterviewPreparations;
import com.janovel.domain.interview.dto.InterviewSummary;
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

@Tag(name = "면접 준비")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
public class InterviewListController {
    private final InterviewPreparations preparations;

    public InterviewListController(InterviewPreparations preparations) {
        this.preparations = preparations;
    }

    @Operation(summary = "내 면접 목록 요약", description = "내 지원 건마다 질문 수와 연습 기록 요약을 반환한다. 준비가 없어도 0과 빈 배열을 준다.")
    @ApiResponse(responseCode = "200", description = "내 면접 요약 목록. 지원 건이 없으면 빈 배열")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @GetMapping("/api/interviews")
    public ResponseEntity<List<InterviewSummary>> list(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(preparations.list(userId));
    }
}
