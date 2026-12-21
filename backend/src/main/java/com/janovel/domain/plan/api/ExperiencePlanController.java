package com.janovel.domain.plan.api;

import com.janovel.domain.plan.app.ExperiencePlans;
import com.janovel.domain.plan.app.PlanRecommendations;
import com.janovel.domain.plan.dto.ExperiencePlan;
import com.janovel.domain.plan.dto.PlanWrite;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@Tag(name = "경험 배치", description = "지원 건의 자소서 문항별 경험과 추천 근거")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/applications/{id}/experience-plan")
public class ExperiencePlanController {
    private final ExperiencePlans plans;
    private final PlanRecommendations recommendations;

    public ExperiencePlanController(ExperiencePlans plans, PlanRecommendations recommendations) {
        this.plans = plans;
        this.recommendations = recommendations;
    }

    @Operation(summary = "전체 문항의 경험 배치 조회", description = "저장하거나 건너뛴 적이 없고 작성한 글도 없으면 started가 false다.")
    @ApiResponse(responseCode = "200", description = "현재 문항 순서의 배치와 두 버전")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED 로그인 필요")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND 없거나 다른 계정의 지원 건")
    @GetMapping
    public ResponseEntity<ExperiencePlan> get(@LoginUser long userId, @PathVariable long id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(plans.get(userId, id));
    }

    @Operation(summary = "경험 배치 전체 저장", description = "모든 문항과 조회한 배치·문항 묶음 버전을 보낸다. 첫 화면에서 건너뛰면 빈 배치를 저장한다. 작성 중인 글은 바뀌지 않는다.")
    @ApiResponse(responseCode = "200", description = "저장한 배치와 새 버전")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST 형식 오류 또는 중복")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED 로그인 필요")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND 없거나 다른 계정의 지원 건")
    @ApiResponse(responseCode = "409", description = "EXPERIENCE_PLAN_CONFLICT 배치·문항·경험·추천이 바뀌었거나 사용할 수 없음")
    @PutMapping
    public ResponseEntity<ExperiencePlan> save(@LoginUser long userId, @PathVariable long id,
            @Valid @RequestBody PlanWrite request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(plans.save(userId, id, request));
    }

    @Operation(summary = "빈 문항의 경험 추천", description = "현재 선택을 보낸다. 공고와 이용 가능한 인사이트, 문항 전체, 내 경험을 함께 검토한다. 배치나 글을 변경하지 않는다.")
    @ApiResponse(responseCode = "200", description = "근거를 확인한 추천. 어울리는 경험이 없으면 빈 목록")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST 형식 오류 또는 중복, EXPERIENCE_PLAN_TOO_LONG 입력 분량 초과")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED 로그인 필요")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND 없거나 다른 계정의 지원 건")
    @ApiResponse(responseCode = "409", description = "EXPERIENCE_PLAN_CONFLICT 배치 또는 추천에 사용한 자료 변경")
    @ApiResponse(responseCode = "429", description = "TOO_MANY_REQUESTS 사용자별 60초간 10회 초과")
    @ApiResponse(responseCode = "502", description = "WRITING_CHAT_FAILED 추천 응답 오류")
    @ApiResponse(responseCode = "503", description = "AI_BUSY 또는 WRITING_CHAT_UNAVAILABLE 추천을 요청할 수 없음")
    @ApiResponse(responseCode = "504", description = "WRITING_CHAT_TIMEOUT 추천 대기 시간 초과")
    @PostMapping("/recommendations")
    public ResponseEntity<ExperiencePlan.Suggestions> suggest(@LoginUser long userId, @PathVariable long id,
            @Valid @RequestBody PlanWrite request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(recommendations.suggest(userId, id, request));
    }
}
