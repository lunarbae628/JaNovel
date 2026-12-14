package com.janovel.domain.chat.client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class OpenAiChatModelTests {

    private static final ChatPrompt PROMPT = new ChatPrompt("chat", "공고와 경험", "다듬어 줘",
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
    @DisplayName("되묻기 지시와 strict 후보 스키마를 보내고 모델의 초안을 읽는다")
    void sendsInstructionsAndReadsDraft() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"","candidate":" 지원서 초안입니다. ","experienceCandidates":[]}
                """));
        var draft = new ChatPrompt("draft", PROMPT.materials(), PROMPT.request(), PROMPT.history());

        assertThat(model.reply(draft).candidate()).isEqualTo("지원서 초안입니다.");
        var sent = request.get();
        assertThat(sent.path("model").asString()).isEqualTo("test-model");
        assertThat(sent.path("store").asBoolean()).isFalse();
        assertThat(sent.path("input").get(0).path("content").asString()).isEqualTo("이전 대화");
        assertThat(sent.path("input").get(1).path("content").asString()).contains("공고와 경험", "다듬어 줘");
        assertThat(sent.path("instructions").asString()).contains("STAR", "되묻", "하위 질문", "최대 두 가지", "같은 제목");
        assertThat(sent.path("instructions").asString()).doesNotContain("연락처");
        assertThat(sent.path("instructions").asString())
                .contains("자기소개서 작성과 첨삭 원칙", "settings.writingStyle", "약 60%", "선택한 경험으로 제한");
        var format = sent.path("text").path("format");
        assertThat(format.path("strict").asBoolean()).isTrue();
        var item = format.path("schema").path("properties").path("experienceCandidates").path("items");
        assertThat(item.path("required")).extracting(JsonNode::asString)
                .containsExactlyInAnyOrder("key", "category", "title", "organization", "period",
                        "situation", "task", "action", "result", "content");
        assertThat(item.path("properties").path("result").path("type").asString()).isEqualTo("string");
    }

    @Test
    @DisplayName("문항 대화에는 자소서 원칙을 붙이고 경험 정리 대화에는 붙이지 않는다")
    void sendsEssayGuideOnlyForEssayRequests() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"좋아요.","candidate":"","experienceCandidates":[]}
                """));

        model.reply(PROMPT);
        assertThat(request.get().path("instructions").asString())
                .contains("자기소개서 작성과 첨삭 원칙", "첨삭 원칙").doesNotContain("선택한 경험으로 제한");

        model.reply(new ChatPrompt("experience", PROMPT.materials(), PROMPT.request(), PROMPT.history()));
        assertThat(request.get().path("instructions").asString())
                .contains("경험 정리 대화").doesNotContain("자기소개서 작성과 첨삭 원칙");
    }

    @Test
    @DisplayName("후보 하나가 잘못되어도 정상 후보와 답변을 읽는다")
    void skipsMalformedCandidate() throws IOException {
        var model = startModel(200, modelResponse("""
                {"reply":"경험을 정리했어요.","candidate":"","experienceCandidates":[false,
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
        var prompt = new ChatPrompt("experience", "{}", "정리", List.of());
        assertThat(model.reply(prompt).candidates()).singleElement()
                .satisfies(card -> assertThat(card.title()).isEqualTo("자바"));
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
                "test-key", "test-model");
    }

    private static void assertError(OpenAiChatModel model, ChatErrorCode expected) {
        assertThatThrownBy(() -> model.reply(PROMPT)).isInstanceOfSatisfying(CustomException.class,
                error -> assertThat(error.getErrorCode()).isEqualTo(expected));
    }
}
