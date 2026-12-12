package com.janovel.domain.experience.api;

import static org.hamcrest.Matchers.hasSize;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.ETAG;
import static org.springframework.http.HttpHeaders.IF_MATCH;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc(print = org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint.NONE)
@Transactional
class ExperienceControllerTests {

    private static final String PATH = "/api/experiences";
    private static final String ITEM = """
            {"category":"project","title":"기록 서비스","situation":"기록 분산","task":"저장 설계","action":"개발","result":"통합","source":"claude"}
            """;

    @Autowired private MockMvc mvc;
    @Autowired private TestUsers users;
    @Autowired private JdbcClient jdbc;

    private ResultActions save(String token, String body, String version) throws Exception {
        var request = put(PATH + "/c1").header(AUTHORIZATION, token).contentType(MediaType.APPLICATION_JSON).content(body);
        if (version != null) request.header(IF_MATCH, version);
        return mvc.perform(request);
    }

    private ResultActions list(String token) throws Exception {
        return mvc.perform(get(PATH).header(AUTHORIZATION, token));
    }

    @Test
    @DisplayName("경험을 만들고 목록에서 읽으며 읽은 버전으로만 수정·삭제한다")
    void savesWithVersion() throws Exception {
        var token = users.bearer();
        save(token, ITEM, "0").andExpect(status().isOk()).andExpect(header().string(ETAG, "\"1\""));
        list(token).andExpect(jsonPath("$[0].title").value("기록 서비스"))
                .andExpect(jsonPath("$[0].clientId").value("c1"))
                .andExpect(jsonPath("$[0].situation").value("기록 분산"))
                .andExpect(jsonPath("$[0].task").value("저장 설계"))
                .andExpect(jsonPath("$[0].action").value("개발"))
                .andExpect(jsonPath("$[0].result").value("통합"))
                .andExpect(jsonPath("$[0].source").doesNotHaveJsonPath());
        save(token, ITEM.replace("claude", "direct").replace("개발", "운영"), "\"1\"")
                .andExpect(header().string(ETAG, "\"2\"")).andExpect(jsonPath("$.source").doesNotHaveJsonPath())
                .andExpect(jsonPath("$.action").value("운영"));
        save(token, ITEM, "1").andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("EXPERIENCE_CONFLICT"));
        mvc.perform(delete(PATH + "/c1").header(AUTHORIZATION, token).header(IF_MATCH, "1"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("EXPERIENCE_CONFLICT"));
        mvc.perform(delete(PATH + "/c1").header(AUTHORIZATION, token).header(IF_MATCH, "2"))
                .andExpect(status().isNoContent());
        list(token).andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    @DisplayName("경험 저장·삭제 시 If-Match가 없거나 숫자가 아니면 400 INVALID_VERSION이다")
    void requiresVersion() throws Exception {
        var token = users.bearer();
        save(token, ITEM, null).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        mvc.perform(delete(PATH + "/c1").header(AUTHORIZATION, token))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        save(token, ITEM, "abc").andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        mvc.perform(delete(PATH + "/c1").header(AUTHORIZATION, token).header(IF_MATCH, "abc"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
    }

    @Test
    @DisplayName("다른 계정의 경험은 목록에 없고 수정과 삭제는 없는 항목으로 응답한다")
    void scopesItemsToAccount() throws Exception {
        var alice = users.bearer();
        var bob = users.bearer();
        save(alice, ITEM, "0").andExpect(status().isOk());
        list(bob).andExpect(jsonPath("$", hasSize(0)));
        save(bob, ITEM, "1").andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("EXPERIENCE_NOT_FOUND"));
        mvc.perform(delete(PATH + "/c1").header(AUTHORIZATION, bob).header(IF_MATCH, "1"))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("EXPERIENCE_NOT_FOUND"));
    }

    @Test
    @DisplayName("빈 제목·긴 제목·알 수 없는 분류·널 문자를 거절한다")
    void rejectsInvalidValues() throws Exception {
        var token = users.bearer();
        for (var invalid : java.util.List.of(ITEM.replace("기록 서비스", " "), ITEM.replace("기록 서비스", "가".repeat(201)),
                ITEM.replace("project", "hobby"), ITEM.replace("개발", "\\u0000"))) {
            save(token, invalid, "0").andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
    }

    @Test
    @DisplayName("경험에 내용이나 학력에 행동을 넣으면 저장을 거절한다")
    void rejectsFieldsForOtherCategory() throws Exception {
        var token = users.bearer();
        for (var invalid : java.util.List.of(
                "{\"category\":\"experience\",\"title\":\"경험\",\"content\":\"내용\"}",
                "{\"category\":\"education\",\"title\":\"학력\",\"action\":\"행동\"}")) {
            save(token, invalid, "0").andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        list(token).andExpect(jsonPath("$", hasSize(0)));
    }

    private void fill(long userId, int size) {
        jdbc.sql("""
                INSERT INTO experiences (user_id, client_id, category, title, version)
                SELECT ?, 'old-' || i, 'skill', '기술', 1 FROM generate_series(1, ?) i
                """).param(userId).param(size).update();
    }

    @Test
    @DisplayName("경험 1,000개를 저장한 계정은 하나 더 만들 수 없다")
    void limitsItemsPerAccount() throws Exception {
        long id = users.create();
        fill(id, 999);
        importItems(users.bearerFor(id), batch(1)).andExpect(status().isOk());
        save(users.bearerFor(id), ITEM, "0").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("EXPERIENCE_LIMIT_EXCEEDED"));
    }

    private static String batch(int size) {
        String items = IntStream.range(0, size).mapToObj(i -> """
                {"clientId":"batch-%d","category":"project","title":"제목 %d"}
                """.formatted(i, i)).collect(Collectors.joining(","));
        return "{\"source\":\"chatgpt\",\"items\":[" + items + "]}";
    }

    private ResultActions importItems(String token, String body) throws Exception {
        return mvc.perform(post(PATH + "/import").header(AUTHORIZATION, token)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    @Test
    @DisplayName("가져온 경험을 다시 보내면 현재 값을 반환한다")
    void importsOncePerAccount() throws Exception {
        var alice = users.bearer();
        var bob = users.bearer();
        importItems(alice, batch(3)).andExpect(status().isOk()).andExpect(jsonPath("$.created").value(3))
                .andExpect(jsonPath("$.skipped").value(0)).andExpect(jsonPath("$.items", hasSize(3)));
        list(alice).andExpect(jsonPath("$[2].source").doesNotHaveJsonPath());
        importItems(alice, batch(3).replace("제목", "변경")).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(0)).andExpect(jsonPath("$.skipped").value(3))
                .andExpect(jsonPath("$.items[0].title").value("제목 0"));
        importItems(bob, batch(3)).andExpect(status().isOk()).andExpect(jsonPath("$.created").value(3));
        list(alice).andExpect(jsonPath("$", hasSize(3)));
        list(bob).andExpect(jsonPath("$", hasSize(3)));
    }

    @Test
    @DisplayName("가져올 새 경험까지 1,000개를 넘으면 한 건도 저장하지 않는다")
    void rejectsWholeBatchAtLimit() throws Exception {
        long id = users.create();
        var token = users.bearerFor(id);
        fill(id, 995);
        importItems(token, batch(6)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("EXPERIENCE_LIMIT_EXCEEDED"));
        list(token).andExpect(jsonPath("$", hasSize(995)));
        importItems(token, batch(5)).andExpect(status().isOk()).andExpect(jsonPath("$.created").value(5));
        importItems(token, batch(5)).andExpect(status().isOk()).andExpect(jsonPath("$.skipped").value(5));
    }

    @Test
    @DisplayName("중복 식별자·잘못된 항목·빈 목록·101개는 저장하지 않는다")
    void validatesBatchBeforeSaving() throws Exception {
        var token = users.bearer();
        for (var body : java.util.List.of(batch(2).replace("batch-1", "batch-0"), batch(2).replace("제목 1", " "),
                batch(1).replace("\"category\":\"project\"", "\"category\":\"project\",\"content\":\"내용\""), batch(0), batch(101))) {
            importItems(token, body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        list(token).andExpect(jsonPath("$", hasSize(0)));
    }
}
