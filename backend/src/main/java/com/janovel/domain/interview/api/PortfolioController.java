package com.janovel.domain.interview.api;

import com.janovel.domain.interview.app.Portfolios;
import com.janovel.domain.interview.dto.Portfolio;
import com.janovel.domain.interview.exception.InterviewErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import com.janovel.global.web.EntityVersion;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@Tag(name = "제출 서류")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/applications/{id}/portfolio")
@ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요")
@ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND. 지원 건을 찾을 수 없음")
public class PortfolioController {
    private final Portfolios portfolios;

    public PortfolioController(Portfolios portfolios) {
        this.portfolios = portfolios;
    }

    @Operation(summary = "제출 포트폴리오 조회", description = "등록 전에는 버전 0이다. 첨부 파일 주소는 5분 동안 유효하다.")
    @ApiResponse(responseCode = "200", description = "등록한 PDF와 본문, 버전")
    @GetMapping
    public ResponseEntity<Portfolio> get(@LoginUser long user, @PathVariable long id) {
        return response(portfolios.get(user, id));
    }

    @Operation(summary = "포트폴리오 PDF 삭제", description = "파일을 해제하고 이전 버전의 변경을 막기 위해 버전을 유지한다.")
    @ApiResponse(responseCode = "200", description = "파일을 비운 결과와 새 버전")
    @ApiResponse(responseCode = "400", description = "INVALID_VERSION. 버전 오류")
    @ApiResponse(responseCode = "409", description = "INTERVIEW_MATERIAL_CHANGED. 다른 곳에서 먼저 변경함")
    @DeleteMapping
    public ResponseEntity<Portfolio> delete(@LoginUser long user, @PathVariable long id,
            @Parameter(required = true, description = "조회한 버전") @RequestHeader(HttpHeaders.IF_MATCH) String tag) {
        return response(portfolios.delete(user, id, version(tag)));
    }

    @Operation(summary = "포트폴리오 PDF 저장", description = "10MB 이하의 PDF 한 개를 등록하거나 교체한다.")
    @ApiResponse(responseCode = "200", description = "저장한 PDF와 본문, 새 버전")
    @ApiResponse(responseCode = "400", description = "INVALID_PORTFOLIO 또는 INVALID_VERSION. 파일, 본문 또는 버전 오류")
    @ApiResponse(responseCode = "409", description = "INTERVIEW_MATERIAL_CHANGED. 다른 곳에서 먼저 변경함")
    @ApiResponse(responseCode = "413", description = "파일 용량 초과")
    @ApiResponse(responseCode = "415", description = "multipart/form-data 형식의 파일만 허용")
    @ApiResponse(responseCode = "503", description = "PORTFOLIO_STORAGE_UNAVAILABLE. 저장소 사용 불가")
    @PutMapping(consumes = "multipart/form-data")
    public ResponseEntity<Portfolio> upload(@LoginUser long user, @PathVariable long id,
            @Parameter(required = true, description = "조회한 버전") @RequestHeader(HttpHeaders.IF_MATCH) String tag,
            @RequestParam("file") MultipartFile file,
            @Parameter(description = "PDF에서 읽고 확인한 본문. 최대 40,000자, 생략 시 원본만 저장")
            @RequestPart(value = "body", required = false) String body) {
        return response(portfolios.save(user, id, version(tag), file, body == null ? "" : body));
    }

    private static long version(String tag) {
        var version = EntityVersion.parse(tag, InterviewErrorCode.INVALID_VERSION);
        if (version == null) throw new CustomException(InterviewErrorCode.INVALID_VERSION);
        return version;
    }

    private static ResponseEntity<Portfolio> response(Portfolio portfolio) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .eTag(EntityVersion.tag(portfolio.version())).body(portfolio);
    }
}
