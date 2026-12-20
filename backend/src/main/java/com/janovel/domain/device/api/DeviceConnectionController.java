package com.janovel.domain.device.api;

import com.janovel.domain.device.auth.DeviceApprovals;
import com.janovel.domain.device.auth.DeviceClient;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/device/connections")
@ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "true")
@Tag(name = "기기 연결")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@ApiResponse(responseCode = "401", description = "웹 로그인 필요")
record DeviceConnectionController(JdbcClient jdbc, DeviceApprovals approvals) {
    @Schema(description = "내 PC에 연결한 AI와 최근 온라인 여부")
    record DeviceConnectionView(String agent, String name, OffsetDateTime connectedAt, boolean online,
                                @Schema(description = "다음 연결 확인까지 남은 밀리초, 오프라인이면 0") long onlineForMs) {}

    @GetMapping
    @Operation(summary = "내 기기 연결 목록", description = "갱신할 수 있는 기기의 연결 시각과 현재 응답 가능 여부를 조회한다.")
    @ApiResponse(responseCode = "200", description = "로그인한 사용자의 기기 목록")
    List<DeviceConnectionView> list(@LoginUser long user) {
        return jdbc.sql("""
                SELECT d.agent, d.connected_at,
                       greatest(0, extract(epoch FROM (greatest(d.last_polled_at + interval '35 seconds',
                           r.expires_at) - now())) * 1000)::bigint AS online_ms
                FROM device_connections d JOIN oauth2_authorization a ON a.id = d.authorization_id
                LEFT JOIN device_requests r ON r.claimed_by = d.authorization_id AND r.status = 'claimed'
                WHERE d.user_id = ? AND a.refresh_token_expires_at > now()
                  AND a.refresh_token_metadata::jsonb ->> 'metadata.token.invalidated' = 'false'
                ORDER BY d.connected_at DESC
                """).param(user).query((rs, i) -> new DeviceConnectionView(rs.getString("agent"),
                        DeviceClient.name(rs.getString("agent")), rs.getObject("connected_at", OffsetDateTime.class),
                        rs.getLong("online_ms") > 0, rs.getLong("online_ms"))).list();
    }

    @DeleteMapping("/{agent}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "내 기기 연결 끊기", description = "기기 인가와 처리 중인 요청을 지운다.")
    @ApiResponse(responseCode = "204", description = "연결 해제 완료")
    void disconnect(@LoginUser long user, @PathVariable String agent) {
        approvals.disconnect(user, agent);
    }
}
