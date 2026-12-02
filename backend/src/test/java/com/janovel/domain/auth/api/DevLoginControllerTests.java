package com.janovel.domain.auth.api;

import static org.springframework.http.HttpHeaders.ORIGIN;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestcontainersConfiguration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class DevLoginControllerTests {

    @Autowired
    private MockMvc mvc;

    @Test
    @DisplayName("local 프로필 밖에는 개발용 로그인이 없다")
    void hidesDevelopmentLogin() throws Exception {
        mvc.perform(post("/api/auth/dev-login").header(ORIGIN, "http://localhost:5173"))
                .andExpect(status().isNotFound());
    }
}
