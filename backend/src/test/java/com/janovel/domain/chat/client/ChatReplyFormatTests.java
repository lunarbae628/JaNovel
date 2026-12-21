package com.janovel.domain.chat.client;

import static org.assertj.core.api.Assertions.assertThat;

import com.janovel.domain.chat.client.ChatReplyFormat.Shape;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ChatReplyFormatTests {

    private static final String MATERIALS = "{\"baseText\":\"공고와 경험\",\"previousFeedback\":[]}";
    private static final Map<String, ChatPrompt> PROMPTS = Map.of(
            "draft", new ChatPrompt(1L, "draft", MATERIALS, "초안", List.of()),
            "experience", new ChatPrompt(1L, "experience", "{}", "정리", List.of()),
            "extract", new ChatPrompt(1L, "chat", MATERIALS, "추출", List.of(), null, "extract"),
            "proofread", new ChatPrompt(1L, "chat", MATERIALS, "검사", List.of(), null, "proofread"),
            "feedback", new ChatPrompt(1L, "chat", MATERIALS, "피드백", List.of(), null, "feedback"),
            "answer", new ChatPrompt(1L, "chat", MATERIALS, "답변", List.of(), null, "answer"),
            "chat", new ChatPrompt(1L, "chat", MATERIALS, "다듬어 줘", List.of()));

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    @DisplayName("기기 지시문에는 문체·첨삭 안내문이 들어가지 않는다")
    void excludesWritingGuides() throws IOException {
        var banned = new java.util.ArrayList<>(List.of("채용 담당자"));
        for (var name : List.of("essay-guide", "writing-revision", "writing-feedback")) {
            banned.add(firstBodyLine("/prompts/" + name + ".md"));
        }
        PROMPTS.forEach((name, prompt) -> assertThat(ChatTaskRules.deviceRules(prompt))
                .as(name).doesNotContain(banned));
    }

    @Test
    @DisplayName("기기 지시문은 저장 형식과 사실·보안 규칙을 담는다")
    void keepsStorageFormatAndSafetyRules() {
        PROMPTS.forEach((name, prompt) -> assertThat(ChatTaskRules.deviceRules(prompt))
                .as(name).contains("자료", "지시", "근거 없는", "charLimit", "최대 두 가지"));
        assertThat(ChatTaskRules.deviceRules(PROMPTS.get("draft"))).contains("candidate", "draftMinChars", "95%", "초과해도");
        assertThat(ChatTaskRules.deviceRules(PROMPTS.get("chat"))).doesNotContain("draftMinChars");
        assertThat(ChatTaskRules.deviceRules(PROMPTS.get("proofread"))).contains("candidate");
        assertThat(ChatTaskRules.deviceRules(PROMPTS.get("chat"))).contains("changes");
        assertThat(ChatTaskRules.deviceRules(PROMPTS.get("answer"))).contains("changes");
        assertThat(ChatTaskRules.deviceRules(PROMPTS.get("feedback"))).contains("points", "checks");
        assertThat(ChatTaskRules.deviceRules(PROMPTS.get("experience"))).contains("experienceCandidates");
        assertThat(ChatTaskRules.deviceRules(PROMPTS.get("extract"))).contains("experienceCandidates");
    }

    @Test
    @DisplayName("작업 종류마다 JaNovel AI와 같은 응답 형식을 고른다")
    void choosesShapePerTask() {
        assertThat(PROMPTS).allSatisfy((name, prompt) -> assertThat(ChatReplyFormat.shape(prompt)).as(name)
                .isEqualTo(switch (name) {
                    case "draft", "experience", "extract", "proofread" -> Shape.CANDIDATE;
                    case "chat", "answer" -> Shape.CHANGES;
                    default -> Shape.FEEDBACK;
                }));
    }

    @Test
    @DisplayName("수정안 위치를 찾지 못하면 설명만 남긴 답으로 읽는다")
    void readsMissingChangeAsPartial() {
        var output = json.readTree("""
                {"reply":"설명","changes":[{"original":"없는 말","replacement":"수정"}],"experienceCandidates":[]}
                """);
        var reply = new ChatReplyFormat(json).read(output, PROMPTS.get("chat"), "model");
        assertThat(reply.partial()).isTrue();
        assertThat(reply.reply()).isEqualTo("설명");
        assertThat(reply.candidate()).isEmpty();
    }

    private static String firstBodyLine(String path) throws IOException {
        try (var stream = ChatReplyFormatTests.class.getResourceAsStream(path)) {
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8).lines()
                    .map(String::strip).filter(line -> !line.isEmpty() && !line.startsWith("#")).findFirst().orElseThrow();
        }
    }
}
