package com.janovel.domain.chat.client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.ai.OpenAiResponses;
import com.janovel.global.ai.OpenAiUsageRecorder;
import com.janovel.global.exception.CustomException;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class OpenAiChatModelTests {

    private static final ChatPrompt PROMPT = new ChatPrompt(1L, "chat", "{\"baseText\":\"공고와 경험\"}", "다듬어 줘",
            List.of(new Turn("assistant", "이전 대화")));

    private final JsonMapper json = JsonMapper.builder().build();
    private final AtomicReference<JsonNode> request = new AtomicReference<>();
    private HttpServer server;

    @AfterEach
    void stopServer() {
        if (server != null) {
            server.stop(0);
        }
    }

    @Test
    @DisplayName("피드백에는 초안 모델과 전용 지시·구조를 쓰고 직접 고른 모델을 우선한다")
    void reviewsCurrentWriting() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"검토","points":[{"type":"ask","title":"사실 확인","quote":"오류",
                  "reason":"발생 여부가 모호해요","question":"실제로 발생했나요?","suggestion":""}],"checks":[]}
                """));
        var prompt = new ChatPrompt(1L, "chat", "{\"baseText\":\"오류\"}", "피드백", List.of(), null, "feedback");
        assertThat(model.reply(prompt).feedback().points().getFirst().type()).isEqualTo("ask");
        assertThat(request.get().path("model").asString()).isEqualTo("test-draft-model");
        assertThat(request.get().at("/reasoning/effort").asString()).isEqualTo("high");
        assertThat(developer(request.get())).contains("previousFeedback", "baseText", "면접", "keep")
                .doesNotContain("한 단어만", "changes", "수정안을 만들지 않는다");
        assertRevisionGuide(request.get());
        assertThat(request.get().at("/text/format/schema/properties/points/type").asString()).isEqualTo("array");
        model.reply(new ChatPrompt(1L, "chat", prompt.materials(), "점검", List.of(), "gpt-6.2-sol", "feedback"));
        assertThat(request.get().path("model").asString()).isEqualTo("gpt-6.2-sol");
    }

    @Test
    @DisplayName("OpenAI 지시문에 안내문 원문을 순서대로 넣고 작업별 규칙과 스키마를 유지한다")
    void keepsInstructionsAndSchemas() throws Exception {
        var model = startModel(200, modelResponse("""
                {"reply":"","candidate":"","changes":[],"points":[],"checks":[],"experienceCandidates":[]}
                """));
        String materials = "{\"baseText\":\"공고와 경험\"}";
        String feedbackMaterials = "{\"baseText\":\"공고와 경험\",\"previousFeedback\":[]}";
        var prompts = new java.util.LinkedHashMap<String, ChatPrompt>();
        prompts.put("draft", new ChatPrompt(1L, "draft", materials, "초안", List.of()));
        prompts.put("experience", new ChatPrompt(1L, "experience", "{}", "정리", List.of()));
        prompts.put("extract", new ChatPrompt(1L, "chat", materials, "추출", List.of(), null, "extract"));
        prompts.put("proofread", new ChatPrompt(1L, "chat", materials, "검사", List.of(), null, "proofread"));
        prompts.put("feedback", new ChatPrompt(1L, "chat", feedbackMaterials, "피드백", List.of(), null, "feedback"));
        prompts.put("answer", new ChatPrompt(1L, "chat", materials, "답변", List.of(), null, "answer"));
        prompts.put("chat", new ChatPrompt(1L, "chat", materials, "다듬어 줘", List.of()));
        var expected = Map.of(
                "draft", "12338ebb3cfacb49ff35ad37f2d8072fdadeb4b3f3bf554e8fff2e7bd238cc82",
                "experience", "ad8709f8a942e1291d34490a94ca371996beae09620f096b5197b98f0ed09ab5",
                "extract", "447423be54adb528ccd9e66dd16c9241053f1eecbdbbaed0fe77622d148df082",
                "proofread", "e13d973f78f3ba8d471a5f2c079ddffa082f1fbbc3cfa21d02f67c6b622e5abc",
                "feedback", "e96b9d663afb98a830cb0e9007844e478fc69596aa56a966bcf0f81c4aadac33",
                "answer", "e7905e8d7fd1cda3a366c7dbb050d3caed3dc77f924607765796f03f49066a96",
                "chat", "a4b14ce7b0e9b2f01b4c7cc6c6aacf13391755554b1628eebbccae7b18092ac5");
        var actual = new java.util.LinkedHashMap<String, String>();
        for (var entry : prompts.entrySet()) {
            model.reply(entry.getValue());
            // 별도로 개정하는 안내문은 현재 원문 전체가 들어간 자리를 파일 이름으로 고정한다.
            String text = developer(request.get());
            if (List.of("draft", "chat", "feedback", "answer").contains(entry.getKey())) {
                assertThat(text).contains("insight.strategy", "사용자가 선택한 경험");
                assertThat(text).contains("가운뎃점(·)으로 단어를 나열하는 표현을 피합니다",
                        "쉼표는 의미를 구분하는 데 필요한 경우에만", "문장이 길어지면 자연스럽게 나눕니다");
            } else {
                assertThat(text).doesNotContain("insight.strategy", "가운뎃점(·)");
            }
            for (String guide : List.of("essay-guide", "writing-revision", "writing-feedback")) {
                try (var stream = getClass().getResourceAsStream("/prompts/" + guide + ".md")) {
                    text = text.replace(new String(stream.readAllBytes(), StandardCharsets.UTF_8), "[" + guide + "]");
                }
            }
            text += json.writeValueAsString(request.get().at("/text/format/schema"));
            actual.put(entry.getKey(), HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))));
        }
        assertThat(actual).isEqualTo(expected);
    }

    @Test
    @DisplayName("맞춤법 검사는 루나를 기본으로 쓰고 별도 교정 지시를 보낸다")
    void separatesProofreading() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"고쳤어요","candidate":"했습니다.","experienceCandidates":[]}
                """));
        model.reply(new ChatPrompt(1L, "chat", "본문", "검사", List.of(), null, "proofread"));
        assertThat(request.get().path("model").asString()).isEqualTo("gpt-6-luna");
        assertThat(request.get().at("/reasoning/effort").asString()).isEqualTo("medium");
        assertThat(developer(request.get())).contains("맞춤법", "띄어쓰기", "고유명사")
                .doesNotContain("자기소개서 작성과 첨삭 원칙", "피드백 및 첨삭 원칙", "STAR", "되묻");
    }

    @Test
    @DisplayName("경험 추출은 본문을 고치거나 되묻지 않고 근거가 있을 때만 후보를 요청한다")
    void extractsExperienceWithoutRevision() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"확인된 경험이 없어요.","candidate":"","experienceCandidates":[]}
                """));
        var prompt = new ChatPrompt(1L, "chat", PROMPT.materials(), "경험 추출", List.of(), null, "extract");
        var result = model.reply(prompt);
        assertThat(result.candidate()).isEmpty();
        assertThat(result.candidates()).isEmpty();
        var sent = request.get();
        assertThat(developer(sent)).contains("현재 본문", "사용자의 정정", "근거가 없으면", "experienceCandidates")
                .doesNotContain("자기소개서 작성과 첨삭 원칙", "되묻", "수정 이유");
        assertThat(sent.at("/text/format/schema/properties/experienceCandidates/type").asString()).isEqualTo("array");
        assertThat(sent.path("model").asString()).isEqualTo("test-model");
    }

    @ParameterizedTest
    @ValueSource(strings = {"title", "resolved", "missing"})
    @DisplayName("피드백의 문자열과 개선 여부가 잘못된 형식이거나 빠지면 형식을 자동 변환하지 않고 거절한다")
    void rejectsMalformedFeedbackFields(String field) throws IOException {
        String answer = """
                {"reply":"검토","points":[{"type":"keep","title":"장점","quote":"없는 말",
                "reason":"구체적이에요.","question":"","suggestion":""}],"checks":[{"title":"역할","resolved":true}]}
                """;
        answer = switch (field) {
            case "title" -> answer.replace("\"장점\"", "123");
            case "resolved" -> answer.replace("true", "\"true\"");
            default -> answer.replace(",\"resolved\":true", "");
        };
        var model = startModel(200, modelResponse(answer));
        var prompt = new ChatPrompt(1L, "chat", PROMPT.materials(), "피드백", List.of(), null, "feedback");
        assertThatThrownBy(() -> model.reply(prompt)).isInstanceOfSatisfying(CustomException.class,
                error -> assertThat(error.getErrorCode()).isEqualTo(ChatErrorCode.WRITING_CHAT_FAILED));
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = "answer")
    @DisplayName("일반 첨삭과 답변 반영은 원문에서 찾은 구절만 바꾸고 비교용 본문의 공백과 나머지 문단을 지킨다")
    void appliesEditsToOriginal(String action) throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"해명을 덜어냈어요.","changes":[
                  {"original":" 혼자 한 일은 아니었습니다.","replacement":""},
                  {"original":"행사를","replacement":"동료들과 행사를"}
                ],"experienceCandidates":[]}
                """));
        String body = "  행사를 준비했습니다. 혼자 한 일은 아니었습니다.\n\n다음 문단입니다.  ";
        var prompt = new ChatPrompt(1L, "chat", json.writeValueAsString(Map.of("baseText", body)),
                "굳이 해명하지 마", List.of(), null, action);
        var result = model.reply(prompt);
        assertThat(result.candidate()).isEqualTo("  동료들과 행사를 준비했습니다.\n\n다음 문단입니다.  ");
        var format = request.get().at("/text/format/schema");
        assertThat(format.path("required")).extracting(JsonNode::asString).containsExactlyInAnyOrder("reply", "changes", "experienceCandidates");
        assertThat(format.path("properties").has("candidate")).isFalse();
        assertThat(format.at("/properties/changes/items/required")).extracting(JsonNode::asString)
                .containsExactlyInAnyOrder("original", "replacement");
        assertRevisionGuide(request.get());
        assertThat(developer(request.get())).contains("한 단어만", "changes", "original", "replacement")
                .doesNotContain("previousFeedback", "keep만");
        assertThat(request.get().path("model").asString()).isEqualTo("test-model");
        assertThat(request.get().at("/reasoning/effort").asString()).isEqualTo("medium");
    }

    @ParameterizedTest
    @ValueSource(strings = {"없는 말", "공고", "공고와 경험", "경험", "새로운", ""})
    @DisplayName("다른 구절을 먼저 바꿔도 없거나 겹치거나 여러 곳인 원문을 포함한 수정안은 통째로 버리고 설명 글만 남긴다")
    void rejectsAmbiguousEdits(String original) throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"수정","changes":[{"original":"공고와","replacement":"새로운"},
                {"original":"%s","replacement":"수정"}],"experienceCandidates":[
                  {"key":"","category":"experience","title":"경험","organization":"","period":"",
                   "situation":"","task":"","action":"","result":"","content":""}]}
                """.formatted(original)));
        var prompt = new ChatPrompt(1L, "chat", "{\"baseText\":\"공고와 경험, 다른 경험\"}", "수정", List.of());
        var reply = model.reply(prompt);
        assertThat(reply.reply()).isEqualTo("수정");
        assertThat(reply.candidate()).isEmpty();
        assertThat(reply.candidates()).isEmpty();
        assertThat(reply.partial()).isTrue();
    }

    @ParameterizedTest(name = "형식 오류 {index}")
    @MethodSource("malformedChanges")
    @DisplayName("수정안 형식이 깨졌거나 적용 결과가 비거나 10만 자를 넘으면 설명이 있어도 거절한다")
    void rejectsMalformedEdits(Object changes) throws IOException {
        var answer = json.writeValueAsString(Map.of("reply", "수정", "changes", changes, "experienceCandidates", List.of()));
        assertError(startModel(200, modelResponse(answer)), ChatErrorCode.WRITING_CHAT_FAILED);
    }

    private static Stream<Object> malformedChanges() {
        return Stream.of(
                Map.of(),
                List.of(Map.of("original", 1, "replacement", "수정")),
                List.of(Map.of("original", "공고", "replacement", false)),
                List.of(Map.of("original", "공\0고", "replacement", "수정")),
                List.of(Map.of("original", "공고", "replacement", "수\0정")),
                List.of(Map.of("original", "공고와 경험", "replacement", " ")),
                List.of(Map.of("original", "공고와 경험", "replacement", "가".repeat(100_001))),
                List.of(Map.of("original", "없는 말", "replacement", "수정"), Map.of("original", "경험")));
    }

    @Test
    @DisplayName("본문과 맞지 않는 수정안에 설명 글도 없으면 형식 오류로 거절한다")
    void rejectsBrokenEditsWithoutExplanation() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"","changes":[{"original":"없는 말","replacement":"수정"}],"experienceCandidates":[]}
                """));
        var prompt = new ChatPrompt(1L, "chat", "{\"baseText\":\"공고와 경험\"}", "수정", List.of());
        assertThatThrownBy(() -> model.reply(prompt)).isInstanceOfSatisfying(CustomException.class,
                error -> assertThat(error.getErrorCode()).isEqualTo(ChatErrorCode.WRITING_CHAT_FAILED));
    }

    @Test
    @DisplayName("빈 본문에 처음 제안하는 문장은 그대로 비교할 수 있다")
    void firstEditOnEmptyBody() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"첫 문장이에요.","changes":[{"original":"","replacement":"행사를 기획했습니다."}],"experienceCandidates":[]}
                """));
        assertThat(model.reply(new ChatPrompt(1L, "chat", "{\"baseText\":\"\"}", "첫 문장을 써줘", List.of())).candidate())
                .isEqualTo("행사를 기획했습니다.");
    }

    @Test
    @DisplayName("초안은 초안 모델로 보내고 고정 지시를 첫 developer 메시지에 담아 캐시되게 한다")
    void sendsInstructionsAndReadsDraft() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"","candidate":" 지원서 초안입니다. ","experienceCandidates":[]}
                """));
        var draft = new ChatPrompt(1L, "draft", PROMPT.materials(), PROMPT.request(), PROMPT.history());

        assertThat(model.reply(draft).candidate()).isEqualTo("지원서 초안입니다.");
        var sent = request.get();
        assertThat(sent.path("model").asString()).isEqualTo("test-draft-model");
        assertThat(sent.path("store").asBoolean()).isFalse();
        assertThat(sent.has("instructions")).isFalse();
        assertThat(sent.path("input").get(0).path("role").asString()).isEqualTo("developer");
        assertThat(sent.path("input").get(1).path("content").asString()).isEqualTo("이전 대화");
        assertThat(sent.path("input").get(2).path("content").asString()).contains("공고와 경험", "다듬어 줘");
        assertThat(developer(sent)).contains("문항에 대한 답을 가장 잘 뒷받침하는 경험", "모두 넣을 필요는 없다", "부족한 점")
                .doesNotContain("문항에 가장 잘 답하는 경험", "빈 STAR", "되묻", "같은 제목");
        assertThat(developer(sent)).doesNotContain("연락처");
        assertThat(developer(sent)).contains("draftMinChars", "95%", "초과해도");
        assertThat(developer(sent))
                .contains("초안에서는", "~하는 데 그치지 않고", "~에 머무르지 않고", "상투적인 대비 표현을 쓰지 않습니다",
                        "자료에 없는 행동을 덧붙이지 않습니다")
                .containsOnlyOnce("단순히 ~하는 것을 넘어")
                .doesNotContain("직무와 맞닿아 있습니다", "직무에 적합하다고 생각합니다", "이 경험을 바탕으로");
        assertThat(developer(sent)).doesNotContain("피드백 및 첨삭 원칙");
        assertWritingPriority(sent);
        assertThat(developer(sent))
                .contains("자기소개서 작성과 첨삭 원칙", "settings.writingStyle", "약 60%", "선택한 경험으로 제한");
        assertThat(sent.path("reasoning").path("effort").asString()).isEqualTo("high");
        assertThat(sent.path("max_output_tokens").asInt()).isEqualTo(8_000);
        var format = sent.path("text").path("format");
        assertThat(format.path("strict").asBoolean()).isTrue();
        var item = format.path("schema").path("properties").path("experienceCandidates").path("items");
        assertThat(item.path("required")).extracting(JsonNode::asString)
                .containsExactlyInAnyOrder("key", "category", "title", "organization", "period",
                        "situation", "task", "action", "result", "content");
        assertThat(item.path("properties").path("result").path("type").asString()).isEqualTo("string");
    }

    @Test
    @DisplayName("일반 문항 대화에서 조언만 하면 수정안 없이 답변을 보낸다")
    void sendsAdviceWithoutEdits() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"좋아요.","changes":[],"experienceCandidates":[]}
                """));

        assertThat(model.reply(PROMPT).candidate()).isEmpty();
        assertRevisionGuide(request.get());
        assertThat(request.get().path("model").asString()).isEqualTo("test-model");
        assertThat(developer(request.get()))
                .startsWith("JaNovel에서").contains("자기소개서 작성과 첨삭 원칙").doesNotContain("선택한 경험으로 제한");
    }

    @Test
    @DisplayName("문체 선호와 충돌하는 이전 요구와 현재 요청을 구분해 작성 우선순위와 함께 보낸다")
    void sendsWritingPreferencesAndUserRequests() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"네.","changes":[],"experienceCandidates":[]}
                """));
        var materials = json.writeValueAsString(Map.of("baseText", "행사를 준비했습니다.",
                "settings", Map.of("targetRole", "마케팅", "writingStyle", "한 문장으로 간결하게")));
        var previous = new Turn("user", "두 문장으로 써 줘");
        var prompt = new ChatPrompt(1L, "chat", materials, "이번에는 세 문장으로 자세히 써 줘", List.of(previous));

        model.reply(prompt);

        var sent = request.get();
        assertWritingPriority(sent);
        assertThat(sent.at("/input/1/role").asString()).isEqualTo("user");
        assertThat(sent.at("/input/1/content").asString()).isEqualTo(previous.text());
        assertThat(sent.at("/input/2/content").asString()).contains(materials).endsWith(prompt.request());
    }

    @Test
    @DisplayName("경험 정리 대화에는 자소서 지침을 붙이지 않고 기본 모델을 쓴다")
    void skipsEssayGuideForExperience() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"좋아요.","candidate":"","experienceCandidates":[]}
                """));
        model.reply(new ChatPrompt(1L, "experience", PROMPT.materials(), PROMPT.request(), PROMPT.history()));
        assertThat(request.get().path("model").asString()).isEqualTo("test-model");
        assertThat(developer(request.get()))
                .contains("경험 정리 대화", "한두 가지", "없는 수치", "바로 정리", "같은 제목", "STAR")
                .doesNotContain("자기소개서 작성과 첨삭 원칙", "빈 STAR", "글자 수 제한");
    }

    @Test
    @DisplayName("후보 하나가 잘못되어도 정상 후보와 답변을 읽는다")
    void skipsMalformedCandidate() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"경험을 정리했어요.","changes":[],"experienceCandidates":[false,
                  {"key":"","category":"experience","title":"형식 오류","organization":"","period":"",
                   "situation":"","task":"","action":"","result":123,"content":""},
                  {"key":"","category":"experience","title":"장애 대응","organization":"","period":"",
                   "situation":"","task":"","action":"","result":"7건에서 0건","content":""}]}
                """));

        var reply = model.reply(PROMPT);

        assertThat(reply.reply()).isEqualTo("경험을 정리했어요.");
        assertThat(reply.candidates()).singleElement()
                .satisfies(candidate -> assertThat(candidate.result()).isEqualTo("7건에서 0건"));
    }

    @Test
    @DisplayName("모델 응답 형식이 틀리면 502 오류를 돌려준다")
    void rejectsMalformedReply() throws IOException {
        assertError(startModel(200, modelResponse("{\"reply\":false}")), ChatErrorCode.WRITING_CHAT_FAILED);
    }

    @Test
    @DisplayName("모델 연결에 실패하면 503 오류를 돌려준다")
    void reportsUnavailable() throws IOException {
        assertError(startModel(500, "{}"), ChatErrorCode.WRITING_CHAT_UNAVAILABLE);
    }

    @Test
    @DisplayName("시간 초과와 형식 오류는 사용자가 다시 보내면 된다고 안내한다")
    void explainsRetryableFailures() {
        assertThat(ChatErrorCode.WRITING_CHAT_TIMEOUT.getMessage()).isEqualTo("답변이 너무 오래 걸려 멈췄어요. 다시 보내 주세요.");
        assertThat(ChatErrorCode.WRITING_CHAT_FAILED.getMessage()).isEqualTo("AI가 답을 제대로 만들지 못했어요. 다시 보내 주세요.");
    }

    @Test
    @DisplayName("OpenAI가 429로 거절하면 AI_BUSY를 돌려준다")
    void reportsBusy() throws IOException {
        assertError(startModel(429, "{\"error\":{\"code\":\"rate_limit_exceeded\",\"type\":\"requests\"}}"),
                ChatErrorCode.AI_BUSY);
    }

    @Test
    @DisplayName("OpenAI 크레딧이나 예산이 소진된 429는 사용자 많음이 아니라 연결 불가로 돌려준다")
    void reportsExhaustedQuotaAsUnavailable() throws IOException {
        assertError(startModel(429, "{\"error\":{\"code\":\"insufficient_quota\",\"type\":\"insufficient_quota\"}}"),
                ChatErrorCode.WRITING_CHAT_UNAVAILABLE);
    }

    @Test
    @DisplayName("모델에서 받은 시간 초과는 504 오류로 돌려준다")
    void reportsTimeout() throws IOException {
        assertError(startModel(408, "{}"), ChatErrorCode.WRITING_CHAT_TIMEOUT);
    }

    @Test
    @DisplayName("경험 정리에서 답변 본문이 비어 있어도 후보 카드만 있으면 읽는다")
    void readsExperienceCandidateWithoutText() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"","candidate":"","experienceCandidates":[
                  {"key":"","category":"skill","title":"자바","organization":"","period":"",
                   "situation":"","task":"","action":"","result":"","content":"개발"}]}
                """));
        var prompt = new ChatPrompt(1L, "experience", "{}", "정리", List.of());
        assertThat(model.reply(prompt).candidates()).singleElement()
                .satisfies(card -> assertThat(card.title()).isEqualTo("자바"));
    }

    @Test
    @DisplayName("앞 메시지의 답 형식이 잘못되면 다음 메시지의 정상 답을 읽는다")
    void skipsIncompleteMessage() throws IOException {
        var bad = json.readTree(modelResponse("{}")).path("output").get(0);
        var good = json.readTree(modelResponse("""
                {"reply":"확인","changes":[],"experienceCandidates":[]}
                """)).path("output").get(0);
        var model = startModel(200, json.writeValueAsString(Map.of("status", "completed", "output", List.of(bad, good))));
        assertThat(model.reply(PROMPT).reply()).isEqualTo("확인");
    }

    private String modelResponse(String answer) {
        return json.writeValueAsString(Map.of("status", "completed", "output", List.of(
                Map.of("type", "message", "content", List.of(Map.of("type", "output_text", "text", answer))))));
    }

    private OpenAiChatModel startModel(int status, String body) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/responses", exchange -> {
            try (exchange) {
                request.set(json.readTree(exchange.getRequestBody().readAllBytes()));
                var response = body.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(status, response.length);
                exchange.getResponseBody().write(response);
            }
        });
        server.start();
        return new OpenAiChatModel(json, URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/responses"),
                "test-key", "test-model", "test-draft-model", new OpenAiResponses(json, mock(OpenAiUsageRecorder.class)));
    }

    private static void assertWritingPriority(JsonNode sent) {
        assertThat(developer(sent)).containsSubsequence("## 우선순위", "1. 사실관계", "2. 이번 요청",
                "3. 이전 대화", "요구와 정정", "4. 개인 설정", "settings.targetRole", "settings.writingStyle",
                "5. JaNovel 기본 작성·첨삭 원칙", "직무와 경험에 맞을 때만");
        assertThat(developer(sent)).contains("두괄식", "글자 수 제한", "비교 기준")
                .containsSubsequence("계획", "시도", "실행")
                .doesNotContain("개발 경험을 다룰 때", "PoC", "코드 리뷰", "빈 STAR", "한두 가지를 묻는다");
    }

    private static void assertRevisionGuide(JsonNode sent) {
        assertWritingPriority(sent);
        assertThat(developer(sent)).contains("피드백 및 첨삭 원칙", "불필요한 해명", "직전 수정안", "표현과 줄바꿈")
                .containsSubsequence("첨삭에서는 '~하는 데 그치지 않고'", "~에 머무르지 않고", "단순히 ~하는 것을 넘어",
                        "문맥상 자연스러울 때만 쓰고 반복하지 않는다")
                .containsOnlyOnce("판단이 달라질 때만")
                .doesNotContain("소재나 요청이 문항과 어긋나면", "수정된 전체 글을 요청하지 않은 일반 대화");
    }

    private static String developer(JsonNode sent) {
        return sent.path("input").get(0).path("content").asString();
    }

    private static void assertError(OpenAiChatModel model, ChatErrorCode expected) {
        assertThatThrownBy(() -> model.reply(PROMPT)).isInstanceOfSatisfying(CustomException.class,
                error -> assertThat(error.getErrorCode()).isEqualTo(expected));
    }
}
