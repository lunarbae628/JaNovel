package com.janovel.domain.interview.api;

import static org.hamcrest.Matchers.hasSize;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class InterviewListControllerTests {
    @Autowired private MockMvc mvc;
    @Autowired private TestUsers users;

    private long application(String key) throws Exception {
        var response = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                .contentType(MediaType.APPLICATION_JSON).content("{\"company\":\"예시\",\"role\":\"개발\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse();
        return ((Number) JsonPath.read(response.getContentAsString(StandardCharsets.UTF_8), "$.id")).longValue();
    }

    @Test
    @DisplayName("로그인하지 않으면 면접 목록은 401이다")
    void requiresLogin() throws Exception {
        mvc.perform(get("/api/interviews")).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("지원 건이 없는 내 계정의 면접 목록은 빈 배열이다")
    void emptyList() throws Exception {
        mvc.perform(get("/api/interviews").header(AUTHORIZATION, users.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$", hasSize(0)))
                .andExpect(header().string("Cache-Control", "no-store"));
    }

    @Test
    @DisplayName("내 지원 건만 요약하고 질문·기록을 곱하지 않으며 같은 시각 기록의 저장 순서를 보존한다")
    void listsOwnedSummariesWithoutMultiplication() throws Exception {
        var alice = users.bearer();
        var bob = users.bearer();
        long empty = application(alice), prepared = application(alice), other = application(bob);
        var body = """
                {"questions":[{"id":"q1","prompt":"첫 질문"},{"id":"q2","prompt":"둘째 질문"}],
                 "records":[
                 {"id":"old","createdAt":"2026-12-01T00:00:00Z","duration":10,"mode":"expected","note":"비공개",
                   "questions":[{"id":"q1","prompt":"첫 질문"}]},
                 {"id":"new1","createdAt":"2026-12-03T00:00:00Z","duration":20,"mode":"materials",
                   "questions":[{"id":"q2","prompt":"둘째 질문"}]},
                 {"id":"new2","createdAt":"2026-12-03T00:00:00Z","duration":30,
                   "questions":[{"id":"q1","prompt":"첫 질문"}]}]}
                """;
        for (long id : new long[]{prepared, other}) {
            mvc.perform(put("/api/applications/" + id + "/interview").header(AUTHORIZATION, id == other ? bob : alice)
                    .header("If-Match", "0").contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk());
        }
        mvc.perform(get("/api/interviews").header(AUTHORIZATION, alice)).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].applicationId").value(empty))
                .andExpect(jsonPath("$[0].questionCount").value(0)).andExpect(jsonPath("$[0].records", hasSize(0)))
                .andExpect(jsonPath("$[1].applicationId").value(prepared))
                .andExpect(jsonPath("$[1].questionCount").value(2)).andExpect(jsonPath("$[1].records", hasSize(3)))
                .andExpect(jsonPath("$[1].records[0].id").value("new1"))
                .andExpect(jsonPath("$[1].records[0].createdAt").value("2026-12-03T00:00:00Z"))
                .andExpect(jsonPath("$[1].records[0].duration").value(20))
                .andExpect(jsonPath("$[1].records[0].mode").value("materials"))
                .andExpect(jsonPath("$[1].records[1].id").value("new2"))
                .andExpect(jsonPath("$[1].records[2].id").value("old"))
                .andExpect(jsonPath("$[1].records[0].note").doesNotExist())
                .andExpect(jsonPath("$[1].records[0].questions").doesNotExist());
    }
}
