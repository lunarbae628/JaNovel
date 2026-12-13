package com.janovel.domain.mcp.auth;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.web.util.UriComponentsBuilder;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpSharedApprovalTests extends McpFlowSupport {
    @Autowired JdbcClient jdbc;
    @Autowired DataSource dataSource;

    @Test
    @DisplayName("승인 시 세션 ID와 쿠키를 교체하고 기존 세션 없이도 같은 브라우저의 승인만 허용한다")
    void browserBoundAcrossServers() throws Exception {
        long user = users.create();
        var client = register();
        var session = new MockHttpSession();
        var id = session.getId();
        var granted = approve(start(client), users.bearerFor(user), List.of(SCOPE), session);
        assertNotEquals(id, session.getId());
        assertTrue(granted.cookie().isHttpOnly());
        assertTrue(granted.cookie().getSecure());
        assertNull(granted.cookie().getDomain());
        assertEquals("/", granted.cookie().getPath());
        assertEquals("Lax", granted.cookie().getAttribute("SameSite"));
        assertEquals(300, granted.cookie().getMaxAge());
        var missingCookie = mvc.perform(get(granted.url()).session(session)).andExpect(status().is3xxRedirection())
                .andReturn().getResponse().getRedirectedUrl();
        assertTrue(missingCookie.startsWith("/connect?continue="));
        var next = approve(start(client), users.bearerFor(user), List.of(SCOPE), session, granted.cookie());
        assertNotEquals(granted.cookie().getValue(), next.cookie().getValue());
        assertNull(query(authorize(granted), "code"));
        var wrongState = UriComponentsBuilder.fromUri(next.url()).replaceQueryParam("state", "different").build(true).toUri();
        var wrongChallenge = UriComponentsBuilder.fromUri(next.url()).replaceQueryParam("code_challenge", "b".repeat(43)).build(true).toUri();
        assertEquals("access_denied", query(authorize(wrongState, next.cookie()), "error"));
        assertEquals("access_denied", query(authorize(wrongChallenge, next.cookie()), "error"));
        assertNotNull(query(authorize(next), "code"));
    }

    @Test
    @DisplayName("사전 검증을 거치지 않은 인가 요청의 오류를 등록되지 않은 주소로 보내지 않는다")
    void neverRedirectsToUnverifiedCallback() throws Exception {
        var approval = approve(start(register()));
        var invalid = UriComponentsBuilder.fromUri(approval.url())
                .replaceQueryParam("redirect_uri", "https://unregistered.example/callback")
                .queryParam("request_uri", "urn:invalid").build(true).toUri();
        mvc.perform(get(invalid).cookie(approval.cookie()))
                .andExpect(status().isBadRequest()).andExpect(header().doesNotExist("Location"));
        assertNotNull(query(authorize(approval), "code"));
    }

    @Test
    @DisplayName("인가 코드 저장이 지연돼도 승인 소비와 코드 저장 사이에 연결 해제가 끼어들지 않는다")
    void disconnectWaitsForCodeSave() throws Exception {
        long user = users.create();
        String client = register();
        var approval = approve(start(client), users.bearerFor(user), List.of(SCOPE));
        try (var pool = Executors.newFixedThreadPool(2);
             var connection = dataSource.getConnection(); var sql = connection.createStatement()) {
            connection.setAutoCommit(false);
            sql.execute("LOCK TABLE oauth2_authorization IN SHARE MODE");
            var authorize = pool.submit(() -> authorize(approval));
            await().atMost(Duration.ofSeconds(5)).until(() -> jdbc.sql("""
                    SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation = 'oauth2_authorization'::regclass
                                  AND mode = 'RowExclusiveLock' AND NOT granted)
                    """).query(Boolean.class).single());
            assertFalse(jdbc.sql("SELECT used FROM janovel_mcp_pending WHERE user_id = ?")
                    .param(user).query(Boolean.class).single());
            var disconnect = pool.submit(() -> mvc.perform(delete("/api/mcp/connections/{id}", client)
                    .header("Authorization", users.bearerFor(user))).andExpect(status().isNoContent()));
            await().atMost(Duration.ofSeconds(5)).until(() -> jdbc.sql("""
                    SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted)
                    """).query(Boolean.class).single());
            connection.commit();
            var code = query(authorize.get(), "code");
            assertNotNull(code);
            disconnect.get();
            assertFalse(jdbc.sql("SELECT EXISTS(SELECT 1 FROM oauth2_authorization WHERE authorization_code_value = ?)")
                    .param(code).query(Boolean.class).single());
        }
    }

    @Test
    @DisplayName("세션을 공유하지 않는 두 요청이 동시에 같은 승인을 소비하면 한 번만 코드를 발급한다")
    void consumesOnce() throws Exception {
        var pending = approve(start(register()));
        try (var pool = Executors.newFixedThreadPool(2)) {
            var gate = new CountDownLatch(1);
            Callable<String> attempt = () -> { gate.await(); return authorize(pending); };
            var a = pool.submit(attempt);
            var b = pool.submit(attempt);
            gate.countDown();
            var results = List.of(a.get(), b.get());
            assertEquals(1, results.stream().filter(url -> query(url, "code") != null).count());
            assertEquals(1, results.stream().filter(url -> "access_denied".equals(query(url, "error"))).count());
        }
    }

    @Test
    @DisplayName("승인 쿠키가 없는 요청으로 연결을 끊어도 이전 브라우저의 승인으로 코드를 받을 수 없다")
    void revokesAcrossServers() throws Exception {
        long user = users.create();
        var client = register();
        var approval = approve(start(client), users.bearerFor(user), List.of(SCOPE));
        mvc.perform(delete("/api/mcp/connections/{id}", client).header("Authorization", users.bearerFor(user)))
                .andExpect(status().isNoContent());
        assertEquals("access_denied", query(authorize(approval), "error"));
    }

    @Test
    @DisplayName("쿠키가 남아 있어도 DB에서 만료된 승인으로 코드를 받을 수 없다")
    void expiresOnServer() throws Exception {
        long user = users.create();
        var approval = approve(start(register()), users.bearerFor(user), List.of(SCOPE));
        assertEquals(1, jdbc.sql("UPDATE janovel_mcp_pending SET expires_at = now() WHERE user_id = ?").param(user).update());
        assertNull(query(authorize(approval), "code"));
    }

    @Test
    @DisplayName("로그아웃한 브라우저의 대기 승인은 쿠키를 다시 보내도 사용할 수 없다")
    void logoutCancelsApproval() throws Exception {
        var approval = approve(start(register()));
        mvc.perform(post("/api/auth/logout").header("Origin", ISSUER).cookie(approval.cookie()))
                .andExpect(status().isNoContent()).andExpect(cookie().maxAge("__Host-janovel_mcp", 0));
        assertNull(query(authorize(approval), "code"));
    }
}
