package com.janovel.global.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.client.ChatModel;
import com.janovel.domain.chat.client.ModelReply;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@SpringBootTest
@Import({TestcontainersConfiguration.class, TestUsers.class})
@AutoConfigureMockMvc
class AiQuotaTests {
    private static final ModelReply REPLY = new ModelReply("답변", "초안 내용", List.of());

    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired JdbcClient jdbc;
    @MockitoBean ChatModel model;
    private long owner;
    private String question;
    private final String plan = UUID.randomUUID().toString();

    @BeforeEach
    void prepare() {
        owner = users.create();
        long id = jdbc.sql("""
                WITH s AS (INSERT INTO question_sets (user_id, kind) VALUES (?, 'template') RETURNING id)
                INSERT INTO essay_questions (set_id, prompt, position) SELECT id, '문항', 1 FROM s RETURNING id
                """).param(owner).query(Long.class).single();
        question = "/api/questions/" + id + "/chat";
        jdbc.sql("INSERT INTO experiences (user_id, client_id, category, title) VALUES (?, 'e', 'skill', '경험')")
                .param(owner).update();
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenReturn(REPLY);
    }

    @AfterEach
    void cleanup() {
        jdbc.sql("DELETE FROM users WHERE id = ?").param(owner).update();
        jdbc.sql("DELETE FROM ai_events WHERE name = ?").param(plan).update();
        jdbc.sql("DELETE FROM ai_plans WHERE name = ?").param(plan).update();
    }

    @Test
    @DisplayName("미지정 계정은 무료 초안을 하루 세 번 쓰고 같은 키 재전송과 첨삭은 초안을 소진하지 않는다")
    void free() throws Exception {
        for (String key : List.of("a", "a", "b", "c")) {
            send(owner, "draft", key).andExpect(status().isOk());
        }
        send(owner, "draft", "d").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("AI_DRAFT_LIMIT_EXCEEDED"));
        send(owner, "chat", "d").andExpect(status().isOk());
        send(owner, "experience", "e").andExpect(status().isOk());
        assertThat(count()).isEqualTo(5);
    }

    @Test
    @DisplayName("다른 사람의 문항 접근은 차단하고 사용자별 월 한도는 세 기능을 합산한다")
    void monthly() throws Exception {
        assign(2, 1, 9);
        long other = users.create();
        send(other, "chat", "x").andExpect(status().isNotFound());
        send(owner, "draft", "first").andExpect(status().isOk());
        send(owner, "draft", "second").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("AI_DRAFT_LIMIT_EXCEEDED"));
        send(owner, "experience", "second").andExpect(status().isOk());
        send(owner, "chat", "third").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("AI_MONTHLY_LIMIT_EXCEEDED"));
        send(other, "experience", "second").andExpect(status().isOk());
    }

    @Test
    @DisplayName("운영자 지정이 끝나면 이미 사용한 횟수를 유지한 채 무료로 돌아간다")
    void expiredPlan() throws Exception {
        jdbc.sql("INSERT INTO user_ai_plans(user_id,plan,starts_at) VALUES (?, 'operator', now() - interval '1 day')")
                .param(owner).update();
        for (int n = 0; n < 4; n++) send(owner, "draft", "key" + n).andExpect(status().isOk());
        jdbc.sql("UPDATE user_ai_plans SET ends_at = now() WHERE user_id = ?").param(owner).update();
        send(owner, "draft", "after").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("AI_DRAFT_LIMIT_EXCEEDED"));
    }

    @Test
    @DisplayName("진행 중인 이벤트만 항목별로 더 큰 값을 적용하고 삭제하면 즉시 원래 한도로 돌아간다")
    void events() throws Exception {
        assign(1, 1, 3);
        jdbc.sql("""
                INSERT INTO ai_events(name, starts_at, ends_at, monthly_limit, monthly_draft_limit, daily_limit)
                VALUES (?, now(), now() + interval '1 hour', 2, 0, 1),
                       (?, now() - interval '1 day', now(), NULL, NULL, NULL),
                       (?, now() + interval '1 day', now() + interval '2 days', NULL, NULL, NULL)
                """).params(plan, plan, plan).update();
        send(owner, "draft", "first").andExpect(status().isOk());
        send(owner, "chat", "next").andExpect(status().isOk());
        send(owner, "experience", "last").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("AI_MONTHLY_LIMIT_EXCEEDED"));
        jdbc.sql("INSERT INTO ai_events(name, starts_at, ends_at, daily_limit) VALUES (?, now(), now()+interval '1 hour', 2)")
                .param(plan).update();
        send(owner, "draft", "last").andExpect(status().isOk());
        send(owner, "experience", "extra").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("AI_DAILY_LIMIT_EXCEEDED"));
        jdbc.sql("DELETE FROM ai_events WHERE name = ?").param(plan).update();
        send(owner, "experience", "extra").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("AI_MONTHLY_LIMIT_EXCEEDED"));
    }

    @Test
    @DisplayName("첨삭과 경험 정리의 일 한도는 독립적이고 대화를 지워도 횟수는 복구되지 않는다")
    void independentLimits() throws Exception {
        assign(10, 1, 8);
        jdbc.sql("UPDATE ai_plans SET daily_chat_limit = 1, daily_experience_limit = 0 WHERE name = ?")
                .param(plan).update();
        send(owner, "chat", "one").andExpect(status().isOk());
        mvc.perform(delete(question).header("Authorization", users.bearerFor(owner))).andExpect(status().isNoContent());
        send(owner, "chat", "two").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("AI_DAILY_LIMIT_EXCEEDED"));
        send(owner, "experience", "three").andExpect(status().isTooManyRequests());
        jdbc.sql("UPDATE ai_plans SET daily_experience_limit = 1 WHERE name = ?").param(plan).update();
        send(owner, "experience", "three").andExpect(status().isOk());
    }

    @Test
    @DisplayName("다른 요청 키가 동시에 들어와도 마지막 자리는 한 요청만 선점한다")
    void concurrent() throws Exception {
        assign(1, 1, 1);
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(model.reply(any())).thenAnswer(call -> {
            started.countDown();
            release.await(5, TimeUnit.SECONDS);
            return REPLY;
        });
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> send(owner, "chat", "one"));
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                send(owner, "experience", "two").andExpect(status().isTooManyRequests())
                        .andExpect(jsonPath("$.error").value("AI_MONTHLY_LIMIT_EXCEEDED"));
            } finally {
                release.countDown();
            }
            first.get().andExpect(status().isOk());
            assertThat(count()).isOne();
        }
    }

    @Test
    @DisplayName("시간 초과와 답변 검증 실패는 확보분을 돌려주고 같은 키로 다시 요청할 수 있다")
    void failure() throws Exception {
        assign(1, 1, 1);
        when(model.reply(any())).thenThrow(new CustomException(ChatErrorCode.WRITING_CHAT_TIMEOUT))
                .thenReturn(new ModelReply("", "", List.of())).thenReturn(REPLY);
        send(owner, "experience", "retry").andExpect(status().isGatewayTimeout());
        send(owner, "experience", "retry").andExpect(status().isBadGateway());
        send(owner, "experience", "retry").andExpect(status().isOk());
        assertThat(count()).isOne();
    }

    @Test
    @DisplayName("한국 달력 월과 날짜 이전 기록 및 만료된 선점은 새 요청을 막지 않는다")
    void calendarAndExpiry() throws Exception {
        assign(1, 1, 1);
        jdbc.sql("""
                INSERT INTO ai_quota_requests(user_id,client_id,feature,usage_day,expires_at)
                VALUES (?, 'old','chat',date_trunc('month',now() AT TIME ZONE 'Asia/Seoul')::date-1,NULL),
                       (?, 'retry','chat',(now() AT TIME ZONE 'Asia/Seoul')::date,now()-interval '1 second')
                """).params(owner, owner).update();
        send(owner, "chat", "retry").andExpect(status().isOk());
        assertThat(jdbc.sql("""
                SELECT usage_day = (now() AT TIME ZONE 'Asia/Seoul')::date
                FROM ai_quota_requests WHERE user_id = ? AND client_id = 'retry'
                """).param(owner).query(Boolean.class).single()).isTrue();
        jdbc.sql("UPDATE ai_plans SET monthly_limit = NULL WHERE name = ?").param(plan).update();
        jdbc.sql("UPDATE ai_quota_requests SET usage_day = usage_day - 1 WHERE user_id = ?").param(owner).update();
        send(owner, "chat", "today").andExpect(status().isOk());
    }

    @Test
    @DisplayName("모델 응답을 기다리는 사이 문항이 삭제되면 저장 실패 후에도 남은 한도를 쓸 수 있다")
    void lostQuestion() throws Exception {
        assign(1, 1, 1);
        when(model.reply(any())).thenAnswer(call -> {
            jdbc.sql("DELETE FROM question_sets WHERE user_id = ?").param(owner).update();
            return REPLY;
        });
        send(owner, "chat", "gone").andExpect(status().isNotFound());
        send(owner, "experience", "replacement").andExpect(status().isOk());
        assertThat(count()).isOne();
    }

    private void assign(int monthly, int drafts, int daily) {
        jdbc.sql("INSERT INTO ai_plans(name,monthly_limit,monthly_draft_limit,daily_limit) VALUES (?,?,?,?)")
                .params(plan, monthly, drafts, daily).update();
        jdbc.sql("INSERT INTO user_ai_plans(user_id,plan,starts_at) VALUES (?,?,now())").params(owner, plan).update();
    }

    private int count() {
        return jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id = ? AND expires_at IS NULL")
                .param(owner).query(Integer.class).single();
    }

    private ResultActions send(long user, String kind, String key) throws Exception {
        String endpoint = kind.equals("experience") ? "/api/experience-chat" : question;
        String ids = kind.equals("draft") ? "[\"e\"]" : "[]";
        return mvc.perform(post(endpoint).header("Authorization", users.bearerFor(user))
                .contentType("application/json").content("""
                {"clientId":"%s","kind":"%s","text":"요청","experienceIds":%s}
                """.formatted(key, kind, ids)));
    }
}
