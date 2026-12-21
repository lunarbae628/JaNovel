package com.janovel.domain.admin.api;

import com.janovel.domain.admin.app.AdminMembers;
import com.janovel.domain.admin.dto.MemberPage;
import com.janovel.domain.admin.dto.MemberQuota;
import com.janovel.domain.admin.dto.MemberQuota.Change;
import com.janovel.domain.admin.dto.MemberQuota.Member;
import com.janovel.domain.admin.dto.MemberQuota.Search;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/members")
@Tag(name = "회원 관리")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@ApiResponse(responseCode = "401", description = "웹 로그인 필요")
@ApiResponse(responseCode = "403", description = "운영자(ADMIN) 권한 필요")
class AdminMemberController {
    private final AdminMembers members;

    AdminMemberController(AdminMembers members) {
        this.members = members;
    }

    @GetMapping
    @Operation(summary = "회원 목록 조회", description = "회원 번호가 큰 순서로 20명씩 조회한다. 다음 목록은 응답의 nextBefore를 before로 보낸다.")
    @ApiResponse(responseCode = "200", description = "회원 번호, 이름, 이메일과 전체 인원, 다음 조회 기준")
    @ApiResponse(responseCode = "400", description = "조회 기준이 양의 정수가 아님")
    ResponseEntity<MemberPage> list(
            @Parameter(description = "이 번호보다 작은 회원만 조회") @RequestParam(required = false) @Positive Long before) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(members.list(before));
    }

    @PostMapping("/search")
    @Operation(summary = "회원 검색", description = "회원 번호 또는 이름·이메일의 일부로 최대 20명을 찾는다. 검색어는 본문으로 받는다.")
    @ApiResponse(responseCode = "200", description = "회원 번호, 이름과 이메일")
    @ApiResponse(responseCode = "400", description = "빈 검색어나 254자를 넘는 검색어")
    ResponseEntity<List<Member>> search(@Valid @RequestBody Search request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(members.search(request.query().strip()));
    }

    @GetMapping("/{id}/quota")
    @Operation(summary = "회원 AI 한도 조회", description = "한국 날짜 기준 사용량과 이벤트를 포함한 적용 한도, 개인 설정과 선택 가능한 요금제를 조회한다.")
    @ApiResponse(responseCode = "200", description = "회원 한도와 설정 버전")
    @ApiResponse(responseCode = "404", description = "없는 회원")
    ResponseEntity<MemberQuota> get(@PathVariable long id) {
        return response(members.get(id));
    }

    @PutMapping("/{id}/quota")
    @Operation(summary = "회원 AI 한도 변경", description = "조회한 버전을 `If-Match`에 보내 회원의 요금제와 여섯 개인 한도를 함께 저장한다. 기존 적용 종료 시각과 사용 횟수, 운영자 권한은 유지한다.")
    @ApiResponse(responseCode = "200", description = "변경 직후 적용 한도와 새 버전")
    @ApiResponse(responseCode = "400", description = "`INVALID_PLAN`은 없는 요금제, `INVALID_REQUEST`는 잘못된 한도, `INVALID_VERSION`은 If-Match 누락")
    @ApiResponse(responseCode = "404", description = "없는 회원")
    @ApiResponse(responseCode = "409", description = "`MEMBER_QUOTA_CONFLICT`는 다른 운영자가 변경했거나 적용 기간이 바뀐 경우")
    ResponseEntity<MemberQuota> change(@LoginUser long adminId, @PathVariable long id,
            @Parameter(required = true, description = "조회 응답 본문의 설정 버전(version)")
            @RequestHeader(name = "If-Match", required = false) String version,
            @Valid @RequestBody Change request) {
        return response(members.change(adminId, id, version, request));
    }

    private ResponseEntity<MemberQuota> response(MemberQuota result) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
    }
}
