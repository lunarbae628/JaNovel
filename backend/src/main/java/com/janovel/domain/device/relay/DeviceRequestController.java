package com.janovel.domain.device.relay;

import com.janovel.domain.device.auth.DeviceCaller;
import com.janovel.domain.device.relay.DeviceRelay.DeviceTask;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.security.SecurityScheme;
import io.swagger.v3.oas.annotations.enums.SecuritySchemeType;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/device/requests")
@ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "true")
@Tag(name = "기기 중계")
@SecurityScheme(name = "deviceToken", type = SecuritySchemeType.HTTP, scheme = "bearer", description = "device.chat 기기 토큰")
@SecurityRequirement(name = "deviceToken")
@ApiResponse(responseCode = "401", description = "유효한 기기 토큰 필요")
record DeviceRequestController(DeviceRelay relay) {
    @Schema(description = "기기에서 답을 만들 수 없을 때 대화에 남길 사유")
    record Failure(@NotBlank @Size(max = 2000) @Pattern(regexp = "[^\\x00]*") String reason) {}

    @GetMapping
    @Operation(summary = "기기 요청 가져오기", description = "현재 기기의 요청 한 건을 최대 25초 기다린다.")
    @ApiResponse(responseCode = "200", description = "이 기기만 답할 수 있는 요청")
    @ApiResponse(responseCode = "204", description = "대기 중인 요청이 없음",
            headers = @Header(name = "Retry-After", description = "폴링 자리가 없을 때 다시 시도하기까지의 초"))
    ResponseEntity<DeviceTask> poll() {
        var result = relay.claim(DeviceCaller.current());
        if (result.task().isPresent()) return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result.task().get());
        var response = ResponseEntity.noContent().cacheControl(CacheControl.noStore());
        if (result.holdUnavailable()) response.header("Retry-After", "5");
        return response.build();
    }

    @PostMapping("/{id}/reply")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "기기 답 전달", description = "가져간 요청의 응답 스키마에 맞는 JSON 객체를 보낸다.")
    @ApiResponse(responseCode = "204", description = "기기 답 접수")
    @ApiResponse(responseCode = "400", description = "이 요청의 JSON 스키마와 맞지 않는 답")
    @ApiResponse(responseCode = "404", description = "다른 연결의 요청 또는 이미 끝난 요청")
    void reply(@PathVariable UUID id, @RequestBody JsonNode answer) {
        relay.reply(DeviceCaller.current(), id, answer);
    }

    @PostMapping("/{id}/fail")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "기기 거절 사유 전달", description = "사유는 대화의 답으로 저장한다.")
    @ApiResponse(responseCode = "204", description = "거절 사유 접수")
    @ApiResponse(responseCode = "400", description = "빈 사유, 널 문자 또는 2,000자 초과")
    @ApiResponse(responseCode = "404", description = "다른 연결의 요청 또는 이미 끝난 요청")
    void fail(@PathVariable UUID id, @Valid @RequestBody Failure failure) {
        relay.fail(DeviceCaller.current(), id, failure.reason());
    }
}
