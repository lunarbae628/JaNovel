package com.janovel.domain.chat.client;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class PreviewChatModelTests {

    private final PreviewChatModel model = new PreviewChatModel(JsonMapper.builder().build());

    @Test
    @DisplayName("로컬 경험 추출은 수치 없는 본문도 저장 전 후보로 보여 주고 수정안은 만들지 않는다")
    void extractsWithoutEditing() {
        var prompt = new ChatPrompt(1L, "chat", "{\"baseText\":\"동아리 홍보를 맡았습니다.\"}",
                "경험 추출", List.of(), null, "extract");
        var reply = model.reply(prompt);
        assertThat(reply.candidate()).isEmpty();
        assertThat(reply.feedback()).isNull();
        assertThat(reply.candidates()).singleElement()
                .satisfies(item -> assertThat(item.action()).isEqualTo("동아리 홍보를 맡았습니다."));
    }

    @Test
    @DisplayName("로컬 피드백은 본문을 인용하고 지난 항목과 추가 답변을 구분한다")
    void reviewsWithoutProvider() {
        String materials = """
                {"baseText":"장애에 대응했습니다.","previousText":"장애에 대응했습니다.",
                 "previousFeedback":[{"title":"내 역할","quote":"장애에 대응했습니다."}]}
                """;
        var review = model.reply(new ChatPrompt(1L, "chat", materials, "피드백", List.of(), null, "feedback"));
        assertThat(review.feedback().hasValidContent(List.of("내 역할"))).isTrue();
        assertThat(review.feedback().quotesMatch("장애에 대응했습니다.")).isTrue();
        assertThat(review.feedback().checks().getFirst().resolved()).isFalse();
        var answer = model.reply(new ChatPrompt(1L, "chat", materials, "질문: 무엇을 맡았나요?\n답변: 원인을 찾았습니다.",
                List.of(), null, "answer"));
        assertThat(answer.candidate()).contains("원인을 찾았습니다.").doesNotContain("무엇을 맡았나요");
        var proof = model.reply(new ChatPrompt(1L, "chat", materials, "검사", List.of(), null, "proofread"));
        assertThat(proof.candidate()).isEmpty();
    }

    @Test
    @DisplayName("로컬 피드백은 첫 줄이 반복돼도 한 곳만 가리키는 구절을 인용한다")
    void quotesUniquePassage() {
        var prompt = new ChatPrompt(1L, "chat", "{\"baseText\":\"검증\\n검증\"}", "피드백", List.of(), null, "feedback");
        var feedback = model.reply(prompt).feedback();
        assertThat(feedback.hasValidContent(List.of())).isTrue();
        assertThat(feedback.quotesMatch("검증\n검증")).isTrue();
    }

    @Test
    @DisplayName("정리할 경험에 수치가 없으면 결과를 되묻는다")
    void asksForResult() {
        var reply = model.reply(new ChatPrompt(1L, "experience", "{}", "결제 오류를 줄였다", List.of()));

        assertThat(reply.reply()).contains("수치");
        assertThat(reply.candidates()).isEmpty();
        assertThat(reply.candidate()).isEmpty();
    }

    @Test
    @DisplayName("수치가 있는 경험 문장을 후보 결과로 담는다")
    void suggestsResult() {
        var reply = model.reply(new ChatPrompt(1L, "experience", "{}", "p95를 820ms에서 140ms로 줄였다", List.of()));

        assertThat(reply.candidates()).singleElement()
                .satisfies(candidate -> assertThat(candidate.result()).isEqualTo("p95를 820ms에서 140ms로 줄였다"));
    }

    @Test
    @DisplayName("저장된 경험과 제목이 같으면 다시 후보로 내지 않는다")
    void skipsStoredTitle() {
        var reply = model.reply(new ChatPrompt(1L, "experience", """
                {"storedExperienceTitles":[{"category":"project","title":"결제 오류를 7건에서 0건으로 줄였다"}]}
                """, "결제 오류를 7건에서 0건으로 줄였다", List.of()));

        assertThat(reply.candidates()).isEmpty();
        assertThat(reply.reply()).contains("이미");
    }

    @Test
    @DisplayName("작성 대화에서도 경험을 되묻고 후속 답의 수치를 결과로 담는다")
    void followsUpInWritingChat() {
        var first = model.reply(new ChatPrompt(1L, "chat", "{}", "작년에 결제 오류를 줄였다", List.of()));
        assertThat(first.reply()).contains("수치");
        assertThat(first.candidates()).isEmpty();

        var second = model.reply(new ChatPrompt(1L, "chat", "{}", "7건에서 0건으로 줄였어",
                List.of(new Turn("user", "작년에 결제 오류를 줄였다"), new Turn("assistant", first.reply()))));
        assertThat(second.candidates()).singleElement().satisfies(candidate -> {
            assertThat(candidate.title()).contains("결제 오류");
            assertThat(candidate.result()).isEqualTo("7건에서 0건으로 줄였어");
        });
    }

    @Test
    @DisplayName("예시 초안은 선택한 경험의 상황과 행동, 결과를 조합한다")
    void buildsDraftFromSelectedExperiences() {
        var prompt = new ChatPrompt(1L, "draft", """
                {"experiences":[{"title":"중복 배정 해결","situation":"같은 물품이 중복 배정됐어요.",
                  "action":"조건부 UPDATE로 처리했어요.","result":"7건에서 0건"},
                  {"title":"SQLD"},{"title":"기술","content":"Java, Spring Boot."}]}
                """, "초안을 써 주세요", List.of());

        assertThat(model.reply(prompt).candidate()).isEqualTo(
                "중복 배정 해결 경험입니다. 같은 물품이 중복 배정됐어요. 조건부 UPDATE로 처리했어요. 7건에서 0건\nSQLD\nJava, Spring Boot.");
    }

    @Test
    @DisplayName("예시 수정안은 작성 중인 글의 표현을 다듬는다")
    void revisesBaseText() {
        var prompt = new ChatPrompt(1L, "chat", """
                {"baseText":"그래서 지원했습니다. 장애 대응에 기여하고 싶습니다."}
                """, "다듬어 줘", List.of());

        assertThat(model.reply(prompt).candidate()).isEqualTo("지원했습니다. 장애 대응에 기여하겠습니다.");
    }
}
