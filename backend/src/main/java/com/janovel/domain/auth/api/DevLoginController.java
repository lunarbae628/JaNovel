package com.janovel.domain.auth.api;

import com.janovel.domain.auth.app.AuthCookies;
import com.janovel.domain.auth.app.AuthSessions;
import com.janovel.domain.auth.app.DevAccount;
import com.janovel.domain.auth.app.RefreshTokens;
import com.janovel.domain.auth.dto.AuthSession;
import com.janovel.domain.mcp.auth.McpPendingApprovals;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "인증")
@SecurityRequirements
@Profile("local")
@RestController
public class DevLoginController {

    private final DevAccount devAccount;
    private final AuthSessions sessions;
    private final AuthCookies cookies;
    private final RefreshTokens refreshTokens;
    private final McpPendingApprovals approvals;

    public DevLoginController(DevAccount devAccount, AuthSessions sessions, AuthCookies cookies, RefreshTokens refreshTokens,
            McpPendingApprovals approvals) {
        this.approvals = approvals;
        this.devAccount = devAccount;
        this.sessions = sessions;
        this.cookies = cookies;
        this.refreshTokens = refreshTokens;
    }

    @Operation(summary = "로컬 개발 로그인", description = "고정된 개발 계정으로 로그인한다.")
    @ApiResponse(responseCode = "200", description = "개발 계정 정보와 액세스 토큰")
    @ApiResponse(responseCode = "403", description = "`ORIGIN_NOT_ALLOWED`: 허용하지 않은 요청 출처")
    @PostMapping("/api/auth/dev-login")
    public AuthSession login(@CookieValue(name = AuthCookies.PENDING_NAME, required = false) String pendingToken,
            HttpServletRequest request, HttpServletResponse response) {
        cookies.requireAllowedOrigin(request);
        approvals.clearBrowser(request, response);
        long userId = devAccount.findOrCreate();
        var session = sessions.start(userId);
        if (pendingToken != null) {
            refreshTokens.revoke(pendingToken);
            cookies.clearPending(response);
        }
        cookies.set(response, session.rawToken());
        return session.session();
    }
}
