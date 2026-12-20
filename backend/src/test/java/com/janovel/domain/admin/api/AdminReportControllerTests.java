package com.janovel.domain.admin.api;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
// 전체 회원 수와 날짜별 통계에 앞서 실행한 다른 테스트의 가입 이력이 섞이지 않게 한다.
@DirtiesContext(classMode = DirtiesContext.ClassMode.BEFORE_CLASS)
@Transactional
class AdminReportControllerTests {
    private static final String DASHBOARD = "/api/admin/dashboard";
    private static final String USAGE = "/api/admin/ai-usage";
    private static final ZoneId KOREA = ZoneId.of("Asia/Seoul");
    private final LocalDate today = LocalDate.now(KOREA);
    private final OffsetDateTime midnight = today.atStartOfDay(KOREA).toOffsetDateTime();
    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;

    private ResultActions report(String path, long id) throws Exception {
        return mvc.perform(get(path).header("Authorization", users.bearerFor(id)));
    }

    private long admin() {
        long id = users.create();
        jdbc.sql("UPDATE users SET role = 'ADMIN' WHERE id = ?").param(id).update();
        return id;
    }

    private void call(long id, OffsetDateTime at, String feature, String model, String status, int ms, Long cost) {
        jdbc.sql("""
                INSERT INTO ai_usage(user_id, called_at, feature, model, status, duration_ms, cost_microusd,
                    effort, input_tokens, output_tokens, cached_tokens, cache_write_tokens)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'low', 100, 50, 20, 5)
                """).params(id, at, feature, model, status, ms, cost).update();
    }

    @Test
    @DisplayName("두 통계 모두 로그인과 현행 운영자 권한을 확인하고 7일과 30일만 허용한다")
    void access() throws Exception {
        long id = admin();
        String token = users.bearerFor(id);
        for (String path : new String[]{DASHBOARD, USAGE}) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            report(path, users.create()).andExpect(status().isForbidden());
            report(path + "?days=8", id).andExpect(status().isBadRequest());
            report(path + "?days=30", id).andExpect(status().isOk());
        }
        jdbc.sql("UPDATE users SET role = 'USER' WHERE id = ?").param(id).update();
        for (String path : new String[]{DASHBOARD, USAGE}) {
            mvc.perform(get(path).header("Authorization", token)).andExpect(status().isForbidden());
        }
    }

    @Test
    @DisplayName("한국 자정과 조회 첫날을 구분하고 빈 날짜를 채우며 최근 다섯 의견은 읽지 않은 채 요약한다")
    void dashboard() throws Exception {
        long id = admin();
        long other = users.create();
        jdbc.sql("UPDATE users SET created_at = ? WHERE id = ?").params(midnight.minusSeconds(1), other).update();
        call(other, midnight.minusDays(6).minusSeconds(1), "draft", "A", "completed", 10, 0L);
        call(id, midnight.minusDays(6), "chat", "B", "completed", 10, 0L);
        call(id, midnight.minusSeconds(1), "chat", "A", "failed", 10, 0L);
        call(id, midnight, "chat", "A", "completed", 100, 2500L);
        call(id, midnight, "chat", "A", "timeout", 100, null);
        jdbc.sql("""
                INSERT INTO improvement_requests (request_id, content)
                SELECT gen_random_uuid(), '의견 ' || i FROM generate_series(1, 6) AS i
                """).update();
        report(DASHBOARD, id).andExpect(status().isOk())
                .andExpect(jsonPath("$.members").value(2))
                .andExpect(jsonPath("$.daily.length()").value(7))
                .andExpect(jsonPath("$.daily[0].calls").value(1))
                .andExpect(jsonPath("$.daily[1].calls").value(0))
                .andExpect(jsonPath("$.daily[5].signups").value(1))
                .andExpect(jsonPath("$.daily[5].failed").value(1))
                .andExpect(jsonPath("$.daily[6].date").value(today.toString()))
                .andExpect(jsonPath("$.daily[6].signups").value(1))
                .andExpect(jsonPath("$.daily[6].users").value(1))
                .andExpect(jsonPath("$.daily[6].calls").value(2))
                .andExpect(jsonPath("$.daily[6].timeouts").value(1))
                .andExpect(jsonPath("$.daily[6].costMicrousd").value(2500))
                .andExpect(jsonPath("$.month.costMicrousd").value(2500))
                .andExpect(jsonPath("$.month.unpriced").value(1))
                .andExpect(jsonPath("$.features.length()").value(1))
                .andExpect(jsonPath("$.features[0].calls").value(4))
                .andExpect(jsonPath("$.unread").value(6))
                .andExpect(jsonPath("$.recent.length()").value(5))
                .andExpect(jsonPath("$.recent[0].content").value("의견 6"));
        report(DASHBOARD + "?days=30", id).andExpect(jsonPath("$.daily.length()").value(30))
                .andExpect(jsonPath("$.unread").value(6));
    }

    @Test
    @DisplayName("이번 달 비용은 그래프 기간과 독립적이고 월 경계 직전은 제외한다")
    void month() throws Exception {
        long id = admin();
        var start = midnight.withDayOfMonth(1);
        call(id, start.minusSeconds(1), "chat", "A", "completed", 1, 500L);
        call(id, start, "chat", "A", "completed", 1, 300L);
        report(DASHBOARD, id).andExpect(status().isOk()).andExpect(jsonPath("$.month.costMicrousd").value(300));
    }

    @Test
    @DisplayName("미산정 호출과 탈퇴 회원의 원가도 집계하고 순위는 회원 번호만 노출한다")
    void analytics() throws Exception {
        long id = admin();
        long removed = users.create();
        call(id, midnight.minusDays(7), "draft", "X", "completed", 1000, 500L);
        call(id, midnight, "chat", "A", "completed", 100, 100L);
        call(id, midnight, "chat", "B", "timeout", 200, null);
        call(removed, midnight, "posting", "A", "incomplete", 300, 200L);
        jdbc.sql("DELETE FROM users WHERE id = ?").param(removed).update();
        report(USAGE, id).andExpect(status().isOk())
                .andExpect(jsonPath("$.total.calls").value(3))
                .andExpect(jsonPath("$.total.costMicrousd").value(300))
                .andExpect(jsonPath("$.total.unpriced").value(1))
                .andExpect(jsonPath("$.total.incomplete").value(1))
                .andExpect(jsonPath("$.total.timeouts").value(1))
                .andExpect(jsonPath("$.total.averageMs").value(200))
                .andExpect(jsonPath("$.total.p95Ms").value(290))
                .andExpect(jsonPath("$.total.inputTokens").value(300))
                .andExpect(jsonPath("$.total.outputTokens").value(150))
                .andExpect(jsonPath("$.total.cachedTokens").value(60))
                .andExpect(jsonPath("$.total.cacheWriteTokens").value(15))
                .andExpect(jsonPath("$.features[0].name").value("chat"))
                .andExpect(jsonPath("$.features[0].calls").value(2))
                .andExpect(jsonPath("$.models[0].name").value("A"))
                .andExpect(jsonPath("$.models[0].costMicrousd").value(300))
                .andExpect(jsonPath("$.ranking.length()").value(1))
                .andExpect(jsonPath("$.ranking[0].userId").value(id))
                .andExpect(jsonPath("$.ranking[0].email").doesNotExist())
                .andExpect(jsonPath("$.ranking[0].name").doesNotExist());
        report(USAGE + "?days=30", id).andExpect(jsonPath("$.total.calls").value(4));
    }

    @Test
    @DisplayName("호출 상위 10명 밖의 고비용 회원도 비용 순위에 남기고 양쪽 순위 밖은 제외한다")
    void independentRankings() throws Exception {
        long id = admin();
        for (int i = 0; i < 10; i++) {
            long member = users.create();
            call(member, midnight, "chat", "A", "completed", 10, 10L);
            call(member, midnight, "chat", "A", "completed", 10, 10L);
        }
        long costly = users.create();
        call(costly, midnight, "chat", "A", "completed", 10, 100L);
        call(users.create(), midnight, "chat", "A", "completed", 10, 1L);
        report(USAGE, id).andExpect(status().isOk())
                .andExpect(jsonPath("$.ranking.length()").value(11))
                .andExpect(jsonPath("$.ranking[10].userId").value(costly))
                .andExpect(jsonPath("$.ranking[10].callRank").value(11))
                .andExpect(jsonPath("$.ranking[10].costRank").value(1));
    }

    @Test
    @DisplayName("호출이 없을 때도 통계를 열 수 있고 미산정 비용은 0원과 구별한다")
    void empty() throws Exception {
        long id = admin();
        report(USAGE, id).andExpect(status().isOk()).andExpect(jsonPath("$.total.calls").value(0))
                .andExpect(jsonPath("$.features").isEmpty()).andExpect(jsonPath("$.ranking").isEmpty());
        call(id, midnight, "chat", "A", "failed", 100, null);
        report(USAGE, id).andExpect(jsonPath("$.total.unpriced").value(1))
                .andExpect(jsonPath("$.total.costMicrousd").doesNotExist())
                .andExpect(jsonPath("$.ranking[0].costRank").doesNotExist());
    }
}
