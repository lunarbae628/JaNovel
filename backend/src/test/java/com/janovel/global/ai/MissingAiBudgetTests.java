package com.janovel.global.ai;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@ActiveProfiles("prod")
@SpringBootTest(properties = {"OPENAI_API_KEY=fake", "janovel.ai.daily-budget-usd=", "spring.flyway.enabled=true",
        "FRONTEND_ORIGIN=https://example.test", "API_ORIGIN=https://api.example.test", "JANOVEL_STORAGE_BUCKET=janovel",
        "janovel.writing.model-endpoint=http://127.0.0.1:1/responses"})
@Import({TestcontainersConfiguration.class, TestUsers.class})
@AutoConfigureMockMvc
class MissingAiBudgetTests {
    @Test
    @DisplayName("운영 프로필에서 비용 상한을 비워 두면 AI 호출을 차단한다")
    void requiresBudget(@Autowired MockMvc mvc, @Autowired TestUsers users) throws Exception {
        mvc.perform(post("/api/experience-chat").header("Authorization", users.bearer())
                .contentType("application/json").content("{\"clientId\":\"test\",\"text\":\"요청\"}"))
                .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.error").value("AI_BUDGET_EXCEEDED"));
    }
}
