package com.janovel.domain.insight.client;

import com.janovel.global.ai.OpenAiResponses;
import java.net.URI;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
class InsightModelConfiguration {

    @Bean
    InsightModel insightModel(JsonMapper json, Environment environment, OpenAiResponses responses,
            @Value("${janovel.insight.model-endpoint:https://api.openai.com/v1/responses}") URI endpoint,
            @Value("${OPENAI_API_KEY:}") String key, @Value("${OPENAI_INSIGHT_MODEL:}") String researchModel,
            @Value("${OPENAI_STRATEGY_MODEL:}") String strategyModel) {
        if (!key.isBlank()) {
            return new OpenAiInsightModel(json, endpoint, key, researchModel, strategyModel, responses);
        }
        if (environment.acceptsProfiles(Profiles.of("local"))) {
            return new PreviewInsightModel();
        }
        return (userId, input) -> {
            throw new InsightModelException("OpenAI 키가 없어 인사이트를 만들 수 없습니다.");
        };
    }
}
