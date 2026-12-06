package com.janovel.domain.application.api;

import com.janovel.domain.application.app.ApplicationStatuses;
import com.janovel.domain.application.dto.ApplicationStatusInput;
import com.janovel.domain.application.dto.ApplicationStatusOrder;
import com.janovel.domain.application.dto.ApplicationStatusView;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "지원 상태", description = "로그인한 계정이 모든 지원 건에서 사용하는 상태 목록을 관리한다.")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api/application-statuses")
public class ApplicationStatusController {

    private final ApplicationStatuses statuses;

    public ApplicationStatusController(ApplicationStatuses statuses) {
        this.statuses = statuses;
    }

    @Operation(summary = "내 지원 상태 조회", description = "등록된 상태가 없으면 기본 목록을 만들고, 쓰는 지원 건 수와 함께 순서대로 조회한다.")
    @ApiResponse(responseCode = "200", description = "내 상태 목록")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @GetMapping
    public ResponseEntity<List<ApplicationStatusView>> list(@LoginUser long userId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(statuses.list(userId));
    }

    @Operation(summary = "지원 상태 추가", description = "내 상태 목록 맨 뒤에 항목을 추가한다.")
    @ApiResponse(responseCode = "201", description = "추가한 상태")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST: 이름·색·묶음 오류. STATUS_LIMIT_EXCEEDED: 상태를 30개 이미 갖고 있다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "409", description = "STATUS_NAME_DUPLICATE: 같은 이름의 상태가 이미 있다.")
    @PostMapping
    public ResponseEntity<ApplicationStatusView> add(@LoginUser long userId, @Valid @RequestBody ApplicationStatusInput request) {
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(statuses.add(userId, request));
    }

    @Operation(summary = "지원 상태 수정", description = "내 상태의 이름·색·묶음을 보낸 값으로 바꾼다.")
    @ApiResponse(responseCode = "200", description = "수정한 상태")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST: 이름·색·묶음 오류")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "STATUS_NOT_FOUND: 없거나 다른 계정의 상태")
    @ApiResponse(responseCode = "409", description = "STATUS_NAME_DUPLICATE: 같은 이름의 다른 상태가 이미 있다.")
    @PatchMapping("/{id}")
    public ResponseEntity<ApplicationStatusView> update(@LoginUser long userId, @PathVariable long id,
                                                         @Valid @RequestBody ApplicationStatusInput request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(statuses.update(userId, id, request));
    }

    @Operation(summary = "지원 상태 순서 변경", description = "내 상태 번호를 각 한 번씩 보내 목록 순서를 바꾼다.")
    @ApiResponse(responseCode = "200", description = "새 순서의 내 상태 목록")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST: 번호 형식 오류. STATUS_ORDER_MISMATCH: 내 상태 번호 전체와 다르다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @PutMapping("/order")
    public ResponseEntity<List<ApplicationStatusView>> reorder(@LoginUser long userId,
                                                                @Valid @RequestBody ApplicationStatusOrder request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(statuses.reorder(userId, request.ids()));
    }

    @Operation(summary = "지원 상태 삭제", description = "쓰는 지원 건이 있다면 지정한 상태로 먼저 옮기고 각 지원 건 버전을 올린다.")
    @ApiResponse(responseCode = "204", description = "삭제했다.")
    @ApiResponse(responseCode = "400", description = "STATUS_MOVE_REQUIRED: 지원 건을 옮길 다른 상태가 필요하다. STATUS_LAST_ONE: 마지막 상태는 지울 수 없다.")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED: 로그인 필요 또는 토큰 만료")
    @ApiResponse(responseCode = "404", description = "STATUS_NOT_FOUND: 대상이나 옮길 상태가 없거나 다른 계정의 상태다.")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@LoginUser long userId, @PathVariable long id,
            @Parameter(description = "삭제할 상태를 쓰는 지원 건의 이동 대상 상태 번호")
            @RequestParam(required = false) Long moveTo) {
        statuses.delete(userId, id, moveTo);
        return ResponseEntity.noContent().build();
    }
}
