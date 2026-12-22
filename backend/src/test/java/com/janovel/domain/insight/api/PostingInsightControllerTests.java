package com.janovel.domain.insight.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.RETRY_AFTER;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.app.ApplicationService;
import com.janovel.domain.application.app.PostingCache;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.application.app.PostingKeys;
import com.janovel.domain.application.dto.ImportedPosting;
import com.janovel.domain.insight.app.AutomaticInsights;
import com.janovel.domain.insight.app.InsightWorker;
import com.janovel.domain.insight.app.MyInsights;
import com.janovel.domain.insight.app.PostingInsights;
import com.janovel.domain.insight.client.InsightModel;
import com.janovel.domain.insight.client.InsightReply;
import com.janovel.domain.insight.dto.PostingInsight;
import com.janovel.domain.insight.app.StrategyInput;
import com.janovel.domain.insight.dto.ApplicationStrategy.Advice;
import com.janovel.domain.insight.dto.ApplicationStrategy.Evidence;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest(properties = {"spring.datasource.hikari.maximum-pool-size=12", "spring.datasource.hikari.connection-timeout=5000"})
@AutoConfigureMockMvc
class PostingInsightControllerTests {

    private final String url = "https://careers.example.com/jobs/" + UUID.randomUUID();
    private final String key = PostingKeys.key(url);
    private final List<Long> users = new ArrayList<>();

    @Autowired
    private MockMvc mvc;
    @Autowired
    private TestUsers testUsers;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private PostingCache cache;
    @Autowired
    private InsightWorker worker;
    @Autowired
    private AutomaticInsights automatic;
    @Autowired
    private PostingInsights insights;
    @Autowired
    private MyInsights mine;
    @Autowired
    private JsonMapper json;
    @MockitoBean
    private InsightModel model;

    @AfterEach
    void clean() {
        jdbc.sql("DELETE FROM posting_insights WHERE posting_key = :key").param("key", key).update();
        users.forEach(id -> jdbc.sql("DELETE FROM users WHERE id = ?").param(id).update());
        jdbc.sql("DELETE FROM postings WHERE posting_key = :key").param("key", key).update();
    }

    private long user(boolean subscriber) {
        long id = testUsers.create();
        users.add(id);
        if (subscriber) {
            jdbc.sql("""
                    INSERT INTO user_ai_plans (user_id, plan, starts_at) VALUES (:id, 'pro', now() - interval '1 day')
                    """).param("id", id).update();
        }
        return id;
    }

    private String bearer(long userId) {
        return testUsers.bearerFor(userId);
    }

    private long application(long userId, String role, String sourceUrl) {
        long status = jdbc.sql("SELECT id FROM application_statuses WHERE user_id = :userId AND position = 1")
                .param("userId", userId).query(Long.class).optional()
                .orElseGet(() -> jdbc.sql("""
                        INSERT INTO application_statuses (user_id, name, color, "group", position)
                        VALUES (:userId, '관심', 'gray', 'not_started', 1) RETURNING id
                        """).param("userId", userId).query(Long.class).single());
        return jdbc.sql("""
                INSERT INTO applications (user_id, company, role, source_url, source_text, status_id)
                VALUES (:userId, '샘플', :role, :url, '지원 건 본문', :status) RETURNING id
                """).param("userId", userId).param("role", role).param("url", sourceUrl).param("status", status)
                .query(Long.class).single();
    }

    private void savePosting(String hash) {
        savePosting(hash, "2026-12-24");
    }

    private void savePosting(String hash, String deadline) {
        var posting = new ImportedPosting("샘플", "백엔드 개발", deadline, "", "fixed", List.of(), List.of(),
                List.of(), List.of(), "본문");
        cache.save(key, url, posting, hash, "v1", Instant.now(), Instant.now().plusSeconds(3600));
    }

    private void deadline(long app, String date) {
        jdbc.sql("UPDATE applications SET deadline_kind = 'fixed', deadline_date = ?::date WHERE id = ?")
                .params(date, app).update();
    }

    private ResultActions show(long user, long application) throws Exception {
        return mvc.perform(get("/api/applications/" + application + "/insight").header(AUTHORIZATION, bearer(user)));
    }

    private ResultActions request(long user, long application) throws Exception {
        return mvc.perform(post("/api/applications/" + application + "/insight")
                .header(AUTHORIZATION, bearer(user)));
    }

    /** 대기 중인 작업이 없어질 때까지 작업기를 돌린다. 다른 테스트가 남긴 행이 자리를 차지해도 끝까지 간다. */
    private void runWorker() throws Exception {
        for (int round = 0; round < 10; round++) {
            var tasks = worker.dispatch(Instant.now());
            for (Future<?> task : tasks) {
                task.get(10, TimeUnit.SECONDS);
            }
            int waiting = jdbc.sql("SELECT count(*) FROM posting_insights WHERE job_state = 'queued'")
                    .query(Integer.class).single();
            if (tasks.isEmpty() || waiting == 0) {
                return;
            }
        }
    }

    private static PostingInsight insight(String summary) {
        return new PostingInsight(summary, new PostingInsight.Company(new PostingInsight.Point("개요", List.of()),
                List.of()), List.of(), List.of(), List.of(), List.of(), List.of(), List.of());
    }

    private void reply(String summary) {
        when(model.analyze(any(), any())).thenReturn(new InsightReply(insight(summary), "gpt-test"));
    }

    private long register(long owner) throws Exception {
        var result = mvc.perform(post("/api/applications").header(AUTHORIZATION, bearer(owner))
                .contentType("application/json").content(json.writeValueAsString(java.util.Map.of(
                        "company", "샘플", "role", "백엔드 개발", "sourceUrl", url, "sourceText", "공고 본문"))))
                .andExpect(status().isCreated()).andReturn().getResponse();
        long id = json.readTree(result.getContentAsByteArray()).path("id").asLong();
        await().until(() -> !automatic.pending(id));
        return id;
    }

    private void experience(long owner, String title) {
        jdbc.sql("INSERT INTO experiences(user_id,client_id,category,title,action) VALUES (?, 'e','project',?,?)")
                .params(owner, title, title + "에서 장애를 재현했다").update();
    }

    private ResultActions strategy(long owner, long app) throws Exception {
        return mvc.perform(post("/api/applications/" + app + "/insight").param("strategy", "true")
                .header(AUTHORIZATION, bearer(owner)));
    }

    @Test
    @DisplayName("구독자만 공고 등록 후 자동 분석하고 저장된 공유 결과는 웹 검색 없이 재사용한다")
    void startsOnRegistration() throws Exception {
        savePosting("h1");
        long owner = user(true), free = user(false);
        long locked = register(free);
        show(free, locked).andExpect(jsonPath("$.janovel.state").value("locked"));
        strategy(free, locked).andExpect(status().isForbidden());
        assertThat(jdbc.sql("SELECT count(*) FROM posting_insights WHERE posting_key=?").param(key)
                .query(Integer.class).single()).isZero();
        long app = register(owner);
        show(owner, app).andExpect(jsonPath("$.janovel.state").value("queued"));
        reply("공유 조사");
        runWorker();
        long next = user(true);
        long second = register(next);
        show(next, second).andExpect(jsonPath("$.janovel.result.summary").value("공유 조사"))
                .andExpect(jsonPath("$.janovel.strategy.state").value("empty"));
        strategy(next, second).andExpect(status().isConflict());
        strategy(next, app).andExpect(status().isNotFound());
        verify(model, times(1)).analyze(any(), any());
    }

    @Test
    @DisplayName("오늘의 분석 한도를 다 써도 공고는 저장되며 자동 분석을 시작하지 않는다")
    void quotaDoesNotRollbackRegistration() throws Exception {
        long owner = user(true);
        jdbc.sql("INSERT INTO insight_starts(user_id) SELECT ? FROM generate_series(1, 20)").param(owner).update();
        long app = register(owner);
        show(owner, app).andExpect(status().isOk()).andExpect(jsonPath("$.janovel.state").value("none"));
        request(owner, app).andExpect(status().isTooManyRequests());
    }

    @Test
    @DisplayName("등록 트랜잭션이 DB 연결을 모두 쓰더라도 커밋 후 각 계정의 분석을 예약한다")
    void concurrentRegistrations(@Autowired ApplicationService applications, @Autowired TransactionTemplate tx) throws Exception {
        var request = json.readValue("""
                {"company":"샘플","role":"백엔드","sourceText":"본문"}
                """, ApplicationRegistration.class);
        var owners = IntStream.range(0, 12).mapToObj(i -> user(true)).toList();
        var barrier = new CyclicBarrier(owners.size());
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var tasks = owners.stream().map(id -> pool.submit(() -> tx.execute(status -> {
                var app = applications.register(id, request);
                try {
                    barrier.await(10, TimeUnit.SECONDS);
                } catch (Exception error) {
                    throw new AssertionError(error);
                }
                return app.id();
            }))).toList();
            var apps = new ArrayList<Long>();
            for (var task : tasks) apps.add(task.get(20, TimeUnit.SECONDS));
            await().atMost(5, TimeUnit.SECONDS).untilAsserted(() ->
                    assertThat(jdbc.sql("SELECT count(*) FROM posting_insights WHERE application_id IN (:apps) AND job_state='queued'")
                            .param("apps", apps).query(Integer.class).single()).isEqualTo(owners.size()));
        }
    }

    @Test
    @DisplayName("다른 구독자의 재분석이 진행 중이거나 실패해도 현재 조사와 일치하는 내 전략은 유지한다")
    void preserveStrategyOnSharedFailure() throws Exception {
        savePosting("h1");
        long owner = user(true);
        experience(owner, "첫 사례");
        long app = register(owner);
        reply("첫 조사");
        advise();
        runWorker();
        jdbc.sql("UPDATE posting_insights SET generated_at=now()-interval '8 days' WHERE posting_key=?").param(key).update();
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        when(model.analyze(any(), any())).thenThrow(new IllegalStateException("재분석 실패"));
        long other = user(true);
        request(other, application(other, "백엔드 개발", url)).andExpect(status().isAccepted());
        show(owner, app).andExpect(jsonPath("$.janovel.state").value("queued"))
                .andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.state").value("failed"))
                .andExpect(jsonPath("$.janovel.result.summary").value("첫 조사"))
                .andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        request(owner, app).andExpect(status().isAccepted());
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("done"));
    }

    @Test
    @DisplayName("전용 조사에서 공유 조사로 넘어가다 실패하면 기존 전략과 자소서 자료를 유지한다")
    void preservesPrivateStrategyDuringTransition() throws Exception {
        long owner = user(true);
        experience(owner, "복구");
        long app = application(owner, "백엔드 개발", url);
        reply("전용 조사");
        advise();
        request(owner, app).andExpect(status().isAccepted());
        runWorker();
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("done"));

        savePosting("h1");
        when(model.analyze(any(), any())).thenThrow(new IllegalStateException("공유 분석 실패"));
        request(owner, app).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.state").value("failed"))
                .andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        assertThat(insights.writingMaterial(owner, app).orElseThrow()).containsKey("strategy");
        verify(model, times(1)).advise(org.mockito.ArgumentMatchers.anyLong(), any());
    }

    @Test
    @DisplayName("공유 재조사 실패 후 경험이 바뀌면 기존 조사로 전략만 다시 만들 수 있다")
    void strategyAfterFailedRefresh() throws Exception {
        savePosting("h1");
        long owner = user(true);
        experience(owner, "복구");
        long app = register(owner);
        reply("첫 조사");
        advise();
        runWorker();
        jdbc.sql("UPDATE posting_insights SET generated_at=now()-interval '8 days' WHERE posting_key=?").param(key).update();
        runWorker();
        long other = user(true);
        when(model.analyze(any(), any())).thenThrow(new IllegalStateException("재조사 실패"));
        request(other, application(other, "백엔드 개발", url)).andExpect(status().isAccepted());
        runWorker();
        jdbc.sql("UPDATE experiences SET version=version+1 WHERE user_id=?").param(owner).update();
        show(owner, app).andExpect(jsonPath("$.janovel.state").value("failed"))
                .andExpect(jsonPath("$.janovel.strategy.state").value("stale"));
        strategy(owner, app).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.janovel.strategy.state").value("queued"));
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        verify(model, times(3)).analyze(any(), any());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    @DisplayName("이전 전략이 새 웹 조사 전후 어느 때 끝나도 새 조사에 맞춘 전략을 한 번 만든다")
    void refreshWhileStrategyRuns(boolean surveyFirst) throws Exception {
        long owner = user(true);
        long app = application(owner, "백엔드 개발", null);
        reply("첫 조사");
        request(owner, app).andExpect(status().isAccepted());
        runWorker();
        jdbc.sql("UPDATE posting_insights SET generated_at=now()-interval '8 days' WHERE application_id=?")
                .param(app).update();
        experience(owner, "복구");
        var started = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        when(model.advise(org.mockito.ArgumentMatchers.anyLong(), any())).thenAnswer(call -> {
            StrategyInput input = call.getArgument(1);
            if (input.analysis().summary().equals("첫 조사")) {
                started.countDown();
                assertThat(finish.await(10, TimeUnit.SECONDS)).isTrue();
            }
            return new Advice(input.analysis().summary(), List.of("강점"), "보완", "글", "면접",
                    List.of(new Evidence("복구", "장애를 재현했다")));
        });
        strategy(owner, app).andExpect(status().isAccepted());
        var first = worker.dispatch(Instant.now());
        try {
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            reply("새 조사");
            request(owner, app).andExpect(status().isAccepted());
            if (surveyFirst) runWorker();
        } finally {
            finish.countDown();
            for (var task : first) task.get(10, TimeUnit.SECONDS);
        }
        runWorker();
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.result.direction").value("새 조사"));
        verify(model, times(2)).advise(org.mockito.ArgumentMatchers.anyLong(), any());
    }

    @Test
    @DisplayName("한 경험의 두 인용은 한 번만 세고 같은 제목의 다른 경험은 구분한다")
    void countDistinctEvidence() throws Exception {
        long owner = user(true);
        experience(owner, "복구");
        jdbc.sql("INSERT INTO experiences(user_id,client_id,category,title,action) VALUES (?, 'e2','project','복구','운영 검증')")
                .param(owner).update();
        long app = register(owner);
        reply("조사");
        when(model.advise(org.mockito.ArgumentMatchers.anyLong(), any())).thenReturn(
                new Advice("방향", List.of("강점"), "보완", "작성", "면접", List.of(
                        new Evidence("복구", "장애를 재현했다"), new Evidence("복구", "복구에서 장애를 재현했다"),
                        new Evidence("복구", "운영 검증"))));
        runWorker();
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.result.evidence.length()").value(2))
                .andExpect(jsonPath("$.janovel.strategy.result.evidence[1].quote").value("운영 검증"));
    }

    private void advise() {
        when(model.advise(org.mockito.ArgumentMatchers.anyLong(), any())).thenAnswer(call -> {
            StrategyInput input = call.getArgument(1);
            assertThat(input.experiences()).hasSize(1);
            String name = input.experiences().getFirst().title();
            return new Advice("실패를 추적하는 개발자", List.of("원인을 검증한 과정을 강조하세요"), "비교 근거",
                    "변경 전과 후", "선택한 이유", List.of(new Evidence(name, name + "에서 장애를 재현했다"),
                    new Evidence("잘못된 인용", "지어낸 근거")));
        });
    }

    @Test
    @DisplayName("같은 조사에 합류해도 전략과 원문은 본인에게만 보이고 경험 변경·삭제와 구독 종료를 반영한다")
    void privateStrategies() throws Exception {
        savePosting("h1");
        long a = user(true), b = user(true);
        experience(a, "가나다");
        experience(b, "라마바");
        long first = register(a), second = register(b);
        reply("회사 자료");
        advise();
        runWorker();
        show(a, first).andExpect(jsonPath("$.janovel.strategy.state").value("queued"));
        runWorker();
        for (var pair : new long[][] {{a, first}, {b, second}}) {
            var data = show(pair[0], pair[1]).andExpect(jsonPath("$.janovel.strategy.state").value("done"))
                    .andExpect(jsonPath("$.janovel.strategy.result.evidence.length()").value(1))
                    .andExpect(jsonPath("$.janovel.strategy.result.evidence[0].title").value(pair[0] == a ? "가나다" : "라마바"))
                    .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            assertThat(data).doesNotContain(pair[0] == a ? "라마바" : "가나다");
        }
        verify(model, times(1)).analyze(any(), any());
        assertThat(jdbc.sql("SELECT payload::text FROM posting_insights WHERE posting_key=?").param(key)
                .query(String.class).single()).doesNotContain("가나다", "라마바", "실패를 추적");
        assertThat(insights.writingMaterial(a, first).orElseThrow()).containsKey("strategy");
        strategy(a, first).andExpect(status().isConflict());
        jdbc.sql("UPDATE experiences SET version=version+1, title='수정' WHERE user_id=?").param(a).update();
        show(a, first).andExpect(jsonPath("$.janovel.strategy.state").value("stale"))
                .andExpect(jsonPath("$.janovel.strategy.result").doesNotExist());
        assertThat(insights.writingMaterial(a, first).orElseThrow()).doesNotContainKey("strategy");
        strategy(a, first).andExpect(status().isAccepted());
        jdbc.sql("DELETE FROM experiences WHERE user_id=?").param(a).update();
        runWorker();
        show(a, first).andExpect(jsonPath("$.janovel.strategy.state").value("empty"));
        show(b, second).andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        jdbc.sql("DELETE FROM user_ai_plans WHERE user_id=?").param(b).update();
        show(b, second).andExpect(jsonPath("$.janovel.strategy").doesNotExist());
        assertThat(insights.writingMaterial(b, second)).isEmpty();
    }

    @Test
    @DisplayName("제목만 있는 경험은 근거로 쓰지 않고 내용이 추가되면 웹 조사 없이 전략을 시작한다")
    void needsExperienceDetails() throws Exception {
        long owner = user(true);
        jdbc.sql("INSERT INTO experiences(user_id, client_id, category, title) VALUES (?, 'e', 'project', '복구')")
                .param(owner).update();
        long app = register(owner);
        reply("기업 조사");
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("empty"));
        jdbc.sql("UPDATE experiences SET action='복구에서 장애를 재현했다', version=version+1 WHERE user_id=?")
                .param(owner).update();
        strategy(owner, app).andExpect(status().isAccepted());
        advise();
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        verify(model, times(1)).analyze(any(), any());
    }

    @Test
    @DisplayName("전략을 만드는 사이 경험을 수정하면 이전 원문과 조언을 저장하지 않는다")
    void discardsOldEvidence() throws Exception {
        long owner = user(true);
        experience(owner, "작업");
        long app = register(owner);
        reply("기업 조사");
        when(model.advise(org.mockito.ArgumentMatchers.anyLong(), any())).thenAnswer(call -> {
            jdbc.sql("UPDATE experiences SET action='변경 후', version=version+1 WHERE user_id=?").param(owner).update();
            return new Advice("이전 제안", List.of("추적"), "비교", "설명", "대비",
                    List.of(new Evidence("작업", "장애를 재현했다")));
        });
        runWorker();
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.result").doesNotExist());
        assertThat(jdbc.sql("SELECT count(*) FROM application_strategies WHERE application_id=? AND payload IS NOT NULL")
                .param(app).query(Integer.class).single()).isZero();
    }

    @Test
    @DisplayName("기존 인사이트에서 개인 전략만 재시도하고 전략 실패 시에도 조사 결과를 볼 수 있다")
    void strategyFailureDoesNotHideInsight() throws Exception {
        long owner = user(true);
        long app = application(owner, "백엔드", null);
        reply("분석 결과");
        request(owner, app).andExpect(status().isAccepted());
        runWorker();
        experience(owner, "복구");
        strategy(owner, app).andExpect(status().isAccepted());
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("failed"))
                .andExpect(jsonPath("$.janovel.result.summary").value("분석 결과"));
        advise();
        strategy(owner, app).andExpect(status().isAccepted());
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("done"));
        verify(model, times(1)).analyze(any(), any());
    }

    @Test
    @DisplayName("같은 링크 공고·직무의 두 구독자가 요청해도 모델은 한 번만 부르고 둘 다 같은 결과를 본다")
    void twoSubscribersShareOneAnalysis() throws Exception {
        savePosting("h1");
        long a = user(true);
        long b = user(true);
        long appA = application(a, "백엔드 개발", url);
        long appB = application(b, " 백엔드  개발 ", url);
        reply("공유 결과");

        request(a, appA).andExpect(status().isAccepted()).andExpect(jsonPath("$.janovel.state").value("queued"));
        request(b, appB).andExpect(status().isAccepted()).andExpect(jsonPath("$.janovel.state").value("queued"));
        runWorker();

        verify(model, times(1)).analyze(any(), any());
        for (var pair : new long[][] {{a, appA}, {b, appB}}) {
            show(pair[0], pair[1]).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.janovel.state").value("done"))
                    .andExpect(jsonPath("$.janovel.shared").value(true))
                    .andExpect(jsonPath("$.janovel.result.summary").value("공유 결과"))
                    .andExpect(jsonPath("$.janovel.model").value("gpt-test"))
                    .andExpect(jsonPath("$.mine").value((Object) null));
        }
    }

    @Test
    @DisplayName("구독하지 않은 계정은 요청이 403이고 조회하면 결과 없이 locked만 받는다")
    void nonSubscriberIsLocked() throws Exception {
        savePosting("h1");
        long a = user(true);
        long free = user(false);
        reply("공유 결과");
        request(a, application(a, "백엔드 개발", url)).andExpect(status().isAccepted());
        runWorker();
        long freeApp = application(free, "백엔드 개발", url);

        request(free, freeApp).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("INSIGHT_SUBSCRIPTION_REQUIRED"));
        show(free, freeApp).andExpect(status().isOk())
                .andExpect(jsonPath("$.janovel.state").value("locked"))
                .andExpect(jsonPath("$.janovel.result").doesNotExist());
        verify(model, times(1)).analyze(any(), any());
    }

    @Test
    @DisplayName("완료 직후 다시 요청하면 409이고 기존 결과는 그대로다")
    void notDueReturns409() throws Exception {
        long a = user(true);
        long app = application(a, "백엔드 개발", null);
        reply("첫 결과");
        request(a, app).andExpect(status().isAccepted());
        runWorker();

        request(a, app).andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("INSIGHT_NOT_DUE"));
        show(a, app).andExpect(jsonPath("$.janovel.state").value("done"))
                .andExpect(jsonPath("$.janovel.refreshable").value(false))
                .andExpect(jsonPath("$.janovel.inputChanged").value(false));
    }

    @Test
    @DisplayName("분석 중에 공고가 다시 추출돼 입력 해시가 바뀌면 결과는 보이되 공고 변경과 다시 분석 가능으로 표시한다")
    void postingChangedWhileRunningShowsInputChanged() throws Exception {
        savePosting("h1");
        long a = user(true);
        long app = application(a, "백엔드 개발", url);
        when(model.analyze(any(), any())).thenAnswer(invocation -> {
            jdbc.sql("UPDATE postings SET input_hash = 'h2' WHERE posting_key = :key").param("key", key).update();
            return new InsightReply(insight("옛 공고 결과"), "gpt-test");
        });
        request(a, app).andExpect(status().isAccepted());

        runWorker();

        show(a, app).andExpect(jsonPath("$.janovel.state").value("done"))
                .andExpect(jsonPath("$.janovel.result.summary").value("옛 공고 결과"))
                .andExpect(jsonPath("$.janovel.inputChanged").value(true))
                .andExpect(jsonPath("$.janovel.refreshable").value(true));
    }

    @Test
    @DisplayName("대기 중 모집 회차가 바뀌면 이전 이미지 공고의 초안 자료에 다음 회차 분석을 넣지 않는다")
    void changedPostingWhileQueuedDoesNotMixRounds() throws Exception {
        savePosting("h1");
        long owner = user(true);
        long link = application(owner, "백엔드 개발", url);
        long reader = user(true);
        long image = application(reader, "백엔드 개발", null);
        deadline(image, "2026-12-24");
        request(owner, link).andExpect(status().isAccepted());
        savePosting("h2", "2027-01-24");
        reply("1월 분석");
        runWorker();

        assertThat(insights.writingMaterial(reader, image)).isEmpty();
        show(owner, link).andExpect(jsonPath("$.janovel.state").value("failed"));
        request(owner, link).andExpect(status().isAccepted());
        runWorker();
        assertThat(insights.writingMaterial(reader, image)).isEmpty();
        deadline(image, "2027-01-24");
        show(reader, image).andExpect(jsonPath("$.janovel.result.summary").value("1월 분석"));
    }

    @Test
    @DisplayName("공유 재분석이 실패하면 과거 결과를 새 마감일의 이미지 공고에 연결하지 않는다")
    void failedRefreshKeepsPreviousMatch() throws Exception {
        savePosting("h1");
        long owner = user(true);
        long link = application(owner, "백엔드 개발", url);
        reply("12월 분석");
        request(owner, link).andExpect(status().isAccepted());
        runWorker();

        long reader = user(true);
        long image = application(reader, "백엔드 개발", null);
        deadline(image, "2027-01-24");
        savePosting("h2", "2027-01-24");
        when(model.analyze(any(), any())).thenThrow(new IllegalStateException("재분석 실패"));
        request(owner, link).andExpect(status().isAccepted());
        show(reader, image).andExpect(jsonPath("$.janovel.state").value("none"));
        runWorker();

        show(reader, image).andExpect(jsonPath("$.janovel.state").value("none"));
        deadline(image, "2026-12-24");
        show(reader, image).andExpect(jsonPath("$.janovel.result.summary").value("12월 분석"))
                .andExpect(jsonPath("$.janovel.inputChanged").value(true));
        assertThat(insights.writingMaterial(reader, image)).isEmpty();
    }

    @Test
    @DisplayName("전용 공고 마감일과 전형이 각각 바뀌면 이전 결과를 초안에서 빼고 즉시 재분석할 수 있다")
    void privateDeadlineAndStagesInvalidateAnalysis() throws Exception {
        long owner = user(true);
        long app = application(owner, "백엔드 개발", null);
        deadline(app, "2026-12-24");
        reply("첫 결과");
        request(owner, app).andExpect(status().isAccepted());
        runWorker();
        deadline(app, "2027-01-24");
        show(owner, app).andExpect(jsonPath("$.janovel.inputChanged").value(true))
                .andExpect(jsonPath("$.janovel.refreshable").value(true));
        assertThat(insights.writingMaterial(owner, app)).isEmpty();
        request(owner, app).andExpect(status().isAccepted());
        runWorker();
        assertThat(insights.writingMaterial(owner, app)).isPresent();

        jdbc.sql("INSERT INTO application_stages (application_id, name, position) VALUES (?, '실기', 1)")
                .param(app).update();
        show(owner, app).andExpect(jsonPath("$.janovel.inputChanged").value(true))
                .andExpect(jsonPath("$.janovel.refreshable").value(true));
        assertThat(insights.writingMaterial(owner, app)).isEmpty();
        request(owner, app).andExpect(status().isAccepted());
    }

    @Test
    @DisplayName("전용 결과를 보는 동안에도 공유 분석의 진행·실패와 재시도 가능 여부가 보인다")
    void failedSharedAnalysisAllowsRetryWithPrivateResult() throws Exception {
        long owner = user(true);
        long app = application(owner, "백엔드 개발", url);
        reply("전용 결과");
        request(owner, app).andExpect(status().isAccepted());
        runWorker();
        savePosting("h1");
        when(model.analyze(any(), any())).thenThrow(new IllegalStateException("공유 분석 실패"));
        request(owner, app).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.janovel.state").value("queued"))
                .andExpect(jsonPath("$.janovel.refreshable").value(false));
        runWorker();

        show(owner, app).andExpect(jsonPath("$.janovel.state").value("failed"))
                .andExpect(jsonPath("$.janovel.result.summary").value("전용 결과"))
                .andExpect(jsonPath("$.janovel.shared").value(false))
                .andExpect(jsonPath("$.janovel.refreshable").value(true));
        request(owner, app).andExpect(status().isAccepted());
    }

    @Test
    @DisplayName("공개 원문이 나중에 추가돼도 화면에 보이는 지원 건 전용 조사로 전략만 만들 수 있다")
    void usesVisiblePrivateAnalysisUntilSharedResultExists() throws Exception {
        long owner = user(true);
        long app = application(owner, "백엔드 개발", url);
        reply("전용 분석");
        request(owner, app).andExpect(status().isAccepted());
        runWorker();
        savePosting("새 원문");
        experience(owner, "복구");
        advise();
        strategy(owner, app).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.janovel.strategy.state").value("queued"));
        runWorker();
        show(owner, app).andExpect(jsonPath("$.janovel.strategy.state").value("done"))
                .andExpect(jsonPath("$.janovel.result.summary").value("전용 분석"));
        verify(model, times(1)).analyze(any(), any());
    }

    @Test
    @DisplayName("전용 결과가 있는 지원 건에 같은 공고의 공유 결과가 생기면 공유가 보이고 직무명을 고치면 전용이 다시 보인다")
    void privateFallsBackWhenSharedMissing() throws Exception {
        long a = user(true);
        long b = user(true);
        long appA = application(a, "백엔드 개발", url);
        reply("전용 결과");
        request(a, appA).andExpect(status().isAccepted());
        runWorker();
        show(a, appA).andExpect(jsonPath("$.janovel.shared").value(false))
                .andExpect(jsonPath("$.janovel.result.summary").value("전용 결과"));

        savePosting("h1");
        reply("공유 결과");
        request(b, application(b, "백엔드 개발", url)).andExpect(status().isAccepted());
        runWorker();
        show(a, appA).andExpect(jsonPath("$.janovel.shared").value(true))
                .andExpect(jsonPath("$.janovel.result.summary").value("공유 결과"));

        jdbc.sql("UPDATE applications SET role = '데이터 엔지니어' WHERE id = :id").param("id", appA).update();
        show(a, appA).andExpect(jsonPath("$.janovel.shared").value(false))
                .andExpect(jsonPath("$.janovel.result.summary").value("전용 결과"));
    }

    @Test
    @DisplayName("다른 사용자의 지원 건은 조회, 요청, 삭제 모두 404다")
    void otherUsersApplicationIs404() throws Exception {
        long owner = user(true);
        long other = user(true);
        long app = application(owner, "백엔드 개발", null);

        show(other, app).andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        request(other, app).andExpect(status().isNotFound());
        mvc.perform(delete("/api/applications/" + app + "/insight/mine").header(AUTHORIZATION, bearer(other))
                .header("If-Match", "1"))
                .andExpect(status().isNotFound());
        assertThat(jdbc.sql("SELECT count(*) FROM posting_insights WHERE application_id = :id").param("id", app)
                .query(Integer.class).single()).isZero();
    }

    @Test
    @DisplayName("분석 요청은 사용자별 1분에 5회까지이고 6번째는 429와 Retry-After를 준다")
    void rateLimitFivePerMinute() throws Exception {
        long a = user(true);
        long app = application(a, "백엔드 개발", null);
        for (int i = 0; i < 5; i++) {
            request(a, app).andExpect(status().isAccepted());
        }

        request(a, app).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("TOO_MANY_REQUESTS"))
                .andExpect(header().exists(RETRY_AFTER));
    }

    @Test
    @DisplayName("오늘 새 분석을 20건 시작했으면 새 분석 요청은 429이고 진행 중인 작업에 합류하는 요청은 202다")
    void dailyStartLimit() throws Exception {
        long a = user(true);
        long running = application(a, "백엔드 개발", null);
        long fresh = application(a, "프론트엔드 개발", null);
        request(a, running).andExpect(status().isAccepted());
        for (int i = 0; i < 19; i++) {
            jdbc.sql("INSERT INTO insight_starts (user_id) VALUES (:id)").param("id", a).update();
        }

        request(a, running).andExpect(status().isAccepted());
        request(a, fresh).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("INSIGHT_DAILY_LIMIT"))
                .andExpect(jsonPath("$.message").value("오늘 분석할 수 있는 횟수를 다 썼어요."));
        assertThat(jdbc.sql("SELECT count(*) FROM posting_insights WHERE application_id = :id").param("id", fresh)
                .query(Integer.class).single()).as("거절한 요청은 행을 남기지 않는다").isZero();
    }

    @Test
    @DisplayName("내 AI 인사이트를 삭제하면 204이고 이후 조회의 mine은 null이다")
    void deleteMine() throws Exception {
        long a = user(false);
        long app = application(a, "백엔드 개발", null);
        jdbc.sql("""
                INSERT INTO user_posting_insights (application_id, user_id, markdown) VALUES (:app, :user, '# 내 분석')
                """).param("app", app).param("user", a).update();
        show(a, app).andExpect(jsonPath("$.mine.markdown").value("# 내 분석"))
                .andExpect(jsonPath("$.mine.updatedAt").exists());

        long version = mineVersion(a, app);
        for (int i = 0; i < 2; i++) {
            mvc.perform(delete("/api/applications/" + app + "/insight/mine").header(AUTHORIZATION, bearer(a))
                            .header("If-Match", version))
                    .andExpect(status().isNoContent());
        }

        show(a, app).andExpect(status().isOk()).andExpect(jsonPath("$.mine").value((Object) null));
    }

    @Test
    @DisplayName("OpenAPI에 인사이트 세 동작과 403·409·429 응답이 표시된다")
    void swaggerDocumentsInsightApi() throws Exception {
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/applications/{id}/insight'].get").exists())
                .andExpect(jsonPath("$.paths['/api/applications/{id}/insight'].post.responses['202']").exists())
                .andExpect(jsonPath("$.paths['/api/applications/{id}/insight'].post.responses['403']").exists())
                .andExpect(jsonPath("$.paths['/api/applications/{id}/insight'].post.responses['409']").exists())
                .andExpect(jsonPath("$.paths['/api/applications/{id}/insight'].post.responses['429'].headers['Retry-After']")
                        .exists())
                .andExpect(jsonPath("$.paths['/api/applications/{id}/insight/mine'].delete.responses['204']").exists());
    }

    @Test
    @DisplayName("초안 자료는 구독자의 완료 결과만 문장과 출처 이름으로 주고 URL은 넣지 않는다")
    void writingMaterialHasNoUrlAndNeedsSubscription() throws Exception {
        long a = user(true);
        long app = application(a, "백엔드 개발", null);
        assertThat(insights.writingMaterial(a, app)).isEmpty();
        var withSource = new PostingInsight("요약", new PostingInsight.Company(
                new PostingInsight.Point("개요", List.of("S1")), List.of()),
                List.of(new PostingInsight.Point("하는 일", List.of("S1", "S9"))), List.of(), List.of(), List.of(),
                List.of(), List.of(new PostingInsight.Source("S1", "official", "회사 소개", "샘플", "", "https://a.example/x")));
        when(model.analyze(any(), any())).thenReturn(new InsightReply(withSource, "gpt-test"));
        request(a, app).andExpect(status().isAccepted());
        runWorker();

        var material = insights.writingMaterial(a, app).orElseThrow();

        assertThat(material.get("summary")).isEqualTo("요약");
        assertThat(material.toString()).contains("회사 소개 (샘플)").doesNotContain("https://");
        jdbc.sql("DELETE FROM user_ai_plans WHERE user_id = :id").param("id", a).update();
        assertThat(insights.writingMaterial(a, app)).as("구독이 끝나면 자료에서 빠진다").isEmpty();
    }

    @Test
    @DisplayName("직무를 바꾸면 예전 분석을 화면에는 남겨 두고 초안 작성 자료에서는 제외한다")
    void changedRoleExcludesOldAnalysis() throws Exception {
        long user = user(true);
        long app = application(user, "백엔드 개발", url);
        reply("백엔드 직무 분석");
        request(user, app).andExpect(status().isAccepted());
        runWorker();
        jdbc.sql("UPDATE applications SET role = '데이터 엔지니어' WHERE id = :id").param("id", app).update();

        show(user, app).andExpect(jsonPath("$.janovel.inputChanged").value(true))
                .andExpect(jsonPath("$.janovel.result.summary").value("백엔드 직무 분석"));
        assertThat(insights.writingMaterial(user, app)).isEmpty();
    }

    @Test
    @DisplayName("화면에서 조회한 뒤 MCP가 새로 저장한 내 분석은 이전 버전으로 지울 수 없다")
    void staleDeleteKeepsNewAnalysis() throws Exception {
        long user = user(false);
        long app = application(user, "백엔드 개발", null);
        mine.save(user, app, "이전 분석");
        String path = "/api/applications/" + app + "/insight/mine";
        long version = mineVersion(user, app);
        mine.save(user, app, "새 분석");

        mvc.perform(delete(path).header(AUTHORIZATION, bearer(user)).header("If-Match", "\"" + version + "\""))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("INSIGHT_CONFLICT"));
        show(user, app).andExpect(jsonPath("$.mine.markdown").value("새 분석"));
    }

    @Test
    @DisplayName("삭제할 내 분석의 버전이 없거나 잘못되면 400이고 원문이 유지된다")
    void deleteNeedsVersion() throws Exception {
        long user = user(false);
        long app = application(user, "백엔드 개발", null);
        mine.save(user, app, "기존 분석");
        String path = "/api/applications/" + app + "/insight/mine";
        mvc.perform(delete(path).header(AUTHORIZATION, bearer(user)))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        mvc.perform(delete(path).header(AUTHORIZATION, bearer(user)).header("If-Match", "*"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        show(user, app).andExpect(jsonPath("$.mine.markdown").value("기존 분석"));
    }

    private long mineVersion(long user, long app) throws Exception {
        String body = show(user, app).andExpect(jsonPath("$.mine.version").isNumber())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body).path("mine").path("version").asLong();
    }
}
