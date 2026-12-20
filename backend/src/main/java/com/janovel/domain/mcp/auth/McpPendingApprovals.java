package com.janovel.domain.mcp.auth;

import com.janovel.domain.auth.app.AuthProperties;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import java.util.Base64;
import java.util.Optional;
import java.util.Set;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.crypto.keygen.Base64StringKeyGenerator;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.util.WebUtils;

@Component
public class McpPendingApprovals {
    private static final Duration TTL = Duration.ofMinutes(5);
    private final Base64StringKeyGenerator keys = new Base64StringKeyGenerator(Base64.getUrlEncoder().withoutPadding());
    private final JdbcClient jdbc;
    private final boolean secure;
    private final String cookieName;

    McpPendingApprovals(JdbcClient jdbc, AuthProperties auth) {
        this.jdbc = jdbc;
        this.secure = auth.secureCookie();
        this.cookieName = secure ? "__Host-janovel_mcp" : "janovel_mcp";
    }

    @Transactional
    void remember(HttpServletRequest request, HttpServletResponse response, McpApproval approval) {
        lock(approval.userId(), approval.clientId());
        forget(request);
        String key = keys.generateKey();
        jdbc.sql("""
                INSERT INTO janovel_mcp_pending (browser_hash, user_id, client_id, redirect_uri, state,
                                                 code_challenge, scopes, expires_at)
                VALUES (sha256(convert_to(?, 'UTF8')), ?, ?, ?, ?, ?, ?, clock_timestamp() + ? * interval '1 second')
                """).params(key, approval.userId(), approval.clientId(), approval.redirectUri(), approval.state(),
                        approval.codeChallenge(), String.join(" ", approval.scopes()), TTL.toSeconds()).update();
        cookie(response, key, TTL);
    }

    Optional<McpApproval> find(HttpServletRequest request) {
        var cookie = WebUtils.getCookie(request, cookieName);
        if (cookie == null) return Optional.empty();
        // 소비한 요청을 다시 보내면 거절하고, 새 state로 시작하면 연결 화면을 연다.
        return jdbc.sql("""
                SELECT user_id, client_id, redirect_uri, state, code_challenge, scopes
                FROM janovel_mcp_pending
                WHERE browser_hash = sha256(convert_to(?, 'UTF8')) AND expires_at > clock_timestamp()
                  AND (NOT used OR state = ?)
                """).params(cookie.getValue(), request.getParameter("state"))
                .query((rs, row) -> new McpApproval(rs.getLong("user_id"), rs.getString("client_id"),
                        rs.getString("redirect_uri"), rs.getString("state"), rs.getString("code_challenge"),
                        Set.of(rs.getString("scopes").split(" ")))).optional();
    }

    boolean consume(HttpServletRequest request, McpApproval approval) {
        lock(approval.userId(), approval.clientId());
        var cookie = WebUtils.getCookie(request, cookieName);
        return cookie != null && jdbc.sql("""
                UPDATE janovel_mcp_pending SET used = true
                WHERE browser_hash = sha256(convert_to(?, 'UTF8')) AND user_id = ? AND client_id = ?
                  AND NOT used AND expires_at > clock_timestamp()
                """).params(cookie.getValue(), approval.userId(), approval.clientId()).update() == 1;
    }

    @Transactional
    public void cancel(long userId, String clientId) {
        lock(userId, clientId);
        jdbc.sql("UPDATE janovel_mcp_pending SET used = true WHERE user_id = ? AND client_id = ? AND NOT used")
                .params(userId, clientId).update();
        jdbc.sql("""
                DELETE FROM oauth2_authorization a USING oauth2_registered_client c
                WHERE a.registered_client_id = c.id AND c.client_id = ? AND a.principal_name = ?
                  AND a.authorization_grant_type <> 'urn:ietf:params:oauth:grant-type:device_code'
                """).params(clientId, Long.toString(userId)).update();
    }

    private void lock(long userId, String clientId) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")
                .param("mcp:" + userId + ":" + clientId).query((rs, row) -> 1).single();
    }

    public void clearBrowser(HttpServletRequest request, HttpServletResponse response) {
        if (WebUtils.getCookie(request, cookieName) == null) return;
        forget(request);
        cookie(response, "", Duration.ZERO);
    }

    private void forget(HttpServletRequest request) {
        var cookie = WebUtils.getCookie(request, cookieName);
        if (cookie != null) {
            jdbc.sql("DELETE FROM janovel_mcp_pending WHERE browser_hash = sha256(convert_to(?, 'UTF8'))")
                    .param(cookie.getValue()).update();
        }
    }

    private void cookie(HttpServletResponse response, String value, Duration ttl) {
        var cookie = ResponseCookie.from(cookieName, value).httpOnly(true).secure(secure)
                .sameSite("Lax").path("/").maxAge(ttl).build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    void removeExpired() {
        jdbc.sql("DELETE FROM janovel_mcp_pending WHERE expires_at <= statement_timestamp()").update();
    }
}
