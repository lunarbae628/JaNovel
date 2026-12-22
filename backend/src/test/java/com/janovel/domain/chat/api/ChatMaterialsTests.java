package com.janovel.domain.chat.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.app.ChatMaterials;
import com.janovel.domain.chat.app.InsightChoice;
import com.janovel.domain.chat.client.ChatModel;
import com.janovel.domain.chat.dto.ChatSend;
import com.janovel.domain.chat.client.ChatPrompt;
import com.janovel.domain.chat.client.ModelReply;
import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.dto.WritingFeedback;
import com.janovel.domain.insight.app.InsightTargets;
import com.janovel.domain.insight.app.MyInsights;
import com.janovel.domain.settings.app.UserSettings;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestUsers.class})
class ChatMaterialsTests {

    @Autowired MockMvc mvc;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @Autowired TestUsers users;
    @Autowired ChatMaterials chatMaterials;
    @Autowired InsightTargets insightTargets;
    @Autowired MyInsights myInsights;
    @MockitoSpyBean UserSettings settings;
    @MockitoBean ChatModel model;

    private final List<ChatPrompt> prompts = new ArrayList<>();
    private long user;
    private long question;
    private String token;

    @BeforeEach
    void createQuestion() throws Exception {
        user = users.create();
        token = users.bearerFor(user);
        var response = mvc.perform(post("/api/applications").header(AUTHORIZATION, token)
                        .contentType(MediaType.APPLICATION_JSON).content("""
                        {"company":"샘플 기업","role":"백엔드","questions":[{"prompt":"지원 동기","limit":700}]}
                        """)).andExpect(status().isCreated()).andReturn();
        question = json.readTree(response.getResponse().getContentAsString()).at("/questions/0/id").asLong();
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(call -> {
            prompts.add(call.getArgument(0));
            return new ModelReply("답변", "수정안", List.of());
        });
    }

    private ResultActions send(long questionId, String id, String kind, List<String> ids) throws Exception {
        return mvc.perform(post("/api/questions/{id}/chat", questionId).header(AUTHORIZATION, token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                        "clientId", id, "kind", kind, "text", "도와줘", "experienceIds", ids, "baseText", "현재 본문"))));
    }

    private String version(int position) {
        return "draft:server-version-" + jdbc.sql("""
                INSERT INTO writing_versions(question_id, name, position) VALUES (?, ?, ?) RETURNING id
                """).params(question, "버전" + position, position).query(Long.class).single();
    }

    private ResultActions action(String client, String source, String body, String action) throws Exception {
        return action(client, source, body, action, "검토해 줘");
    }

    private ResultActions action(String client, String source, String body, String action, String text) throws Exception {
        return mvc.perform(post("/api/questions/{id}/chat", question).header(AUTHORIZATION, token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                        "clientId", client, "kind", "chat", "action", action, "text", text,
                        "source", source, "baseText", body))));
    }

    @Test
    @DisplayName("같은 문항의 다른 버전에서 쓴 경험과 대화를 제외하고 이전 피드백을 저장·조회·재검토한다")
    void feedbackBelongsToVersion() throws Exception {
        var first = version(14);
        var second = version(15);
        for (var source : List.of(first, second)) {
            String title = source.equals(first) ? "복구 경험" : "다른 소재";
            jdbc.sql("INSERT INTO experiences(user_id,client_id,category,title) VALUES(?,?,'project',?)")
                    .params(user, source, title).update();
            mvc.perform(post("/api/questions/{id}/chat", question).header(AUTHORIZATION, token)
                    .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                            "clientId", "draft" + source.substring(source.lastIndexOf('-') + 1), "kind", "draft",
                            "source", source, "text", title, "experienceIds", List.of(source)))))
                    .andExpect(status().isOk());
        }
        var point = new WritingFeedback.Point("ask", "기여도", "팀에서", "역할이 모호해요", "무엇을 맡았나요?", "");
        doAnswer(call -> {
            prompts.add(call.getArgument(0));
            var checks = prompts.size() == 3 ? List.<WritingFeedback.Check>of()
                    : List.of(new WritingFeedback.Check("기여도", true));
            return new ModelReply("검토 결과", "", List.of(), "gpt-6.3-astra", new WritingFeedback(List.of(point), checks));
        }).when(model).reply(any());
        jdbc.sql("""
                INSERT INTO chat_messages(user_id,question_id,client_id,source,role,kind,text)
                SELECT ?, ?, 'detail-' || n, ?, 'user', 'chat', '설명' || n FROM generate_series(1,8) n
                """).params(user, question, first).update();
        action("check", first, "팀에서 해결", "feedback").andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.feedback.points[0].question").value("무엇을 맡았나요?"));
        assertThat(prompts.getLast().materials()).contains("복구 경험", "팀에서 해결", "draftReference", "수정안").doesNotContain("다른 소재");
        assertThat(prompts.getLast().history()).noneMatch(turn -> turn.text().contains("다른 소재"));
        action("again", first, "팀에서 복구 담당", "feedback").andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.feedback.checks[0].resolved").value(true));
        assertThat(prompts.getLast().materials()).contains("previousFeedback", "기여도", "팀에서 해결");
        mvc.perform(get("/api/questions/{id}/chat", question).header(AUTHORIZATION, token))
                .andExpect(status().isOk()).andExpect(jsonPath("$[15].feedback.checks[0].title").value("기여도"));
        action("check", first, "팀에서 해결", "feedback").andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.feedback.points[0].type").value("ask"));
        assertThat(prompts).hasSize(4);
    }

    @Test
    @DisplayName("일치하지 않거나 위치가 모호한 구절과 존재하지 않는 이전 피드백의 개선 판정을 거절한다")
    void guardsFeedbackAnchors() {
        var point = new WritingFeedback.Point("improve", "성과", "증가", "수치 근거 필요", "", "늘어남");
        var feedback = new WritingFeedback(List.of(point), List.of());
        assertThat(feedback.hasValidContent(List.of())).isTrue();
        assertThat(feedback.quotesMatch("감소")).isFalse();
        assertThat(feedback.quotesMatch("증가 후 증가")).isFalse();
        assertThat(feedback.quotesMatch("증가")).isTrue();
        var checks = List.of(new WritingFeedback.Check("성과", true));
        assertThat(new WritingFeedback(List.of(point), checks).hasValidContent(List.of())).isFalse();
    }

    @ParameterizedTest
    @MethodSource("malformedFeedback")
    @DisplayName("필수 내용·항목 수·이전 제목이 잘못된 피드백은 인용 위치와 무관하게 502로 거절하고 저장·차감하지 않는다")
    void rejectsMalformedFeedback(WritingFeedback feedback) throws Exception {
        when(model.reply(any())).thenReturn(new ModelReply("검토 결과", "", List.of(), "gpt-6.3-astra", feedback));
        action("invalid", version(16), "현재 본문", "feedback").andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.error").value("WRITING_CHAT_FAILED"));
        assertNothingSavedOrCharged();
    }

    private static Stream<WritingFeedback> malformedFeedback() {
        var point = new WritingFeedback.Point("keep", "장점", "현재", "구체적이에요.", "", "");
        var missingQuestion = new WritingFeedback.Point("ask", "역할", "없는 말", "더 설명해 주세요.", "", "");
        return Stream.of(
                new WritingFeedback(List.of(), List.of()),
                new WritingFeedback(List.of(point, point, point, point, point), List.of()),
                new WritingFeedback(List.of(missingQuestion), List.of()),
                new WritingFeedback(List.of(point), List.of(new WritingFeedback.Check("다른 제목", true))));
    }

    @Test
    @DisplayName("버린 수정안의 설명에서 NUL을 빼면 공백뿐인 경우 안내문만 저장하거나 횟수를 차감하지 않는다")
    void rejectsNulOnlyPartialReply() throws Exception {
        when(model.reply(any())).thenReturn(new ModelReply("\0 \0", "", List.of(), "gpt-6.2-sol", null, true));
        action("nul", version(16), "현재 본문", "answer").andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.error").value("WRITING_CHAT_FAILED"));
        assertNothingSavedOrCharged();
    }

    private void assertNothingSavedOrCharged() {
        assertThat(jdbc.sql("SELECT count(*) FROM chat_messages WHERE user_id=?").param(user)
                .query(Long.class).single()).isZero();
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=?").param(user)
                .query(Long.class).single()).isZero();
    }

    @Test
    @DisplayName("본문과 맞지 않는 구절을 인용한 피드백은 설명 글만 저장하고 사용자 횟수를 차감하지 않는다")
    void keepsExplanationOfAmbiguousFeedback() throws Exception {
        var point = new WritingFeedback.Point("ask", "기여도", "검증", "담당 범위가 모호해요.", "무엇을 맡았나요?", "");
        when(model.reply(any())).thenReturn(new ModelReply("검토 결과", "", List.of(), "gpt-6.3-astra",
                new WritingFeedback(List.of(point), List.of())));

        action("ambiguous", version(16), "검증 절차를 만들고 검증 결과를 기록했습니다.", "feedback")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.text").value("검토 결과\n\n본문에 표시할 수 없는 제안은 뺐어요."))
                .andExpect(jsonPath("$.assistant.feedback").doesNotExist());
        mvc.perform(get("/api/questions/{id}/chat", question).header(AUTHORIZATION, token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=?").param(user)
                .query(Long.class).single()).isZero();
    }

    @Test
    @DisplayName("맞지 않는 피드백에 설명 글도 없으면 저장하지 않고 사용자 횟수를 돌려준다")
    void rejectsAmbiguousFeedbackWithoutExplanation() throws Exception {
        var point = new WritingFeedback.Point("ask", "기여도", "검증", "담당 범위가 모호해요.", "무엇을 맡았나요?", "");
        when(model.reply(any())).thenReturn(new ModelReply(" ", "", List.of(), "gpt-6.3-astra",
                new WritingFeedback(List.of(point), List.of())));

        action("ambiguous", version(16), "검증 절차를 만들고 검증 결과를 기록했습니다.", "feedback")
                .andExpect(status().isBadGateway());
        mvc.perform(get("/api/questions/{id}/chat", question).header(AUTHORIZATION, token))
                .andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=?").param(user)
                .query(Long.class).single()).isZero();
    }

    @Test
    @DisplayName("본문에 적용할 수 없는 수정안을 버린 답은 설명 글과 안내를 저장하고 사용자 횟수를 차감하지 않는다")
    void keepsExplanationOfDroppedRevision() throws Exception {
        when(model.reply(any())).thenReturn(new ModelReply("수정 방향을 설명했어요.", "", List.of(), "gpt-6.2-sol", null, true));

        action("revision", version(17), "현재 본문", "answer").andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.text").value("수정 방향을 설명했어요.\n\n본문에 표시할 수 없는 제안은 뺐어요."))
;
        assertThat(jdbc.sql("SELECT coalesce(candidate, '') FROM chat_messages WHERE user_id=? AND role='assistant'")
                .param(user).query(String.class).single()).isEmpty();
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=?").param(user)
                .query(Long.class).single()).isZero();
    }

    @Test
    @DisplayName("피드백 결과가 없으면 저장과 사용자 횟수 차감을 모두 취소한다")
    void invalidFeedbackReleasesQuota() throws Exception {
        action("no_points", version(16), "현재 본문", "feedback").andExpect(status().isBadGateway());
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=?").param(user)
                .query(Long.class).single()).isZero();
    }

    @Test
    @DisplayName("피드백에는 본문이 필요하며 다른 사용자의 버전은 검토하지 않는다")
    void checksFeedbackSource() throws Exception {
        var source = version(11);
        action("empty", source, "  ", "feedback").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        action("missing", "draft:server-version-99999999", "본문", "feedback").andExpect(status().isNotFound());
        action("unknown", source, "본문", "other").andExpect(status().isBadRequest());
        token = users.bearerFor(users.create());
        action("foreign", source, "본문", "feedback").andExpect(status().isNotFound());
        verifyNoInteractions(model);
    }

    @Test
    @DisplayName("경험 추출은 같은 버전의 사용자 말과 본문으로만 후보를 만들고 선택한 뒤에만 저장한다")
    void extractsWritingExperiences() throws Exception {
        var source = version(17);
        for (var from : List.of(source, version(18))) {
            mvc.perform(post("/api/questions/{id}/chat", question).header(AUTHORIZATION, token)
                    .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                            "clientId", from.equals(source) ? "same" : "other", "kind", "chat", "source", from,
                            "text", from.equals(source) ? "참가자를 모집했어요" : "다른 버전의 이야기"))))
                    .andExpect(status().isOk());
        }
        var item = new ExperienceCandidate("", "experience", "행사 준비", "", "", "", "", "모집", "", "");
        doAnswer(call -> {
            prompts.add(call.getArgument(0));
            return new ModelReply("", "본문은 고치면 안 됨", List.of(item));
        }).when(model).reply(any());
        var response = action("extract", source, "축제를 준비했습니다.", "extract").andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.action").value("extract"))
                .andExpect(jsonPath("$.assistant.candidate").value(""))
                .andExpect(jsonPath("$.assistant.candidatesStatus").value("pending"))
                .andExpect(jsonPath("$.assistant.experienceCandidates[0].key").value("1")).andReturn();
        var prompt = prompts.getLast();
        assertThat(prompt.materials()).contains("축제를 준비했습니다.").doesNotContain("posting", "샘플 기업", "draftReference");
        assertThat(prompt.history()).singleElement().satisfies(turn -> {
            assertThat(turn.role()).isEqualTo("user");
            assertThat(turn.text()).isEqualTo("참가자를 모집했어요");
        });
        assertThat(jdbc.sql("SELECT count(*) FROM experiences WHERE user_id=?").param(user).query(Long.class).single()).isZero();
        long id = json.readTree(response.getResponse().getContentAsString()).at("/assistant/id").asLong();
        mvc.perform(post("/api/chat-messages/{id}/experience-candidates", id).header(AUTHORIZATION, token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"keys\":[\"1\"]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.created").value(1));
        action("extract", source, "축제를 준비했습니다.", "extract").andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.candidatesStatus").value("saved"));
        assertThat(prompts).hasSize(3);
    }

    @Test
    @DisplayName("경험 추출 이력에는 피드백의 원문과 AI 질문을 빼고 여러 줄의 사용자 답변만 담는다")
    void extractsOnlyUserAnswerFromFeedback() throws Exception {
        var source = version(17);
        String oldBody = "행사를 기획해 매출을 늘렸습니다.";
        String answer = "아니요. 측정하지 않았습니다.\n현장에서 안내만 맡았습니다.";
        String message = "구절: " + oldBody + "\n질문: 매출이 30% 증가했나요?\n답변: " + answer;
        action("reply", source, oldBody, "answer", message).andExpect(status().isOk());
        String current = "행사에 참여했습니다.";
        action("extract", source, current, "extract").andExpect(status().isOk());

        var prompt = prompts.getLast();
        assertThat(prompt.history()).singleElement().satisfies(turn -> {
            assertThat(turn.role()).isEqualTo("user");
            assertThat(turn.text()).isEqualTo(answer);
        });
        assertThat(prompt.materials()).contains(current).doesNotContain(oldBody, "30%");
        action("follow-up", source, current, "answer").andExpect(status().isOk());
        assertThat(prompts.getLast().history().getFirst().text()).isEqualTo(message);
    }

    @Test
    @DisplayName("경험 추출은 일반 대화의 답변 표기와 구절·질문이 없는 직접 답변을 그대로 보존한다")
    void keepsOrdinaryMessagesDuringExtraction() throws Exception {
        var source = version(17);
        String text = "고객 문의 기록\n답변: 담당 부서와 확인 후 안내했습니다.";
        mvc.perform(post("/api/questions/{id}/chat", question).header(AUTHORIZATION, token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                        "clientId", "plain", "kind", "chat", "source", source, "text", text))))
                .andExpect(status().isOk());
        action("reply", source, "문의 대응", "answer", "직접 응대했습니다.").andExpect(status().isOk());
        action("extract", source, "문의 대응", "extract").andExpect(status().isOk());

        assertThat(prompts.getLast().history()).extracting(turn -> turn.text())
                .containsExactly(text, "직접 응대했습니다.");
    }

    @Test
    @DisplayName("빈 본문이나 다른 사용자의 버전에서는 경험을 추출하지 않는다")
    void checksExtractionSource() throws Exception {
        var source = version(19);
        action("empty", source, "  ", "extract").andExpect(status().isBadRequest());
        action("missing", "draft:server-version-99999999", "본문", "extract").andExpect(status().isNotFound());
        token = users.bearerFor(users.create());
        action("foreign", source, "본문", "extract").andExpect(status().isNotFound());
        verifyNoInteractions(model);
    }

    @Test
    @DisplayName("맞춤법과 피드백 답변은 현재 버전의 첨삭으로 저장하고 재전송해도 한 번만 차감한다")
    void storesWritingActionsOnce() throws Exception {
        var source = version(12);
        for (var name : List.of("proofread", "answer", "answer")) {
            action(name, source, "현재 본문", name).andExpect(status().isOk())
                    .andExpect(jsonPath("$.assistant.action").value(name))
                    .andExpect(jsonPath("$.assistant.candidate").value("수정안"));
        }
        assertThat(prompts).hasSize(2);
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=? AND feature='chat' AND expires_at IS NULL")
                .param(user).query(Long.class).single()).isEqualTo(2);
    }

    @Test
    @DisplayName("후속 요청에는 직전 수정안의 달라진 부분을 보내고 화면에는 비교할 본문 전체를 보존한다")
    void keepsEditsInHistoryWithoutRepeatingBody() throws Exception {
        var source = version(12);
        String body = "첫 문단은 그대로입니다.\n\n직접 기획했습니다.\n\n마지막 문단도 바뀌지 않습니다.";
        String candidate = "첫 문단은 그대로입니다.\n\n함께 준비했습니다.\n\n마지막 문단도 바뀌지 않습니다.";
        doAnswer(call -> {
            prompts.add(call.getArgument(0));
            return new ModelReply("역할을 고쳤어요.", candidate, List.of());
        }).when(model).reply(any());
        action("first", source, body, "answer").andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.candidate").value(candidate));
        action("again", source, body, "answer").andExpect(status().isOk());
        assertThat(prompts.getLast().history().getLast().text())
                .contains("역할을 고쳤어요.", "직접 기획했습니다.", "함께 준비했습니다.")
                .doesNotContain("첫 문단", "마지막 문단");
        mvc.perform(get("/api/questions/{id}/chat", question).header(AUTHORIZATION, token))
                .andExpect(status().isOk()).andExpect(jsonPath("$[1].candidate").value(candidate));
    }

    @Test
    @DisplayName("후속 요청은 이전 수정안을 현재 본문과 비교해 반영 여부를 함께 보낸다")
    void marksWhetherPreviousEditIsInCurrentBody() throws Exception {
        var source = version(12);
        String body = "교육을 직접 기획했습니다.\n\n결과를 공유했습니다.";
        String candidate = "교육을 함께 준비했습니다.\n\n결과를 공유했습니다.";
        doAnswer(call -> {
            prompts.add(call.getArgument(0));
            return new ModelReply("역할을 고쳤어요.", candidate, List.of());
        }).when(model).reply(any());

        action("first", source, body, "answer").andExpect(status().isOk());
        action("kept", source, body, "answer").andExpect(status().isOk());
        assertThat(prompts.getLast().history().getLast().text())
                .contains("수정 제안(현재 본문에 미반영):", "“직접 기획했습니다.” → “함께 준비했습니다.”");

        action("applied", source, candidate, "answer").andExpect(status().isOk());
        assertThat(prompts.getLast().history().getLast().text()).contains("수정 제안(현재 본문에 반영됨):");
    }

    @Test
    @DisplayName("오래된 미반영 수정안은 한 줄로 줄이고 직전 수정안은 구절을 모두 보낸다")
    void collapsesOlderUnappliedButKeepsLatest() throws Exception {
        var source = version(12);
        String body = "교육을 직접 기획했습니다.\n\n결과를 공유했습니다.";
        doAnswer(call -> {
            prompts.add(call.getArgument(0));
            String candidate = prompts.size() == 1 ? "교육을 함께 준비했습니다.\n\n결과를 공유했습니다."
                    : "교육을 직접 기획했습니다.\n\n결과를 팀에 알렸습니다.";
            return new ModelReply("고쳤어요.", candidate, List.of());
        }).when(model).reply(any());

        action("first", source, body, "answer").andExpect(status().isOk());
        action("second", source, body, "answer").andExpect(status().isOk());
        action("again", source, body, "answer").andExpect(status().isOk());

        var history = prompts.getLast().history();
        assertThat(history.get(1).text()).contains("이전 수정 제안 1곳(현재 본문에 미반영):");
        assertThat(history.get(3).text()).contains("수정 제안(현재 본문에 미반영):", "“공유했습니다.” → “팀에 알렸습니다.”");
    }

    @Test
    @DisplayName("같은 표현을 서로 다른 문장에서 고친 두 수정안은 후속 요청에서도 위치를 구분할 수 있다")
    void distinguishesEditsToRepeatedPhrases() throws Exception {
        var source = version(12);
        String body = "신입 교육을 기획했습니다.\n정기 워크숍을 기획했습니다.";
        doAnswer(call -> {
            prompts.add(call.getArgument(0));
            String candidate = prompts.size() == 1
                    ? "신입 교육을 준비했습니다.\n정기 워크숍을 기획했습니다."
                    : "신입 교육을 기획했습니다.\n정기 워크숍을 준비했습니다.";
            return new ModelReply("고쳤어요.", candidate, List.of());
        }).when(model).reply(any());

        action("first", source, body, "answer").andExpect(status().isOk());
        action("second", source, body, "answer").andExpect(status().isOk());
        action("again", source, body, "answer").andExpect(status().isOk());

        var history = prompts.getLast().history();
        assertThat(history.get(1).text()).contains("교육을 준비했습니다.");
        assertThat(history.get(3).text()).contains("워크숍을 준비했습니다.");
    }

    @Test
    @DisplayName("후속 요청의 대화 이력에 직전 답변의 후보 번호와 내용을 순서대로 담는다")
    void remembersNumberedCandidates() throws Exception {
        var cards = List.of(
                new ExperienceCandidate("", "skill", "첫 번째", "", "", "", "", "", "", "기술 설명"),
                new ExperienceCandidate("", "project", "두 번째", "", "5월", "", "", "", "검색 개선", ""));
        when(model.reply(any())).thenAnswer(call -> {
            prompts.add(call.getArgument(0));
            return new ModelReply("정리했어요", "", cards);
        });
        send(question, "first", "chat", List.of()).andExpect(status().isOk());
        send(question, "follow-up", "chat", List.of()).andExpect(status().isOk());
        var answer = prompts.getLast().history().getLast();
        assertThat(answer.role()).isEqualTo("assistant");
        assertThat(answer.text()).contains("정리했어요", "기술 설명", "5월", "검색 개선")
                .containsPattern("(?s)첫 번째.*두 번째");
        assertThat(answer.text()).containsPattern("\"key\"\\s*:\\s*\"1\"")
                .containsPattern("\"key\"\\s*:\\s*\"2\"");
    }

    @Test
    @Transactional
    @DisplayName("문항을 읽었지만 공고 자료가 사라졌으면 모델 호출 전에 404를 반환한다")
    void rejectsMissingPostingBeforeModelCall() throws Exception {
        // 문항과 공고를 차례로 읽는 중 삭제된 경우와 같은 조회 결과를 만든다.
        jdbc.sql("SET CONSTRAINTS ALL DEFERRED").update();
        jdbc.sql("UPDATE question_sets SET application_id = -1 WHERE user_id = ? AND kind = 'application'")
                .param(user).update();

        send(question, "deleted-posting", "chat", List.of()).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        verifyNoInteractions(model);
    }

    @Test
    @DisplayName("글자 수 제한이 있는 초안에만 제한의 95%를 올림한 최소 글자 수를 보낸다")
    void setsDraftMinimumOnlyForLimitedDrafts() {
        var draft = new ChatSend("draft", "draft", "초안", "", null, List.of(experience()), null);
        var chat = new ChatSend("chat", "chat", "고쳐 줘", "", null, List.of(), null);
        assertThat(json.readTree(chatMaterials.prepare(user, question, draft).prompt().materials())
                .path("draftMinChars").asInt()).isEqualTo(665);
        assertThat(json.readTree(chatMaterials.prepare(user, question, chat).prompt().materials())
                .has("draftMinChars")).isFalse();

        jdbc.sql("UPDATE essay_questions SET char_limit = 701 WHERE id = ?").param(question).update();
        assertThat(json.readTree(chatMaterials.prepare(user, question, draft).prompt().materials())
                .path("draftMinChars").asInt()).isEqualTo(666);
        jdbc.sql("UPDATE essay_questions SET char_limit = NULL WHERE id = ?").param(question).update();
        assertThat(json.readTree(chatMaterials.prepare(user, question, draft).prompt().materials())
                .has("draftMinChars")).isFalse();
    }

    @Test
    @DisplayName("초안에는 고른 경험과 개인 설정만 보내고 후속 대화는 최근 초안의 경험과 최근 여덟 메시지를 쓴다")
    void buildsPromptFromOwnedMaterials() throws Exception {
        jdbc.sql("""
                INSERT INTO experiences (user_id, client_id, category, title, situation, task, action, result)
                SELECT ?, 'ex-' || n, 'project', '경험제목' || n, '상황' || n, '역할' || n, '행동' || n, '결과' || n
                FROM generate_series(1,3) n
                """).param(user).update();
        jdbc.sql("INSERT INTO user_settings (user_id,target_role,writing_style) VALUES (?, '서버 개발', '짧은 문장')")
                .param(user).update();
        send(question, "draft", "draft", List.of("ex-2", "ex-1")).andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.usedExperiences[0].id").value("ex-2"))
                .andExpect(jsonPath("$.assistant.usedExperiences[1].title").value("경험제목1"));
        assertThat(prompts.getFirst().materials()).contains("샘플 기업", "백엔드", "지원 동기", "700", "현재 본문",
                "상황2", "역할2", "행동2", "결과2", "경험제목1", "서버 개발", "짧은 문장").doesNotContain("경험제목3");
        jdbc.sql("""
                INSERT INTO chat_messages (user_id,question_id,client_id,role,kind,text)
                SELECT ?, ?, 'history-' || n, 'user', 'chat', '이전' || n FROM generate_series(1,10) n ORDER BY n
                """).params(user, question).update();
        send(question, "next", "chat", List.of()).andExpect(status().isOk());
        assertThat(prompts.getLast().materials()).contains("행동2", "행동1").doesNotContain("경험제목3");
        assertThat(prompts.getLast().history()).hasSize(8);
        assertThat(prompts.getLast().history().getFirst().text()).isEqualTo("이전3");
        assertThat(prompts.getLast().history().getLast().text()).isEqualTo("이전10");
    }

    @Test
    @DisplayName("남의 경험과 글자 수 합계 초과를 모델 호출 전에 거절하고 짧은 경험 25개는 허용한다")
    void checksSelectedExperiencesBeforeModel() throws Exception {
        var ids = IntStream.rangeClosed(1,25).mapToObj(i -> "s" + i).toList();
        jdbc.sql("""
                INSERT INTO experiences (user_id,client_id,category,title,content)
                SELECT ?, 's' || n, 'skill', '기술', repeat('가',4000) FROM generate_series(1,25) n
                """).param(user).update();
        jdbc.sql("INSERT INTO experiences (user_id,client_id,category,title) VALUES (?, 'foreign', 'skill', '비공개')")
                .param(users.create()).update();
        send(question, "foreign", "draft", List.of("foreign")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        send(question, "long", "draft", ids).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("CHAT_EXPERIENCE_TOO_LONG"));
        verifyNoInteractions(model);
        jdbc.sql("UPDATE experiences SET content = '짧게' WHERE user_id = ?").param(user).update();
        send(question, "short", "draft", ids).andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.usedExperiences.length()").value(25));
    }

    @Test
    @DisplayName("공통 자소서는 공고 자료를 생략하고 정리 대화에는 저장한 경험의 제목만 붙인다")
    void limitsMaterialsByThread() throws Exception {
        long set = jdbc.sql("INSERT INTO question_sets (user_id,kind) VALUES (?,'template') RETURNING id")
                .param(user).query(Long.class).single();
        long template = jdbc.sql("INSERT INTO essay_questions (set_id,prompt,position) VALUES (?,'공통 질문',1) RETURNING id")
                .param(set).query(Long.class).single();
        send(template, "template", "chat", List.of()).andExpect(status().isOk());
        assertThat(prompts.getLast().materials()).contains("공통 질문").doesNotContain("샘플 기업", "posting");
        jdbc.sql("INSERT INTO experiences (user_id,client_id,category,title,action) VALUES (?, 'x', 'project', '저장 제목', '비공개 행동')")
                .param(user).update();
        mvc.perform(post("/api/experience-chat").header(AUTHORIZATION, token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"clientId\":\"organize\",\"text\":\"경험 정리\"}")).andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.candidate").value(""));
        assertThat(prompts.getLast().materials()).contains("저장 제목", "project").doesNotContain("비공개 행동", "샘플 기업");
    }

    private String experience() {
        jdbc.sql("INSERT INTO experiences(user_id,client_id,category,title) VALUES(?,'insight-exp','project','경험')")
                .param(user).update();
        return "insight-exp";
    }

    private void subscribe() {
        jdbc.sql("INSERT INTO user_ai_plans (user_id, plan, starts_at) VALUES (?, 'pro', now() - interval '1 day')")
                .param(user).update();
    }

    private void completeInsight() {
        long application = jdbc.sql("SELECT application_id FROM question_sets WHERE id = (SELECT set_id FROM essay_questions WHERE id = ?)")
                .param(question).query(Long.class).single();
        String payload = """
                {"summary":"요약 문장","company":{"overview":{"point":"개요","sourceIds":["S1"]},"recent":[]},
                 "roleReality":[],"hiringSignals":[{"signal":"협업","reading":"함께 일하는 사람을 본다","postingQuote":"협업 능력","sourceIds":["S1"]}],
                 "essayAngles":[],"voices":[],"caveats":[],
                 "sources":[{"id":"S1","kind":"news","title":"기사","publisher":"신문","date":"2026-01-01","url":"https://news.example.com/a"}]}
                """;
        jdbc.sql("""
                INSERT INTO posting_insights (application_id, payload, input_hash, job_state, generated_at, model)
                VALUES (?, CAST(? AS jsonb), ?, 'idle', now(), 'test')
                """).params(application, payload, insightTargets.resolve(user, application).inputHash()).update();
    }

    @Test
    @DisplayName("구독자의 초안 요청에는 JaNovel 인사이트를 넣고 원문 주소와 내 AI 인사이트는 넣지 않는다")
    void subscriberDraftIncludesJanovelInsight() throws Exception {
        subscribe();
        completeInsight();
        send(question, "d1", "draft", List.of(experience())).andExpect(status().isOk());
        var materials = json.readTree(prompts.getLast().materials());
        assertThat(materials.at("/insight/summary").asString()).isEqualTo("요약 문장");
        assertThat(materials.at("/insight/hiringSignals/0/signal").asString()).isEqualTo("협업");
        assertThat(prompts.getLast().materials()).doesNotContain("http").doesNotContain("myInsight");
    }

    @Test
    @DisplayName("구독자도 Codex 초안에서 직접 고르지 않은 인사이트는 기기로 보내지 않는다")
    void codexDraftDoesNotAutomaticallyIncludeInsights() {
        subscribe();
        completeInsight();
        long application = jdbc.sql("SELECT application_id FROM question_sets WHERE id = (SELECT set_id FROM essay_questions WHERE id = ?)")
                .param(question).query(Long.class).single();
        myInsights.save(user, application, "# 내 분석");
        var send = new ChatSend("d1", "draft", "도와줘", "현재 본문", null, List.of(), null, null, "codex");
        assertThat(chatMaterials.prepare(user, question, send).prompt().materials())
                .doesNotContain("\"insight\"", "\"myInsight\"");
    }

    @Test
    @DisplayName("구독자가 아니면 완료된 인사이트가 있어도 초안 자료에 넣지 않는다")
    void nonSubscriberDraftHasNoInsight() throws Exception {
        completeInsight();
        send(question, "d1", "draft", List.of(experience())).andExpect(status().isOk());
        assertThat(prompts.getLast().materials()).doesNotContain("\"insight\"");
    }

    private void completeStrategy() {
        jdbc.sql("""
                INSERT INTO experiences(user_id, client_id, category, title, action)
                VALUES(?, 'unselected', 'project', '선택하지 않은 경험', '개인 원문')
                """).param(user).update();
        jdbc.sql("""
                INSERT INTO application_strategies(application_id, user_id, insight_id, result_insight_id, state,
                                                   insight_time, experience_key, payload)
                SELECT i.application_id, e.user_id, i.id, i.id, 'done', i.generated_at, e.id::text || ':' || e.version::text,
                       '{"direction":"설계 판단을 강조","strengths":["원인 분석"],"gap":"비교 근거","writing":"대안 설명",
                         "interview":"면접 질문","evidence":[{"title":"선택하지 않은 경험","quote":"개인 원문"}]}'::jsonb
                FROM posting_insights i JOIN applications a ON a.id=i.application_id JOIN experiences e ON e.user_id=a.user_id
                WHERE e.user_id=? AND e.client_id='unselected'
                """).param(user).update();
    }

    @ParameterizedTest
    @ValueSource(strings = {"draft", "chat", "feedback", "answer"})
    @DisplayName("자소서 초안·대화·피드백·답변 반영에는 공고와 지원 방향만 더하고 면접 조언이나 미선택 경험 원문은 제외한다")
    void writingUsesStrategy(String operation) throws Exception {
        subscribe();
        completeInsight();
        completeStrategy();
        if ("draft".equals(operation)) {
            send(question, "draft", operation, List.of(experience())).andExpect(status().isOk());
        } else if ("chat".equals(operation)) {
            send(question, "chat", operation, List.of()).andExpect(status().isOk());
        } else {
            if ("feedback".equals(operation)) {
                var point = new WritingFeedback.Point("keep", "강점", "본문", "분명해요", "", "");
                doAnswer(call -> {
                    prompts.add(call.getArgument(0));
                    return new ModelReply("검토", "", List.of(), "gpt-6.3-astra", new WritingFeedback(List.of(point), List.of()));
                }).when(model).reply(any());
            }
            action("edit", version(31), "본문", operation).andExpect(status().isOk());
        }
        var materials = json.readTree(prompts.getLast().materials());
        assertThat(materials.at("/insight/summary").asString()).isEqualTo("요약 문장");
        assertThat(materials.at("/insight/strategy/direction").asString()).isEqualTo("설계 판단을 강조");
        assertThat(materials.at("/insight/strategy/strengths/0").asString()).isEqualTo("원인 분석");
        assertThat(materials.at("/insight/strategy/gap").asString()).isEqualTo("비교 근거");
        assertThat(materials.at("/insight/strategy/writing").asString()).isEqualTo("대안 설명");
        assertThat(prompts.getLast().materials()).doesNotContain("면접 질문", "선택하지 않은 경험", "개인 원문", "http");
    }

    @Test
    @DisplayName("맞춤법·경험 추출·기기 연결에는 전략을 자동으로 보내지 않고 경험을 고치면 공고 조사만 보낸다")
    void restrictWritingStrategy() {
        subscribe();
        completeInsight();
        completeStrategy();
        var source = version(31);
        for (String action : List.of("proofread", "extract", "feedback")) {
            var send = new ChatSend("a1", "chat", "요청", "본문", source, List.of(), null, action,
                    action.equals("feedback") ? "codex" : "janovel");
            assertThat(chatMaterials.prepare(user, question, send).prompt().materials())
                    .doesNotContain("요약 문장", "설계 판단을 강조", "개인 원문");
        }
        jdbc.sql("UPDATE experiences SET version=version+1 WHERE user_id=?").param(user).update();
        var send = new ChatSend("a2", "chat", "고쳐줘", "본문", source, List.of(), null, "feedback");
        assertThat(chatMaterials.prepare(user, question, send).prompt().materials())
                .contains("요약 문장").doesNotContain("설계 판단을 강조", "개인 원문");
    }

    @Test
    @DisplayName("기기 연결용 선택 값은 내 AI 인사이트만 또는 둘 다 자료에 넣는다")
    void mineAndBothChoicesForFutureDevice() throws Exception {
        subscribe();
        completeInsight();
        long application = jdbc.sql("SELECT application_id FROM question_sets WHERE id = (SELECT set_id FROM essay_questions WHERE id = ?)")
                .param(question).query(Long.class).single();
        myInsights.save(user, application, "# 내 분석");
        var send = new ChatSend("d1", "draft", "도와줘", "현재 본문", null, List.of(), null, null);
        var mine = json.readTree(chatMaterials.prepare(user, question, send, InsightChoice.MINE).prompt().materials());
        assertThat(mine.has("insight")).isFalse();
        assertThat(mine.path("myInsight").asString()).isEqualTo("# 내 분석");
        var both = json.readTree(chatMaterials.prepare(user, question, send, InsightChoice.BOTH).prompt().materials());
        assertThat(both.has("insight")).isTrue();
        assertThat(both.path("myInsight").asString()).isEqualTo("# 내 분석");
        var none = json.readTree(chatMaterials.prepare(user, question, send, InsightChoice.NONE).prompt().materials());
        assertThat(none.has("insight") || none.has("myInsight")).isFalse();
    }

    @Test
    @DisplayName("세 인자 prepare로 들어온 실제 초안 경로도 자료를 읽는 동안 읽기 전용 트랜잭션을 유지한다")
    void threeArgPrepareRunsInReadOnlyTransaction() {
        var active = new AtomicBoolean();
        var readOnly = new AtomicBoolean();
        doAnswer(call -> {
            active.set(TransactionSynchronizationManager.isActualTransactionActive());
            readOnly.set(TransactionSynchronizationManager.isCurrentTransactionReadOnly());
            return call.callRealMethod();
        }).when(settings).find(user);
        var send = new ChatSend("t1", "draft", "도와줘", "현재 본문", null, List.of(), null, null);
        chatMaterials.prepare(user, question, send);
        assertThat(active).isTrue();
        assertThat(readOnly).isTrue();
    }
}
