package com.janovel.domain.auth.app;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;
import java.util.Set;
import org.apache.catalina.session.TooManyActiveSessionsException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.crypto.keygen.Base64StringKeyGenerator;
import org.springframework.security.oauth2.client.web.AuthorizationRequestRepository;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.util.WebUtils;
import tools.jackson.databind.json.JsonMapper;

@Component
public class OAuthAuthorizationRequests implements AuthorizationRequestRepository<OAuth2AuthorizationRequest> {

    private static final Duration TTL = Duration.ofMinutes(5);
    private static final int MAX_REQUESTS = 4;
    private final Base64StringKeyGenerator keys = new Base64StringKeyGenerator(Base64.getUrlEncoder().withoutPadding());
    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final boolean secure;
    private final String cookieName;
    private final int maximum;

    public OAuthAuthorizationRequests(JdbcClient jdbc, TransactionTemplate transactions, JsonMapper json,
            AuthProperties auth, @Value("${janovel.auth.max-oauth-sessions:1000}") int maximum) {
        this.jdbc = jdbc;
        this.transactions = transactions;
        this.json = json;
        this.secure = auth.secureCookie();
        this.cookieName = secure ? "__Host-janovel_login" : "janovel_login";
        this.maximum = maximum;
    }

    @Override
    public OAuth2AuthorizationRequest loadAuthorizationRequest(HttpServletRequest request) {
        return find(request, false);
    }

    @Override
    public void saveAuthorizationRequest(OAuth2AuthorizationRequest authorization, HttpServletRequest request,
            HttpServletResponse response) {
        if (authorization == null) {
            removeAuthorizationRequest(request, response);
            return;
        }
        String payload = json.writeValueAsString(new Pending(authorization.getAuthorizationUri(),
                authorization.getClientId(), authorization.getRedirectUri(), authorization.getScopes(),
                authorization.getAdditionalParameters(), authorization.getAttributes(),
                authorization.getAuthorizationRequestUri()));
        String browser = transactions.execute(status -> save(browser(request), authorization.getState(), payload));
        // 콜백에서 쿠키를 지우면 그 사이 다른 탭이 시작한 로그인까지 끊길 수 있다.
        var cookie = ResponseCookie.from(cookieName, browser).httpOnly(true).secure(secure)
                .sameSite("Lax").path("/").maxAge(TTL).build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    private String save(String browser, String state, String payload) {
        // 두 슬롯이 마지막 한 자리를 함께 차지하지 않도록 로그인 시작만 직렬화한다.
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended('janovel_oauth_pending', 0))")
                .query((rs, index) -> 1).single();
        removeExpired();
        if (browser == null || !jdbc.sql("SELECT EXISTS(SELECT 1 FROM janovel_oauth_pending WHERE browser_hash = ?)")
                .param(hash(browser)).query(Boolean.class).single()) {
            if (jdbc.sql("SELECT count(DISTINCT browser_hash) FROM janovel_oauth_pending")
                    .query(Integer.class).single() >= maximum) {
                throw new TooManyActiveSessionsException("OAuth 대기 세션 상한에 도달했습니다.", maximum);
            }
            browser = keys.generateKey();
        }
        byte[] hash = hash(browser);
        jdbc.sql("""
                INSERT INTO janovel_oauth_pending (browser_hash, state, payload, expires_at)
                VALUES (?, ?, ?, clock_timestamp() + ? * interval '1 second')
                ON CONFLICT (browser_hash, state) DO UPDATE
                SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at
                """).params(hash, state, payload, TTL.toSeconds()).update();
        jdbc.sql("""
                DELETE FROM janovel_oauth_pending WHERE browser_hash = ? AND state IN (
                    SELECT state FROM janovel_oauth_pending WHERE browser_hash = ?
                    ORDER BY expires_at DESC OFFSET ?
                )
                """).params(hash, hash, MAX_REQUESTS).update();
        return browser;
    }

    @Override
    public OAuth2AuthorizationRequest removeAuthorizationRequest(HttpServletRequest request, HttpServletResponse response) {
        return find(request, true);
    }

    private OAuth2AuthorizationRequest find(HttpServletRequest request, boolean remove) {
        String browser = browser(request);
        String state = request.getParameter("state");
        if (browser == null || state == null) return null;
        String sql = remove ? """
                DELETE FROM janovel_oauth_pending
                WHERE browser_hash = ? AND state = ? AND expires_at > clock_timestamp() RETURNING payload
                """ : """
                SELECT payload FROM janovel_oauth_pending
                WHERE browser_hash = ? AND state = ? AND expires_at > clock_timestamp()
                """;
        return jdbc.sql(sql).params(hash(browser), state).query(String.class).optional()
                .map(payload -> json.readValue(payload, Pending.class).restore(state)).orElse(null);
    }

    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    void removeExpired() {
        jdbc.sql("DELETE FROM janovel_oauth_pending WHERE expires_at <= statement_timestamp()").update();
    }

    private String browser(HttpServletRequest request) {
        var cookie = WebUtils.getCookie(request, cookieName);
        return cookie == null ? null : cookie.getValue();
    }

    private static byte[] hash(String browser) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(browser.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    // Google 인증에 필요한 nonce와 PKCE를 포함해 자바 객체 대신 요청 필드만 저장한다.
    private record Pending(String authorizationUri, String clientId, String redirectUri, Set<String> scopes,
            Map<String, Object> parameters, Map<String, Object> attributes, String requestUri) {
        OAuth2AuthorizationRequest restore(String state) {
            return OAuth2AuthorizationRequest.authorizationCode().authorizationUri(authorizationUri)
                    .clientId(clientId).redirectUri(redirectUri).scopes(scopes).state(state)
                    .additionalParameters(parameters).attributes(attributes).authorizationRequestUri(requestUri).build();
        }
    }
}
