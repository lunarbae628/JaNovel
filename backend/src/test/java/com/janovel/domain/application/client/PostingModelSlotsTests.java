package com.janovel.domain.application.client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.janovel.global.ai.OpenAiResponses;
import com.janovel.global.jobs.OperationLeases;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.convert.ApplicationConversionService;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.json.JsonMapper;

class PostingModelSlotsTests {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withInitializer(app -> app.getBeanFactory().setConversionService(new ApplicationConversionService()))
            .withBean(OperationLeases.class, () -> mock(OperationLeases.class))
            .withBean(JsonMapper.class, () -> JsonMapper.builder().build())
            .withBean(OpenAiResponses.class, () -> mock(OpenAiResponses.class))
            .withUserConfiguration(PostingModelClient.class);

    @Test
    @DisplayName("공고 모델 자리는 설정하지 않으면 8개이고 서버별 상한도 같은 수다")
    void defaultsToEightSlots() {
        context.run(application -> {
            var client = application.getBean(PostingModelClient.class);
            assertThat(ReflectionTestUtils.getField(client, "slots")).isEqualTo(8);
            assertThat(((java.util.concurrent.Semaphore) ReflectionTestUtils.getField(client, "activeRequests"))
                    .availablePermits()).isEqualTo(8);
        });
    }

    @ParameterizedTest
    @ValueSource(ints = {0, 17})
    @DisplayName("공고 모델 자리 수가 1~16을 벗어나면 서버 시작을 거부한다")
    void rejectsSlotsOutOfRange(int slots) {
        context.withPropertyValues("janovel.postings.model-slots=" + slots).run(application -> {
            assertThat(application).hasFailed();
            assertThat(application.getStartupFailure()).hasRootCauseInstanceOf(IllegalArgumentException.class)
                    .hasStackTraceContaining("janovel.postings.model-slots");
        });
    }
}
