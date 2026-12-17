package com.janovel.domain.chat.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.janovel.global.jobs.OperationLeases;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.convert.ApplicationConversionService;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class AiSlotsTests {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withInitializer(app -> app.getBeanFactory().setConversionService(new ApplicationConversionService()))
            .withBean(OperationLeases.class, () -> mock(OperationLeases.class))
            .withUserConfiguration(AiSlots.class);

    @ParameterizedTest
    @ValueSource(strings = {"slots=0", "wait=PT15.001S", "wait=PT-1S", "max-waiting=-1"})
    @DisplayName("자리 수가 1 미만이거나 대기 시간이 0~15초 밖이거나 대기 건수가 음수면 서버 시작을 거부한다")
    void rejectsInvalidConcurrencySettings(String setting) {
        context.withPropertyValues("janovel.ai.concurrency." + setting).run(application -> {
            assertThat(application).hasFailed();
            assertThat(application.getStartupFailure()).hasRootCauseInstanceOf(IllegalArgumentException.class)
                    .hasStackTraceContaining("janovel.ai.concurrency." + setting.split("=")[0]);
        });
    }
}
