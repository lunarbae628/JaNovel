package com.janovel.domain.auth.api;

import com.janovel.domain.auth.app.AuthCookies;
import com.janovel.domain.auth.app.AuthSessions;
import com.janovel.domain.auth.app.RefreshTokens;
import com.janovel.domain.auth.dto.AuthSession;
import com.janovel.domain.auth.exception.AuthErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.domain.mcp.auth.McpPendingApprovals;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "인증")
@SecurityRequirements
@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthSessions sessions;
    private final RefreshTokens refreshTokens;
    private final AuthCookies cookies;
    private final McpPendingApprovals approvals;

    public AuthController(AuthSessions sessions, RefreshTokens refreshTokens, AuthCookies cookies,
            McpPendingApprovals approvals) {
        this.approvals = approvals;
        this.sessions = sessions;
        this.refreshTokens = refreshTokens;
        this.cookies = cookies;
    }

    @Operation(summary = "로그인 갱신", description = "리프레시 쿠키를 교체하고 새 액세스 토큰을 돌려준다.")
    @ApiResponse(responseCode = "200", description = "새 액세스 토큰과 사용자 정보")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 쿠키 없음·만료·폐기")
    @ApiResponse(responseCode = "403", description = "`ORIGIN_NOT_ALLOWED`: 허용하지 않은 요청 출처")
    @PostMapping("/refresh")
    public AuthSession refresh(@CookieValue(name = AuthCookies.NAME, required = false) String token,
            @CookieValue(name = AuthCookies.PENDING_NAME, required = false) String pendingToken,
            HttpServletRequest request, HttpServletResponse response) {
        cookies.requireAllowedOrigin(request);
        var refreshed = sessions.refresh(pendingToken == null ? token : pendingToken).orElseThrow(() -> new CustomException(AuthErrorCode.AUTH_REQUIRED));
        if (pendingToken != null) {
            refreshTokens.revoke(token);
            cookies.clearPending(response);
        }
        cookies.set(response, refreshed.rawToken());
        return refreshed.session();
    }

    @Operation(summary = "로그아웃", description = "현재 브라우저의 리프레시 토큰을 폐기하고 쿠키를 지운다.")
    @ApiResponse(responseCode = "204", description = "로그아웃했다.")
    @ApiResponse(responseCode = "403", description = "`ORIGIN_NOT_ALLOWED`: 허용하지 않은 요청 출처")
    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(@CookieValue(name = AuthCookies.NAME, required = false) String token,
            @CookieValue(name = AuthCookies.PENDING_NAME, required = false) String pendingToken,
            HttpServletRequest request, HttpServletResponse response) {
        cookies.requireAllowedOrigin(request);
        approvals.clearBrowser(request, response);
        refreshTokens.revoke(token);
        refreshTokens.revoke(pendingToken);
        cookies.clear(response);
        if (pendingToken != null) cookies.clearPending(response);
    }
}
