package com.janovel.domain.plan;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.janovel.TestUsers;
import com.janovel.domain.experience.app.Experiences;
import com.janovel.domain.insight.app.InsightTargets;
import com.janovel.TestcontainersConfiguration;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(properties = {"OPENAI_API_KEY=test", "OPENAI_PLANNER_MODEL="})
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestUsers.class})
class ExperiencePlanTests {
    @Autowired MockMvc mvc;
    @Autowired TestUsers users;
    @Autowired InsightTargets targets;
    @Autowired Experiences experiences;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;

    private static HttpServer model;
    private static volatile String input, output;
    private static volatile Runnable duringCall;
    private static final AtomicInteger calls = new AtomicInteger();
    private long user, application, first, second;
    private String token, path;

    @DynamicPropertySource
    static void stub(DynamicPropertyRegistry registry) throws IOException {
        model = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        model.createContext("/", exchange -> {
            try (exchange) {
                input = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                calls.incrementAndGet();
                if (duringCall != null) duringCall.run();
                byte[] data = output.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, data.length);
                exchange.getResponseBody().write(data);
            }
        });
        model.start();
        registry.add("janovel.writing.model-endpoint", () -> "http://127.0.0.1:" + model.getAddress().getPort());
    }

    @AfterAll
    static void stop() {
        model.stop(0);
    }

    @BeforeEach
    void prepare() throws Exception {
        user = users.create();
        token = users.bearerFor(user);
        var response = mvc.perform(post("/api/applications").header(AUTHORIZATION, token)
                .contentType("application/json").content("""
                    {"company":"모노랩","role":"백엔드","sourceText":"문서 검색과 협업",
                     "sections":[{"title":"주요 업무","body":"문서 저장 안정화"}],
                     "questions":[{"prompt":"문제 해결","limit":700},{"prompt":"팀워크"}]}
                    """)).andExpect(status().isCreated()).andReturn().getResponse();
        var app = json.readTree(response.getContentAsByteArray());
        application = app.path("id").asLong();
        first = app.path("questions").get(0).path("id").asLong();
        second = app.path("questions").get(1).path("id").asLong();
        path = "/api/applications/" + application + "/experience-plan";
        add(user, "db", "저장 실패 복구", "오류를 재현하고 트랜잭션을 조정했다");
        add(user, "team", "팀 프로젝트", "명세 합의");
        add(users.create(), "other", "타인 자료", "외부인");
        duringCall = null;
        calls.set(0);
        input = "";
        output = "{}";
    }

    private void add(long owner, String id, String title, String action) {
        jdbc.sql("INSERT INTO experiences(user_id,client_id,category,title,action) VALUES (?,?,'project',?,?)")
                .params(owner, id, title, action).update();
    }

    private String body(long version, List<String> ids, List<String> others) {
        return json.writeValueAsString(Map.of("version", version, "questionSetVersion", 0, "questions", List.of(
                Map.of("questionId", first, "experienceIds", ids),
                Map.of("questionId", second, "experienceIds", others))));
    }

    private ResultActions save(String value) throws Exception {
        return mvc.perform(put(path).header(AUTHORIZATION, token).contentType("application/json").content(value));
    }

    private ResultActions suggest(String value) throws Exception {
        return mvc.perform(post(path + "/recommendations").header(AUTHORIZATION, token)
                .contentType("application/json").content(value));
    }

    @Test
    @DisplayName("처음에는 배치가 비고, 건너뛰기와 문항별 순서·중복 사용을 저장해도 작성 본문은 변하지 않는다")
    void savesPlan() throws Exception {
        mvc.perform(get(path).header(AUTHORIZATION, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.started").value(false)).andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.questions[0].charLimit").value(700))
                .andExpect(jsonPath("$.questions[1].experienceIds").isEmpty());
        save(body(0, List.of(), List.of())).andExpect(status().isOk()).andExpect(jsonPath("$.started").value(true));
        addExistingWriting();
        save(body(1, List.of("team", "db"), List.of("db"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2));
        mvc.perform(get(path).header(AUTHORIZATION, token))
                .andExpect(jsonPath("$.questions[0].experienceIds[1]").value("db"))
                .andExpect(jsonPath("$.questions[1].experienceIds[0]").value("db"));
        jdbc.sql("DELETE FROM experiences WHERE user_id=? AND client_id='db'").param(user).update();
        mvc.perform(get(path).header(AUTHORIZATION, token))
                .andExpect(jsonPath("$.questions[0].experienceIds.length()").value(1))
                .andExpect(jsonPath("$.questions[1].experienceIds").isEmpty());
        assertThat(jdbc.sql("SELECT draft_body FROM writing_versions WHERE question_id=?")
                .param(second).query(String.class).single()).isEqualTo("이전 글");
        assertThat(calls).hasValue(0);
    }

    private void addExistingWriting() {
        jdbc.sql("UPDATE writing_versions SET draft_body='이전 글' WHERE question_id=?").param(second).update();
    }

    @Test
    @DisplayName("다른 계정과 없는 문항·경험, 중복 경험, 임의의 추천 번호를 거절하고 기존 배치를 보존한다")
    void guardsOwnership() throws Exception {
        var initial = body(0, List.of("db"), List.of());
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        var foreign = users.bearer();
        mvc.perform(get(path).header(AUTHORIZATION, foreign)).andExpect(status().isNotFound());
        mvc.perform(put(path).header(AUTHORIZATION, foreign).contentType("application/json").content(initial))
                .andExpect(status().isNotFound());
        mvc.perform(post(path + "/recommendations").header(AUTHORIZATION, foreign)
                .contentType("application/json").content(initial)).andExpect(status().isNotFound());
        save(body(0, List.of("db", "db"), List.of())).andExpect(status().isBadRequest());
        save(body(0, List.of("other"), List.of())).andExpect(status().isConflict());
        save(initial.replace("\"questionId\":" + first, "\"questionId\":999999")).andExpect(status().isConflict());
        save(withProof(initial, UUID.randomUUID().toString())).andExpect(status().isConflict());
        save("{}").andExpect(status().isBadRequest());
        save(initial).andExpect(status().isOk());
        save(body(0, List.of(), List.of())).andExpect(status().isConflict());
        jdbc.sql("UPDATE question_sets SET version=version+1 WHERE application_id=?").param(application).update();
        save(body(1, List.of(), List.of())).andExpect(status().isConflict());
        mvc.perform(get(path).header(AUTHORIZATION, token)).andExpect(jsonPath("$.questions[0].experienceIds[0]").value("db"));
        assertThat(calls).hasValue(0);
    }

    private String withProof(String value, String id) {
        return value.replace("\"questionId\":" + first, "\"recommendationId\":\"" + id + "\",\"questionId\":" + first);
    }

    private Map<String, Object> pick(long question, String id, String proof) {
        return Map.of("questionId", question, "experienceId", id, "reason", "실패 상황부터 해결 과정을 보여 줍니다.",
                "postingQuote", "문서 저장 안정화", "insight", "복구 절차", "experienceQuote", proof);
    }

    private void reply(List<?> recommendations) {
        String text = json.writeValueAsString(Map.of("recommendations", recommendations));
        output = json.writeValueAsString(Map.of("status", "completed", "usage", Map.of("input_tokens", 100, "output_tokens", 30),
                "output", List.of(Map.of("content", List.of(Map.of("type", "output_text", "text", text))))));
    }

    @Test
    @DisplayName("공고 원문·분석·내 AI 자료·전체 문항과 내 경험만 함께 보내고, 같은 입력은 재사용하며 추천을 수락해야 저장한다")
    void recommendsFromOwnedMaterials() throws Exception {
        addPostingInsight();
        jdbc.sql("INSERT INTO user_posting_insights(application_id,user_id,markdown) VALUES (?,?,'협업 방식 조사')")
                .params(application, user).update();
        reply(List.of(pick(first, "db", "오류를 재현하고 트랜잭션을 조정했다")));
        String empty = body(0, List.of(), List.of());
        var result = suggest(empty).andExpect(status().isOk())
                .andExpect(jsonPath("$.recommendations[0].insight").value("복구 절차"))
                .andExpect(jsonPath("$.recommendations[0].postingQuote").value("문서 저장 안정화"))
                .andReturn().getResponse();
        assertThat(input).contains("모노랩", "백엔드", "문서 검색과 협업", "문서 저장 안정화", "팀워크", "문제 해결",
                "700", "트랜잭션 격리", "협업 방식 조사", "명세 합의", "오류를 재현하고 트랜잭션을 조정했다")
                .doesNotContain("타인 자료", "외부인");
        var request = json.readTree(input);
        assertThat(request.path("store").asBoolean()).isFalse();
        assertThat(request.path("model").asString()).isEqualTo("gpt-6.3-astra");
        assertThat(request.at("/reasoning/effort").asString()).isEqualTo("high");
        String id = json.readTree(result.getContentAsByteArray()).path("recommendations").get(0).path("id").asString();
        suggest(empty).andExpect(status().isOk()).andExpect(jsonPath("$.recommendations[0].id").value(id));
        assertThat(calls).hasValue(1);
        mvc.perform(get(path).header(AUTHORIZATION, token)).andExpect(jsonPath("$.started").value(false))
                .andExpect(jsonPath("$.questions[0].experienceIds").isEmpty());
        save(withProof(body(0, List.of("team"), List.of()), id)).andExpect(status().isConflict());
        save(withProof(body(0, List.of("db"), List.of()), id)).andExpect(status().isOk());
        mvc.perform(get(path).header(AUTHORIZATION, token)).andExpect(jsonPath("$.questions[0].recommendation.id").value(id));
        save(body(1, List.of(), List.of("db"))).andExpect(jsonPath("$.questions[1].recommendation").doesNotExist());
        org.awaitility.Awaitility.await().untilAsserted(() -> assertThat(jdbc.sql(
                """
                SELECT count(*) FROM ai_usage WHERE user_id=? AND feature='planner'
                AND model='gpt-6.3-astra' AND effort='high'
                """).param(user)
                .query(Integer.class).single()).isOne());
        assertThat(jdbc.sql("SELECT count(*) FROM ai_quota_requests WHERE user_id=?")
                .param(user).query(Integer.class).single()).isZero();
    }

    @Test
    @DisplayName("서버에서 확인하지 못한 인용과 없는 경험을 빼고 작성한 문항과 직접 고른 경험은 추천에서 제외한다")
    void rejectsInventedMaterial() throws Exception {
        addExistingWriting();
        mvc.perform(get(path).header(AUTHORIZATION, token)).andExpect(jsonPath("$.started").value(true))
                .andExpect(jsonPath("$.questions[1].hasWriting").value(true));
        var empty = body(0, List.of(), List.of());
        suggest(body(0, List.of("team"), List.of())).andExpect(status().isOk())
                .andExpect(jsonPath("$.recommendations").isEmpty());
        assertThat(calls).hasValue(0);
        suggest(body(0, List.of("other"), List.of())).andExpect(status().isConflict());
        reply(List.of(pick(second, "team", "명세 합의"), pick(first, "other", "외부인"),
                pick(first, "team", "만들어낸 성과"), pick(first, "db", "오류를 재현")));
        suggest(empty).andExpect(status().isOk()).andExpect(jsonPath("$.recommendations.length()").value(1))
                .andExpect(jsonPath("$.recommendations[0].experienceId").value("db"))
                .andExpect(jsonPath("$.recommendations[0].insight").value(""));
        assertThat(input).contains("이전 글");
        jdbc.sql("UPDATE experiences SET action='오류 재현',version=version+1 WHERE user_id=? AND client_id='db'")
                .param(user).update();
        suggest(empty).andExpect(status().isBadGateway());
        reply(List.of(pick(first, "db", "오류 재현")));
        suggest(empty).andExpect(status().isOk()).andExpect(jsonPath("$.recommendations[0].experienceId").value("db"));
        assertThat(calls).hasValue(3);
    }

    @Test
    @DisplayName("짧은 경험이 많아도 긴 경험의 마지막 문장까지 추천과 캐시 판정에 반영한다")
    void fullDetailsWhenWithinBudget() throws Exception {
        for (int i = 0; i < 38; i++) add(user, "tiny" + i, "다른 경험" + i, "한줄");
        var empty = body(0, List.of(), List.of());
        for (String proof : List.of("막판에 확인한 결정적 원인", "마지막에 점검한 해결책")) {
            jdbc.sql("UPDATE experiences SET action=?,version=version+1 WHERE user_id=? AND client_id='db'")
                    .params("가".repeat(2580) + proof, user).update();
            reply(List.of(pick(first, "db", proof)));
            suggest(empty).andExpect(status().isOk()).andExpect(jsonPath("$.recommendations[0].experienceQuote").value(proof));
            assertThat(input.contains(proof)).isTrue();
        }
        assertThat(calls).hasValue(2);
    }

    @Test
    @DisplayName("경험 본문이 10만 자를 넘으면 나눠 검토한 뒤 검증된 후보만 다시 비교하고 결과를 재사용한다")
    void compareBatches() throws Exception {
        for (int i = 0; i < 34; i++) add(user, "long" + i, "긴 경험" + i, "가".repeat(2950) + "마지막 성과" + i);
        var prompts = new ArrayList<String>();
        duringCall = () -> {
            prompts.add(input);
            reply(List.of(calls.get() == 1 ? pick(first, "db", "오류를 재현") : pick(first, "long33", "마지막 성과33")));
        };
        var empty = body(0, List.of(), List.of());
        for (int i = 0; i < 2; i++) {
            suggest(empty).andExpect(status().isOk()).andExpect(jsonPath("$.recommendations[0].experienceId").value("long33"));
        }
        assertThat(calls).hasValue(3);
        assertThat(prompts.get(0)).contains("마지막 성과32").doesNotContain("마지막 성과33");
        assertThat(prompts.get(1)).contains("마지막 성과33").doesNotContain("마지막 성과32");
        assertThat(prompts.get(2)).contains("저장 실패 복구", "마지막 성과33").doesNotContain("마지막 성과32");
    }

    @Test
    @DisplayName("추천 응답이 깨져도 수동 저장은 가능하고 존재하지 않는 추천은 만들지 않는다")
    void modelFailure() throws Exception {
        String empty = body(0, List.of(), List.of());
        suggest(empty).andExpect(status().isBadGateway());
        save(body(0, List.of("db"), List.of())).andExpect(status().isOk());
        suggest(empty).andExpect(status().isConflict());
        assertThat(calls).hasValue(1);
    }

    private void addPostingInsight() {
        var hash = targets.resolve(user, application).inputHash();
        jdbc.sql("INSERT INTO user_ai_plans(user_id,plan,starts_at) VALUES (?,'pro',now())").param(user).update();
        jdbc.sql("""
                INSERT INTO posting_insights(application_id, input_hash, job_state, generated_at, payload)
                VALUES (?,?,'idle',now(),'{"summary":"복구 절차","company":{"overview":{"point":"협업 도구","sourceIds":[]},"recent":[]},
                    "hiringSignals":[],"essayAngles":[{"competency":"트랜잭션 격리","howToProve":"재현"}],
                    "roleReality":[],"voices":[],"sources":[],"caveats":[]}'::jsonb)
                """).params(application, hash).update();
    }

    private void completeStrategy() {
        jdbc.sql("""
                INSERT INTO application_strategies(application_id, user_id, insight_id, result_insight_id, state,
                                                   insight_time, experience_key, payload)
                SELECT application_id, ?, id, id, 'done', generated_at,
                    (SELECT string_agg(id::text || ':' || version::text, ',' ORDER BY id) FROM experiences WHERE user_id=?),
                    '{"direction":"설계의 근거를 강조하세요","strengths":["재현과 관찰"],"gap":"검증 방법","writing":"변경 결과",
                      "interview":"면접 전용 조언","evidence":[{"title":"저장 실패 복구","quote":"비공개 근거 발췌"}]}'::jsonb
                FROM posting_insights WHERE application_id=?
                """).params(user, user, application).update();
    }

    @Test
    @DisplayName("추천 대기 중 처음 완성된 전략은 다음 추천부터 참고하고 진행 중인 결과도 돌려준다")
    void strategyArrivesDuringRecommendation() throws Exception {
        addPostingInsight();
        reply(List.of(pick(first, "db", "오류를 재현")));
        duringCall = this::completeStrategy;
        String empty = body(0, List.of(), List.of());
        suggest(empty).andExpect(status().isOk()).andExpect(jsonPath("$.recommendations[0].experienceId").value("db"));
        assertThat(input).doesNotContain("설계의 근거를 강조하세요");
        duringCall = null;
        suggest(empty).andExpect(status().isOk());
        assertThat(input).contains("설계의 근거를 강조하세요");
        assertThat(calls).hasValue(2);
    }

    @Test
    @DisplayName("등록 후 공고 조사가 처음 완성돼도 이미 진행하던 추천을 버리지 않는다")
    void insightArrivesDuringRecommendation() throws Exception {
        reply(List.of(pick(first, "db", "오류를 재현")));
        duringCall = this::addPostingInsight;
        suggest(body(0, List.of(), List.of())).andExpect(status().isOk())
                .andExpect(jsonPath("$.recommendations[0].insight").value(""));
    }

    @Test
    @DisplayName("추천을 저장한 뒤 전략이 추가돼도 추천 당시의 이유와 조사 근거를 보존한다")
    void keepEarlierReason() throws Exception {
        addPostingInsight();
        reply(List.of(pick(first, "db", "오류를 재현")));
        var response = suggest(body(0, List.of(), List.of())).andExpect(status().isOk()).andReturn().getResponse();
        String id = json.readTree(response.getContentAsByteArray()).at("/recommendations/0/id").asString();
        save(withProof(body(0, List.of("db"), List.of()), id)).andExpect(status().isOk());
        completeStrategy();
        mvc.perform(get(path).header(AUTHORIZATION, token))
                .andExpect(jsonPath("$.questions[0].recommendation.reason").isNotEmpty())
                .andExpect(jsonPath("$.questions[0].recommendation.insight").value("복구 절차"));
    }

    @Test
    @DisplayName("추천에 실제로 참고한 전략이 무효가 되면 이전 추천 이유는 숨긴다")
    void hideInvalidStrategyReason() throws Exception {
        addPostingInsight();
        completeStrategy();
        reply(List.of(pick(first, "db", "오류를 재현")));
        var response = suggest(body(0, List.of(), List.of())).andExpect(status().isOk()).andReturn().getResponse();
        String id = json.readTree(response.getContentAsByteArray()).at("/recommendations/0/id").asString();
        save(withProof(body(0, List.of("db"), List.of()), id))
                .andExpect(jsonPath("$.questions[0].recommendation.reason").isNotEmpty());
        jdbc.sql("UPDATE experiences SET version=version+1,action='수정' WHERE user_id=?").param(user).update();
        mvc.perform(get(path).header(AUTHORIZATION, token))
                .andExpect(jsonPath("$.questions[0].recommendation.reason").value(""));
    }

    @Test
    @DisplayName("유효한 지원 전략의 방향은 추천에 참고하고 경험 원문 인용과 면접 조언은 전달하지 않는다")
    void recommendsWithCurrentStrategy() throws Exception {
        addPostingInsight();
        completeStrategy();
        reply(List.of(pick(first, "db", "오류를 재현")));
        suggest(body(0, List.of(), List.of())).andExpect(status().isOk());
        assertThat(input).contains("설계의 근거를 강조하세요", "재현과 관찰").doesNotContain("면접 전용 조언", "비공개 근거 발췌");
    }

    @Test
    @DisplayName("공고를 수정하거나 구독이 종료되면 이전 분석을 모델에 보내거나 인용하지 않는다")
    void staleAndLockedInsight() throws Exception {
        addPostingInsight();
        reply(List.of(pick(first, "db", "오류를 재현")));
        String empty = body(0, List.of(), List.of());
        suggest(empty).andExpect(jsonPath("$.recommendations[0].insight").value("복구 절차"));
        jdbc.sql("UPDATE applications SET source_text='바뀐 공고' WHERE id=?").param(application).update();
        suggest(empty).andExpect(jsonPath("$.recommendations[0].insight").value(""));
        assertThat(input).contains("바뀐 공고").doesNotContain("트랜잭션 격리", "복구 절차");
        jdbc.sql("UPDATE applications SET source_text='문서 검색과 협업' WHERE id=?").param(application).update();
        jdbc.sql("DELETE FROM user_ai_plans WHERE user_id=?").param(user).update();
        suggest(empty).andExpect(jsonPath("$.recommendations[0].insight").value(""));
        assertThat(input).contains("문서 검색과 협업").doesNotContain("트랜잭션 격리", "복구 절차");
        assertThat(calls).hasValue(3);
    }

    @Test
    @DisplayName("모델 응답을 기다리는 사이 배치를 저장하면 늦게 도착한 추천을 버린다")
    void recommendationAfterSave() throws Exception {
        reply(List.of(pick(first, "db", "오류를 재현")));
        duringCall = () -> jdbc.sql("""
                INSERT INTO experience_plans(set_id,version)
                SELECT id,1 FROM question_sets WHERE application_id=?
                """).param(application).update();
        suggest(body(0, List.of(), List.of())).andExpect(status().isConflict());
        assertThat(jdbc.sql("SELECT count(*) FROM experience_recommendations WHERE question_id=?")
                .param(first).query(Integer.class).single()).isZero();
    }

    @Test
    @DisplayName("캐시를 사용해도 1분에 열 번까지만 요청하고 한도에 걸려도 직접 저장할 수 있다")
    void rateLimit() throws Exception {
        reply(List.of());
        String empty = body(0, List.of(), List.of());
        for (int i = 0; i < 10; i++) suggest(empty).andExpect(status().isOk());
        suggest(empty).andExpect(status().isTooManyRequests()).andExpect(header().exists("Retry-After"));
        save(body(0, List.of("db"), List.of())).andExpect(status().isOk());
        assertThat(calls).hasValue(1);
    }

    @Test
    @DisplayName("분석 자료의 JSON 키 이름은 공고 인사이트 원문으로 인용할 수 없다")
    void onlyQuoteActualText() throws Exception {
        addPostingInsight();
        var choice = new java.util.HashMap<>(pick(first, "db", "오류를 재현"));
        choice.put("insight", "essayAngles");
        reply(List.of(choice));
        suggest(body(0, List.of(), List.of())).andExpect(jsonPath("$.recommendations[0].insight").value(""));
    }

    @Test
    @DisplayName("저장한 추천도 공고 변경 또는 권한 종료 뒤에는 분석과 그 해석을 다시 보여 주지 않는다")
    void hideUnavailableAnalysisAfterSave() throws Exception {
        addPostingInsight();
        reply(List.of(pick(first, "db", "오류를 재현")));
        var response = suggest(body(0, List.of(), List.of())).andReturn().getResponse();
        String id = json.readTree(response.getContentAsByteArray()).path("recommendations").get(0).path("id").asString();
        save(withProof(body(0, List.of("db"), List.of()), id))
                .andExpect(jsonPath("$.questions[0].recommendation.insight").value("복구 절차"));
        jdbc.sql("UPDATE applications SET source_text='새 공고' WHERE id=?").param(application).update();
        mvc.perform(get(path).header(AUTHORIZATION, token))
                .andExpect(jsonPath("$.questions[0].recommendation.insight").value(""))
                .andExpect(jsonPath("$.questions[0].recommendation.reason").value(""));
        jdbc.sql("UPDATE applications SET source_text='문서 검색과 협업' WHERE id=?").param(application).update();
        jdbc.sql("DELETE FROM user_ai_plans WHERE user_id=?").param(user).update();
        save(withProof(body(1, List.of("db"), List.of()), id))
                .andExpect(jsonPath("$.questions[0].recommendation.id").value(id))
                .andExpect(jsonPath("$.questions[0].recommendation.insight").value(""))
                .andExpect(jsonPath("$.questions[0].recommendation.reason").value(""));
    }

    @Test
    @DisplayName("배치했던 경험을 삭제한 뒤 같은 clientId로 다시 만들어도 이전 화면의 저장을 거부한다")
    void recreatedExperience() throws Exception {
        save(body(0, List.of("db"), List.of())).andExpect(status().isOk());
        experiences.delete(user, "db", 0);
        add(user, "db", "새 활동", "새 자료");
        save(body(1, List.of("db"), List.of("team"))).andExpect(status().isConflict());
        mvc.perform(get(path).header(AUTHORIZATION, token))
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.questions[0].experienceIds").isEmpty());
    }

    @Test
    @DisplayName("제목과 식별자까지 합친 자료가 너무 크면 모델 호출 없이 직접 배치를 안내한다")
    void boundFullPrompt() throws Exception {
        jdbc.sql("""
                INSERT INTO experiences(user_id,client_id,category,title,action)
                SELECT ?, lpad(n::text,100,'x'), 'project', repeat('가',200), repeat('나',200)
                FROM generate_series(1,998) n
                """).param(user).update();
        suggest(body(0, List.of(), List.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("EXPERIENCE_PLAN_TOO_LONG"));
        assertThat(calls).hasValue(0);
        save(body(0, List.of("team"), List.of())).andExpect(status().isOk());
    }

    @Test
    @DisplayName("일부 추천을 수락한 채 하루가 지나도 같은 자료로 돌아가면 전체 추천을 복원한다")
    void cacheWholeSet() throws Exception {
        reply(List.of(pick(first, "db", "오류를 재현"), pick(second, "team", "명세 합의")));
        var response = suggest(body(0, List.of(), List.of())).andReturn().getResponse();
        String id = json.readTree(response.getContentAsByteArray()).path("recommendations").get(0).path("id").asString();
        save(withProof(body(0, List.of("db"), List.of()), id)).andExpect(status().isOk());
        jdbc.sql("UPDATE experience_recommendations SET created_at=now()-interval '2 days' WHERE question_id IN (?,?)")
                .params(first, second).update();
        suggest(body(1, List.of("db"), List.of())).andExpect(status().isOk());
        suggest(body(1, List.of(), List.of())).andExpect(jsonPath("$.recommendations.length()").value(2));
        assertThat(calls).hasValue(2);
    }
}
