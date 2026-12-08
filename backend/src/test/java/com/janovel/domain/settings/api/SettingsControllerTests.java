package com.janovel.domain.settings.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.ETAG;
import static org.springframework.http.HttpHeaders.IF_MATCH;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.util.List;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class SettingsControllerTests {

    private static final String PATH = "/api/me/settings";
    private static final String SETTINGS = """
            {"targetRole":"백엔드 개발","writingStyle":"짧은 문장"}
            """;

    @Autowired private MockMvc mvc;
    @Autowired private TestUsers users;

    @Test
    @DisplayName("처음에는 빈 설정을 버전 0으로 돌려주고 저장한 값은 새 버전으로 읽는다")
    void createsAndReadsSettings() throws Exception {
        var token = users.bearer();
        read(token).andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"0\""))
                .andExpect(jsonPath("$.targetRole").value(""))
                .andExpect(jsonPath("$.writingStyle").value(""))
                .andExpect(jsonPath("$.version").value(0));
        save(token, "0", SETTINGS).andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"1\""))
                .andExpect(jsonPath("$.version").value(1));
        read(token).andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"1\""))
                .andExpect(jsonPath("$.targetRole").value("백엔드 개발"))
                .andExpect(jsonPath("$.writingStyle").value("짧은 문장"));
    }

    @Test
    @DisplayName("읽은 버전으로 설정을 비울 수 있고 이미 사용한 버전은 다시 저장할 수 없다")
    void updatesOnlyTheCurrentVersion() throws Exception {
        var token = users.bearer();
        save(token, "1", SETTINGS).andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("SETTINGS_CONFLICT"));
        save(token, "0", SETTINGS).andExpect(status().isOk());
        save(token, "\"1\"", "{\"targetRole\":\"\",\"writingStyle\":\"\"}").andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"2\""))
                .andExpect(jsonPath("$.version").value(2));
        save(token, "1", SETTINGS).andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("SETTINGS_CONFLICT"));
        read(token).andExpect(jsonPath("$.targetRole").value(""))
                .andExpect(jsonPath("$.writingStyle").value(""))
                .andExpect(jsonPath("$.version").value(2));
    }

    @Test
    @DisplayName("같은 버전의 생성과 수정 요청이 겹치면 각각 하나만 DB에 저장한다")
    void acceptsOnlyOneConcurrentWrite() throws Exception {
        var token = users.bearer();
        for (int version = 0; version <= 1; version++) {
            var start = new CyclicBarrier(2);
            String ifMatch = Integer.toString(version);
            try (var executor = Executors.newFixedThreadPool(2)) {
                var requests = List.of("첫 탭", "둘째 탭").stream().map(role -> executor.submit(() -> {
                    start.await(5, TimeUnit.SECONDS);
                    return save(token, ifMatch, SETTINGS.replace("백엔드 개발", role))
                            .andReturn().getResponse().getStatus();
                })).toList();
                assertEquals(List.of(200, 409), List.of(
                        requests.get(0).get(10, TimeUnit.SECONDS),
                        requests.get(1).get(10, TimeUnit.SECONDS)).stream().sorted().toList());
            }
            read(token).andExpect(jsonPath("$.version").value(version + 1));
        }
    }

    @Test
    @DisplayName("저장 번호가 없거나 올바른 버전 형식이 아니면 저장을 거절한다")
    void requiresValidVersion() throws Exception {
        var token = users.bearer();
        save(token, null, SETTINGS).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        for (var invalid : List.of("", "-1", "*", "1, 2", "9223372036854775808")) {
            save(token, invalid, SETTINGS).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        }
    }

    @Test
    @DisplayName("희망 직무 1,000자와 문체 선호 2,000자를 초과하거나 저장할 수 없는 문자를 보내면 거절한다")
    void rejectsInvalidFields() throws Exception {
        var token = users.bearer();
        for (var invalid : List.of(
                SETTINGS.replace("백엔드 개발", "가".repeat(1001)),
                SETTINGS.replace("짧은 문장", "가".repeat(2001)),
                SETTINGS.replace("짧은 문장", "\\u0000"),
                "{\"targetRole\":null,\"writingStyle\":\"짧은 문장\"}")) {
            save(token, "0", invalid).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        save(token, "0", SETTINGS.replace("백엔드 개발", "가".repeat(1000))
                .replace("짧은 문장", "나".repeat(2000))).andExpect(status().isOk());
    }

    @Test
    @DisplayName("다른 계정은 저장한 설정을 읽거나 같은 버전으로 수정할 수 없다")
    void scopesSettingsToTheAccount() throws Exception {
        var alice = users.bearer();
        var bob = users.bearer();
        save(alice, "0", SETTINGS).andExpect(status().isOk());
        read(bob).andExpect(jsonPath("$.targetRole").value(""))
                .andExpect(jsonPath("$.version").value(0));
        save(bob, "1", SETTINGS).andExpect(status().isConflict());
        save(bob, "0", SETTINGS.replace("백엔드 개발", "프론트엔드 개발")).andExpect(status().isOk());
        read(alice).andExpect(jsonPath("$.targetRole").value("백엔드 개발"));
    }

    @Test
    @DisplayName("로그인하지 않으면 개인 설정을 읽거나 저장할 수 없다")
    void requiresAuthentication() throws Exception {
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        mvc.perform(put(PATH).header(IF_MATCH, "0").contentType(MediaType.APPLICATION_JSON).content(SETTINGS))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("API 문서에 버전 헤더와 설정 충돌 응답을 표시한다")
    void documentsVersionContract() throws Exception {
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/me/settings'].get.responses['200'].headers.ETag").exists())
                .andExpect(jsonPath("$.paths['/api/me/settings'].put.responses['200'].headers.ETag").exists())
                .andExpect(jsonPath("$.paths['/api/me/settings'].put.parameters[?(@.name == 'If-Match')].required").value(true))
                .andExpect(jsonPath("$.paths['/api/me/settings'].put.responses['409']").exists());
    }

    private ResultActions read(String token) throws Exception {
        return mvc.perform(get(PATH).header(AUTHORIZATION, token));
    }

    private ResultActions save(String token, String version, String body) throws Exception {
        var request = put(PATH).header(AUTHORIZATION, token).contentType(MediaType.APPLICATION_JSON).content(body);
        if (version != null) request.header(IF_MATCH, version);
        return mvc.perform(request);
    }
}
