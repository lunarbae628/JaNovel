package com.janovel.domain.experience.api;

import com.janovel.domain.experience.app.ExperienceInbox;
import com.janovel.domain.experience.dto.ExperienceImportWrite;
import com.janovel.domain.experience.dto.ExperienceInboxView;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/experience-inbox")
@Tag(name = "받은 경험")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@ApiResponse(responseCode = "401", description = "웹 로그인 필요")
class ExperienceInboxController {
    private final ExperienceInbox inbox;

    ExperienceInboxController(ExperienceInbox inbox) {
        this.inbox = inbox;
    }

    @Schema(description = "받은 경험에서 선택한 식별자")
    record InboxSelection(@NotEmpty @Size(max = 1000) List<@NotNull @Positive Long> ids) {}

    @GetMapping
    @Operation(summary = "받은 경험 목록", description = "로그인한 계정의 받은 경험을 최근에 받은 순서로 조회한다.")
    @ApiResponse(responseCode = "200", description = "선택을 기다리는 경험")
    List<ExperienceInboxView> list(@LoginUser long userId) {
        return inbox.list(userId);
    }

    @ApiResponse(responseCode = "409", description = "내 경험 식별자가 겹쳐 선택한 항목을 모두 받은 경험에 유지한다.")
    @PostMapping("/accept")
    @Operation(summary = "받은 경험을 내 경험에 저장", description = "선택한 내 항목을 저장하고 받은 경험에서 지운다.")
    @ApiResponse(responseCode = "200", description = "저장 결과. 다시 보낸 식별자와 다른 계정의 식별자는 무시한다.")
    @ApiResponse(responseCode = "400", description = "잘못된 선택 또는 내 경험 1,000개 한도 초과")
    ExperienceImportWrite.Result accept(@LoginUser long userId, @Valid @RequestBody InboxSelection selection) {
        return inbox.accept(userId, selection.ids());
    }

    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "받은 경험 지우기", description = "선택한 내 항목만 받은 경험에서 지운다.")
    @ApiResponse(responseCode = "204", description = "삭제 완료")
    @ApiResponse(responseCode = "400", description = "잘못된 선택")
    void discard(@LoginUser long userId, @Valid @RequestBody InboxSelection selection) {
        inbox.discard(userId, selection.ids());
    }
}
