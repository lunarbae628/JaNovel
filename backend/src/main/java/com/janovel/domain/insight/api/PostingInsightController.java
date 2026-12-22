package com.janovel.domain.insight.api;

import com.janovel.domain.insight.app.MyInsights;
import com.janovel.domain.insight.app.PostingInsights;
import com.janovel.domain.insight.dto.InsightView;
import com.janovel.domain.insight.exception.InsightErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import com.janovel.global.web.EntityVersion;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "공고 인사이트", description = "지원 건의 JaNovel 인사이트(직무 분석)와 사용자 AI가 저장한 내 AI 인사이트를 조회하고, 분석을 요청한다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/applications/{id}/insight")
public class PostingInsightController {

    private final PostingInsights insights;
    private final MyInsights mine;

    public PostingInsightController(PostingInsights insights, MyInsights mine) {
        this.insights = insights;
        this.mine = mine;
    }

    @Operation(summary = "인사이트 조회",
            description = "JaNovel 인사이트와 본인의 지원 전략, 내 AI 인사이트를 함께 준다. 같은 공개 공고·직무에 완료된 공유 결과가 있으면 그것을, 없으면 지원 건 전용 결과를 준다. 구독하지 않았으면 `janovel.state`가 `locked`이고 결과가 없다. 분석 중에는 2~3초 간격으로 다시 조회하며, 이 조회는 요청 제한에 들지 않는다.")
    @ApiResponse(responseCode = "200", description = "현재 인사이트")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND: 없거나 다른 계정의 지원 건")
    @GetMapping
    public ResponseEntity<InsightView> get(@LoginUser long userId, @PathVariable long id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(insights.view(userId, id));
    }

    @Operation(summary = "JaNovel 인사이트 분석 요청",
            description = "strategy=true는 기존 조사로 본인 전략만 만든다. 기본 요청은 조사 후 지원 전략도 준비한다. 대기 중이거나 분석 중이면 그 작업에 합류한다. 결과가 없거나 실패했거나 공고 내용이 바뀌었거나 생성 후 7일이 지났을 때만 새로 분석한다. 사용자별로 최근 60초 동안 5회까지 호출할 수 있고, 새 분석은 한국 시간 하루 20건까지 시작한다. 분석은 백그라운드에서 돌므로 조회 API로 상태를 확인한다.")
    @ApiResponse(responseCode = "202", description = "대기·분석 중. 현재 인사이트를 함께 준다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "403", description = "INSIGHT_SUBSCRIPTION_REQUIRED: 구독하지 않은 계정")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND: 없거나 다른 계정의 지원 건")
    @ApiResponse(responseCode = "409", description = "INSIGHT_NOT_DUE: 다시 분석할 조건이 아니거나 전략에 쓸 조사 결과 또는 경험이 없음")
    @ApiResponse(responseCode = "429", description = "TOO_MANY_REQUESTS: 분당 한도 초과. INSIGHT_DAILY_LIMIT: 오늘 새 분석 20건을 다 썼다.",
            headers = @Header(name = "Retry-After", description = "분당 한도 초과 시 다시 요청할 수 있을 때까지 남은 초"))
    @PostMapping
    public ResponseEntity<InsightView> request(@LoginUser long userId, @PathVariable long id,
            @Parameter(description = "저장된 조사로 내 지원 전략만 생성 또는 재시도")
            @RequestParam(defaultValue = "false") boolean strategy) {
        var result = strategy ? insights.requestStrategy(userId, id) : insights.request(userId, id);
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).body(result);
    }

    @Operation(summary = "내 AI 인사이트 삭제", description = "조회한 mine.version을 If-Match에 보내면 그 버전의 내 AI 인사이트만 지운다. 이미 없어도 204다. JaNovel 인사이트는 지울 수 없다.")
    @ApiResponse(responseCode = "204", description = "삭제했거나 이미 없다.")
    @ApiResponse(responseCode = "400", description = "INVALID_VERSION: If-Match가 없거나 버전 번호 형식이 잘못됐다.")
    @ApiResponse(responseCode = "409", description = "INSIGHT_CONFLICT: 조회 이후 새 분석이 저장됐다. 다시 조회한다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND: 없거나 다른 계정의 지원 건")
    @DeleteMapping("/mine")
    public ResponseEntity<Void> deleteMine(
            @LoginUser long userId, @PathVariable long id,
            @Parameter(in = ParameterIn.HEADER, name = "If-Match", required = true, description = "조회한 mine.version")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch) {
        Long version = EntityVersion.parse(ifMatch, InsightErrorCode.INVALID_VERSION);
        if (version == null) throw new CustomException(InsightErrorCode.INVALID_VERSION);
        mine.delete(userId, id, version);
        return ResponseEntity.noContent().build();
    }
}
