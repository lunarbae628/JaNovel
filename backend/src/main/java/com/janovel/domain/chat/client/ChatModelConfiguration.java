package com.janovel.domain.chat.client;

import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.ai.OpenAiResponses;
import com.janovel.global.exception.CustomException;
import java.net.URI;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
class ChatModelConfiguration {

    @Bean
    ChatModel chatModel(JsonMapper json, Environment environment, OpenAiResponses responses,
            @Value("${janovel.writing.model-endpoint:https://api.openai.com/v1/responses}") URI endpoint,
            @Value("${OPENAI_API_KEY:}") String key, @Value("${OPENAI_WRITING_MODEL:}") String model,
            @Value("${OPENAI_DRAFT_MODEL:}") String draftModel) {
        if (!key.isBlank()) {
            return new OpenAiChatModel(json, endpoint, key, model, draftModel, responses);
        }
        if (environment.acceptsProfiles(Profiles.of("local"))) {
            return new PreviewChatModel(json);
        }
        return prompt -> {
            throw new CustomException(ChatErrorCode.WRITING_CHAT_UNAVAILABLE);
        };
    }
}
