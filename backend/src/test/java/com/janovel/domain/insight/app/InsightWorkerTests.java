package com.janovel.domain.insight.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.insight.client.InsightModel;
import com.janovel.domain.insight.client.InsightModelException;
import com.janovel.domain.insight.client.InsightReply;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
class InsightWorkerTests {

    private static final Instant T0 = Instant.parse("2020-01-01T00:00:00Z");

    @Autowired
    private InsightWorker worker;
    @Autowired
    private InsightJobs jobs;
    @Autowired
    private InsightTargets targets;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private TestUsers users;
    @MockitoBean
    private InsightModel model;

    private final List<Long> committedUsers = new ArrayList<>();

    @AfterEach
    void removeCommitted() {
        committedUsers.forEach(id -> jdbc.sql("DELETE FROM users WHERE id = ?").param(id).update());
    }

    /** 링크 없는 지원 건을 만든다. 인사이트는 전용 행이 된다. */
    static long application(JdbcClient jdbc, long userId) {
        long status = jdbc.sql("""
                INSERT INTO application_statuses (user_id, name, color, "group", position)
                VALUES (:userId, '관심', 'gray', 'not_started', 1) RETURNING id
                """).param("userId", userId).query(Long.class).single();
        return jdbc.sql("""
                INSERT INTO applications (user_id, company, role, source_text, status_id)
                VALUES (:userId, '샘플', '백엔드 개발', '지원 건 본문', :status) RETURNING id
                """).param("userId", userId).param("status", status).query(Long.class).single();
    }

    private long queued(long user, long application) {
        var target = targets.resolve(user, application);
        assertThat(jobs.request(user, target, T0)).isEqualTo(InsightJobs.Requested.STARTED);
        return jdbc.sql("SELECT id FROM posting_insights WHERE application_id = :id").param("id", application)
                .query(Long.class).single();
    }

    private void runOnce(Instant now) throws Exception {
        for (Future<?> task : worker.dispatch(now)) {
            task.get(10, TimeUnit.SECONDS);
        }
    }

    private String column(long id, String column) {
        return jdbc.sql("SELECT " + column + " FROM posting_insights WHERE id = :id").param("id", id)
                .query((rs, index) -> rs.getString(1)).list().getFirst();
    }

    @Test
    @DisplayName("작업기를 한 번 돌리면 모델 결과와 분석한 입력의 해시를 저장하고 작업을 끝낸다")
    void workerRunsModelAndStoresResult() throws Exception {
        long user = users.create();
        committedUsers.add(user);
        long application = application(jdbc, user);
        long id = queued(user, application);
        String inputHash = targets.resolve(user, application).inputHash();
        when(model.analyze(any(), any()))
                .thenReturn(new InsightReply(InsightJobsTests.insight("작업기 결과"), "gpt-6.2-sol"));

        runOnce(T0);

        verify(model).analyze(eq(user), any());
        assertThat(column(id, "job_state")).isEqualTo("idle");
        assertThat(column(id, "payload ->> 'summary'")).isEqualTo("작업기 결과");
        assertThat(column(id, "input_hash")).isEqualTo(inputHash);
        assertThat(column(id, "model")).isEqualTo("gpt-6.2-sol");
    }

    @Test
    @DisplayName("분석 대기 중 공고 본문을 고치면 새 본문은 모델에 보내지 않고 재요청을 기다린다")
    void changedInputStopsBeforeSending() throws Exception {
        long user = users.create();
        committedUsers.add(user);
        long app = application(jdbc, user);
        long id = queued(user, app);
        jdbc.sql("INSERT INTO application_sections (application_id, title, body, position) VALUES (?, '업무', '변경 내용', 1)")
                .param(app).update();

        runOnce(T0);

        verify(model, never()).analyze(eq(user), any());
        assertThat(column(id, "job_state")).isEqualTo("failed");
        assertThat(jobs.request(user, targets.resolve(user, app), T0.plusSeconds(1)))
                .isEqualTo(InsightJobs.Requested.STARTED);
    }

    @Test
    @DisplayName("첫 분석 실패 뒤 자동 재시도 전 전형을 수정하면 변경된 자료는 전송하지 않는다")
    void changedInputStopsRetry() throws Exception {
        long user = users.create();
        committedUsers.add(user);
        long app = application(jdbc, user);
        long id = queued(user, app);
        when(model.analyze(any(), any())).thenThrow(new IllegalStateException("첫 분석 실패"));
        runOnce(T0);
        assertThat(column(id, "job_state")).isEqualTo("queued");
        jdbc.sql("INSERT INTO application_stages (application_id, name, position) VALUES (?, '실기', 1)")
                .param(app).update();

        runOnce(T0.plusSeconds(1));

        verify(model).analyze(eq(user), any());
        assertThat(column(id, "job_state")).isEqualTo("failed");
    }

    @Test
    @DisplayName("모델이 실패하면 첫 시도 뒤에는 다시 대기하고 두 번째 실패 뒤에는 실패로 남는다")
    void workerRecordsModelFailure() throws Exception {
        long user = users.create();
        committedUsers.add(user);
        long id = queued(user, application(jdbc, user));
        when(model.analyze(any(), any())).thenThrow(new InsightModelException("응답 시간 초과"));

        runOnce(T0);
        assertThat(column(id, "job_state")).isEqualTo("queued");

        runOnce(T0.plusSeconds(2));
        assertThat(column(id, "job_state")).isEqualTo("failed");
        assertThat(column(id, "job_error")).contains("응답 시간 초과");
        assertThat(column(id, "payload")).isNull();
    }

    @Test
    @DisplayName("분석할 원본이 사라졌으면 모델을 부르지 않고 실패로 기록한다")
    void workerFailsWhenSourceIsGone() throws Exception {
        long user = users.create();
        committedUsers.add(user);
        String postingKey = "f".repeat(64);
        var target = new InsightTarget(true, postingKey, "없는직무", null, "샘플", null, "0".repeat(64), null);
        jobs.request(user, target, T0);
        long id = jdbc.sql("SELECT id FROM posting_insights WHERE posting_key = :key AND role_key = '없는직무'")
                .param("key", postingKey).query(Long.class).single();
        try {
            runOnce(T0);
            assertThat(column(id, "job_state")).isEqualTo("queued");
            assertThat(column(id, "job_error")).isNotBlank();
            verify(model, never()).analyze(any(), any());
        } finally {
            jdbc.sql("DELETE FROM posting_insights WHERE id = :id").param("id", id).update();
        }
    }

    @Test
    @DisplayName("한 번 도는 중에 작업 잡기가 실패해도 먼저 잡은 작업은 실행하고 모든 자리를 돌려받는다")
    void claimFailureStillRunsClaimedJobsAndReturnsSlots() throws Exception {
        InsightJobs failingJobs = mock(InsightJobs.class);
        InsightTargets noTargets = mock(InsightTargets.class);
        var claim = new InsightJobs.Claim(1L, null, 1, T0.plus(InsightJobs.LEASE), "h1");
        when(failingJobs.claim(any())).thenReturn(Optional.of(claim))
                .thenThrow(new IllegalStateException("DB 연결 끊김"));
        when(noTargets.forRow(1L)).thenReturn(Optional.empty());
        var isolated = new InsightWorker(failingJobs, noTargets, model, mock(StrategyJobs.class), true, 4);
        try {
            List<Future<?>> tasks = isolated.dispatch(T0);
            assertThat(tasks).hasSize(1);
            for (Future<?> task : tasks) {
                task.get(10, TimeUnit.SECONDS);
            }
            verify(failingJobs).fail(eq(claim), any(), any());
            assertThat(isolated.availableSlots()).isEqualTo(4);
        } finally {
            isolated.close();
        }
    }
}
