package com.janovel.domain.chat.client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.ai.OpenAiResponses;
import com.janovel.global.exception.CustomException;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import tools.jackson.databind.json.JsonMapper;

class ChatModelConfigurationTests {

    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withBean(JsonMapper.class, () -> JsonMapper.builder().build())
            .withBean(OpenAiResponses.class, () -> org.mockito.Mockito.mock(OpenAiResponses.class))
            .withUserConfiguration(ChatModelConfiguration.class);

    @Test
    @DisplayName("local에서도 키가 있으면 OpenAI 모델을 우선한다")
    void prefersOpenAiWhenConfigured() {
        context.withInitializer(application -> application.getEnvironment().setActiveProfiles("local"))
                .withPropertyValues("OPENAI_API_KEY=test-key")
                .run(application -> assertThat(application.getBean(ChatModel.class)).isInstanceOf(OpenAiChatModel.class));
    }

    @Test
    @DisplayName("키가 비어 있고 local이면 예시 응답을 쓴다")
    void selectsPreviewInLocal() {
        context.withInitializer(application -> application.getEnvironment().setActiveProfiles("local"))
                .withPropertyValues("OPENAI_API_KEY=")
                .run(application -> assertThat(application.getBean(ChatModel.class).responder()).isEqualTo("preview"));
    }

    @Test
    @DisplayName("키가 없고 local이 아니면 503 오류를 돌려준다")
    void rejectsUnconfiguredNonLocalChat() {
        context.withPropertyValues("OPENAI_API_KEY=").run(application -> {
            var model = application.getBean(ChatModel.class);
            assertThatThrownBy(() -> model.reply(new ChatPrompt(1L, "chat", "{}", "요청", List.of())))
                    .isInstanceOfSatisfying(CustomException.class,
                            error -> assertThat(error.getErrorCode()).isEqualTo(ChatErrorCode.WRITING_CHAT_UNAVAILABLE));
        });
    }
}
