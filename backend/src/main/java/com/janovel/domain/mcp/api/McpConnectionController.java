package com.janovel.domain.mcp.api;

import com.janovel.domain.mcp.auth.McpPendingApprovals;
import com.janovel.domain.mcp.auth.McpScopes;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/mcp/connections")
@Tag(name = "연결된 AI")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@ApiResponse(responseCode = "401", description = "웹 로그인 필요")
class McpConnectionController {
    private final JdbcClient jdbc;
    private final McpPendingApprovals pending;

    McpConnectionController(JdbcClient jdbc, McpPendingApprovals pending) {
        this.pending = pending;
        this.jdbc = jdbc;
    }

    @Schema(description = "내 계정에 연결된 앱, 허용한 작업과 최초 연결 시각")
    record McpConnectionView(String clientId, String name, List<String> scopes, OffsetDateTime connectedAt,
                             @Schema(description = "같은 연결에서 함께 사용할 수 있는 작업 조합")
                             List<List<String>> scopeSets) {}

    @GetMapping
    @Operation(summary = "연결된 AI 목록", description = "유효 기간이 남은 연결을 앱별로 묶어 허용한 작업을 보여 준다.")
    @ApiResponse(responseCode = "200", description = "내 계정에 연결된 앱 목록")
    List<McpConnectionView> list(@LoginUser long userId) {
        return jdbc.sql("""
                SELECT c.client_id, c.client_name, array_agg(DISTINCT a.authorized_scopes) AS grants,
                       min(a.authorization_code_issued_at) AS connected_at
                FROM oauth2_authorization a JOIN oauth2_registered_client c ON c.id = a.registered_client_id
                WHERE a.principal_name = ?
                  AND a.authorization_grant_type <> 'urn:ietf:params:oauth:grant-type:device_code'
                  AND ((a.access_token_expires_at > now()
                        AND a.access_token_metadata::jsonb ->> 'metadata.token.invalidated' = 'false')
                    OR (a.refresh_token_expires_at > now()
                        AND a.refresh_token_metadata::jsonb ->> 'metadata.token.invalidated' = 'false'))
                GROUP BY c.client_id, c.client_name ORDER BY connected_at DESC, c.client_id
                """).param(Long.toString(userId))
                .query((rs, row) -> {
                    var scopeSets = Arrays.stream((String[]) rs.getArray("grants").getArray())
                            .map(grant -> Arrays.stream(grant.split(",")).filter(McpScopes.WORK::contains).sorted().toList())
                            .distinct().toList();
                    var scopes = scopeSets.stream().flatMap(List::stream).distinct().sorted().toList();
                    return new McpConnectionView(rs.getString("client_id"), rs.getString("client_name"),
                            scopes, rs.getObject("connected_at", OffsetDateTime.class), scopeSets);
                })
                .list();
    }

    @DeleteMapping("/{clientId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "AI 연결 끊기", description = "로그인한 사용자의 이 앱에 대한 대기 중인 승인과 발급한 인가를 모두 지운다.")
    @ApiResponse(responseCode = "204", description = "연결 해제 완료. 다음 MCP 호출과 토큰 갱신부터 거절된다.")
    void disconnect(@LoginUser long userId, @PathVariable String clientId) {
        pending.cancel(userId, clientId);
    }
}
