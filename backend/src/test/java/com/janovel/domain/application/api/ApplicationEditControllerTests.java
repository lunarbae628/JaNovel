package com.janovel.domain.application.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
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
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class ApplicationEditControllerTests {

    private static final String REGISTRATION = """
            {"company": "예시 회사", "role": "백엔드",
             "deadline": {"kind": "fixed", "date": "2026-12-16", "time": "23:59"},
             "sourceUrl": "https://careers.example.com/jobs/1", "sourceText": "공고 원문",
             "sections": [{"title": "업무", "body": "API 개발"}, {"title": "우대 사항", "body": "Docker"}],
             "stages": ["서류전형", "1차 면접", "최종 면접"],
             "questions": [{"prompt": "지원 동기", "limit": 500}]}
            """;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    private static String body(MvcResult result) throws Exception {
        return result.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String key, String body) {
        return request.header(AUTHORIZATION, key).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private long register(String key) throws Exception {
        var result = mvc.perform(json(post("/api/applications"), key, REGISTRATION))
                .andExpect(status().isCreated()).andReturn();
        return ((Number) JsonPath.read(body(result), "$.id")).longValue();
    }

    private List<Long> stageIds(String key, long id) throws Exception {
        var result = mvc.perform(get("/api/applications/" + id).header(AUTHORIZATION, key))
                .andExpect(status().isOk()).andReturn();
        List<Number> ids = JsonPath.read(body(result), "$.stages[*].id");
        return ids.stream().map(Number::longValue).toList();
    }

    private long statusId(String key, int index) throws Exception {
        var result = mvc.perform(get("/api/application-statuses").header(AUTHORIZATION, key))
                .andExpect(status().isOk()).andReturn();
        return ((Number) JsonPath.read(body(result), "$[" + index + "].id")).longValue();
    }

    private static String statusBody(long id) {
        return "{\"statusId\":" + id + "}";
    }

    @Test
    @DisplayName("기본 정보를 수정하면 보낸 값으로 바뀌고 생략한 마감·주소·원문은 지워지며 항목·전형·문항은 그대로다")
    void updatesBasicInfo() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);

        mvc.perform(json(put("/api/applications/" + id), key,
                        "{\"company\":\" 바뀐 회사 \",\"role\":\"프론트엔드\",\"deadline\":{\"kind\":\"rolling\"}}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.company").value("바뀐 회사"))
                .andExpect(jsonPath("$.role").value("프론트엔드"))
                .andExpect(jsonPath("$.deadline.kind").value("rolling"))
                .andExpect(jsonPath("$.sourceUrl").doesNotExist())
                .andExpect(jsonPath("$.sourceText").doesNotExist())
                .andExpect(jsonPath("$.sections.length()").value(2))
                .andExpect(jsonPath("$.stages.length()").value(3))
                .andExpect(jsonPath("$.questions.length()").value(1));

        mvc.perform(json(put("/api/applications/" + id), key, "{\"company\":\"바뀐 회사\",\"role\":\"프론트엔드\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.deadline").doesNotExist());
        mvc.perform(get("/api/applications").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$[0].company").value("바뀐 회사"));
    }

    @Test
    @DisplayName("마감 일정의 제목·메모·색을 저장한다")
    void savesDeadlineTitleNoteColor() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);

        mvc.perform(json(put("/api/applications/" + id), key, """
                        {"company":"회사","role":"백엔드","deadline":{"kind":"fixed","date":"2026-12-20",
                         "time":"18:00","title":"서류 마감","note":"포트폴리오 첨부","color":"pink"}}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deadline.title").value("서류 마감"))
                .andExpect(jsonPath("$.deadline.note").value("포트폴리오 첨부"))
                .andExpect(jsonPath("$.deadline.color").value("pink"));
        mvc.perform(get("/api/applications/" + id).header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.deadline.title").value("서류 마감"))
                .andExpect(jsonPath("$.deadline.color").value("pink"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"kind\":\"rolling\",\"title\":\"제목\"}",
            "{\"kind\":\"rolling\",\"note\":\"메모\"}",
            "{\"kind\":\"rolling\",\"color\":\"pink\"}",
            "{\"kind\":\"fixed\",\"date\":\"2026-12-20\",\"color\":\"red\"}"})
    @DisplayName("마감 종류가 fixed가 아니면 제목·메모·색을 둘 수 없고 색은 정해진 값만 쓴다")
    void rejectsDeadlineExtrasUnlessFixed(String deadline) throws Exception {
        var key = testUsers.bearer();
        long id = register(key);

        mvc.perform(json(put("/api/applications/" + id), key,
                        "{\"company\":\"회사\",\"role\":\"백엔드\",\"deadline\":" + deadline + "}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"company\":\"  \",\"role\":\"백엔드\"}",
            "{\"company\":\"회사\"}",
            "{\"company\":\"회사\",\"role\":\"백엔드\",\"deadline\":{\"kind\":\"fixed\"}}",
            "{\"company\":\"회사\",\"role\":\"백엔드\",\"deadline\":{\"kind\":\"rolling\",\"date\":\"2026-12-01\"}}"})
    @DisplayName("기본 정보 수정에 회사명·직무가 비었거나 마감 조합이 틀리면 400 INVALID_REQUEST다")
    void rejectsInvalidUpdate(String request) throws Exception {
        var key = testUsers.bearer();
        long id = register(key);

        mvc.perform(json(put("/api/applications/" + id), key, request))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        mvc.perform(get("/api/applications/" + id).header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.company").value("예시 회사"));
    }

    @Test
    @DisplayName("상태 번호 누락이나 정수가 아닌 번호를 거절한다")
    void rejectsInvalidStatus() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);
        String base = "/api/applications/" + id;

        for (var request : List.of("{}", "{\"statusId\":null}", "{\"statusId\":1.5}", "{\"statusId\":\"1\"}")) {
            mvc.perform(json(put(base + "/status"), key, request))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        mvc.perform(get(base).header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.statusId").value(statusId(key, 0)));
    }

    @Test
    @DisplayName("공고 항목을 교체하면 보낸 목록만 보낸 순서로 남고 빈 목록이면 모두 지워진다")
    void replacesSections() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);

        mvc.perform(json(put("/api/applications/" + id + "/sections"), key,
                        "{\"sections\":[{\"title\":\"자격 요건\",\"body\":\"Java\"},{\"title\":\"업무\",\"body\":\"API 개발\"},{\"title\":\"복지\",\"body\":\"\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].title").value("자격 요건"))
                .andExpect(jsonPath("$[2].body").value(""));
        mvc.perform(get("/api/applications/" + id).header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.sections[*].title").value(org.hamcrest.Matchers.contains("자격 요건", "업무", "복지")));

        mvc.perform(json(put("/api/applications/" + id + "/sections"), key, "{\"sections\":[]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(json(put("/api/applications/" + id + "/sections"), key, "{\"sections\":[{\"title\":\"\",\"body\":\"x\"}]}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        mvc.perform(json(put("/api/applications/" + id + "/sections"), key, "{}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }

    @Test
    @DisplayName("전형을 수정하면 번호가 있는 전형은 이름·순서만 바뀌고 새 전형은 추가되며 빠진 전형은 지워진다")
    void updatesStages() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);
        var stages = stageIds(key, id);

        var result = mvc.perform(json(put("/api/applications/" + id + "/stages"), key,
                        "{\"stages\":[{\"id\":" + stages.get(2) + ",\"name\":\" 임원 면접 \"},{\"name\":\"과제 전형\"},{\"id\":"
                                + stages.get(0) + ",\"name\":\"서류전형\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].id").value(stages.get(2)))
                .andExpect(jsonPath("$[0].name").value("임원 면접"))
                .andExpect(jsonPath("$[1].name").value("과제 전형"))
                .andExpect(jsonPath("$[2].id").value(stages.get(0)))
                .andReturn();
        long created = ((Number) JsonPath.read(body(result), "$[1].id")).longValue();

        assertEquals(List.of(stages.get(2), created, stages.get(0)), stageIds(key, id));
        // 반대로 한 번 더 바꿔도 순번 충돌 없이 처리된다.
        mvc.perform(json(put("/api/applications/" + id + "/stages"), key,
                        "{\"stages\":[{\"id\":" + stages.get(0) + ",\"name\":\"서류전형\"},{\"id\":" + created
                                + ",\"name\":\"과제 전형\"},{\"id\":" + stages.get(2) + ",\"name\":\"임원 면접\"}]}"))
                .andExpect(status().isOk());
        assertEquals(List.of(stages.get(0), created, stages.get(2)), stageIds(key, id));
    }

    @Test
    @DisplayName("채용 절차에서 전형을 지워도 지원 건의 상태는 그대로다")
    void stageDeletionKeepsStatus() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);
        var stages = stageIds(key, id);
        long chosen = statusId(key, 4);
        mvc.perform(json(put("/api/applications/" + id + "/status"), key, statusBody(chosen)))
                .andExpect(status().isOk());

        mvc.perform(json(put("/api/applications/" + id + "/stages"), key,
                        "{\"stages\":[{\"id\":" + stages.get(0) + ",\"name\":\"서류전형\"}]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1));

        mvc.perform(get("/api/applications/" + id).header(AUTHORIZATION, key))
                .andExpect(jsonPath("$.statusId").value(chosen))
                .andExpect(jsonPath("$.stages.length()").value(1));
    }

    @Test
    @DisplayName("전형 수정에 모르는 번호·겹치는 번호·다른 지원 건의 번호가 있으면 400 STAGE_MISMATCH이고 바뀌지 않는다")
    void rejectsMismatchedStages() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);
        var stages = stageIds(key, id);
        long otherStage = stageIds(key, register(key)).get(0);

        for (var request : List.of(
                "{\"stages\":[{\"id\":" + stages.get(0) + ",\"name\":\"a\"},{\"id\":" + stages.get(0) + ",\"name\":\"b\"}]}",
                "{\"stages\":[{\"id\":" + otherStage + ",\"name\":\"a\"}]}",
                "{\"stages\":[{\"id\":" + Long.MAX_VALUE + ",\"name\":\"a\"}]}")) {
            mvc.perform(json(put("/api/applications/" + id + "/stages"), key, request))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("STAGE_MISMATCH"));
        }
        for (var request : List.of("{}", "{\"stages\":[{\"name\":\" \"}]}", "{\"stages\":[{\"id\":1.5,\"name\":\"a\"}]}")) {
            mvc.perform(json(put("/api/applications/" + id + "/stages"), key, request))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
        assertEquals(stages, stageIds(key, id));
    }

    @Test
    @DisplayName("지원 건을 삭제하면 상세·목록에서 사라지고 항목·전형·문항 묶음도 함께 지워진다")
    void deletesApplication() throws Exception {
        var key = testUsers.bearer();
        long id = register(key);

        mvc.perform(delete("/api/applications/" + id).header(AUTHORIZATION, key)).andExpect(status().isNoContent());

        mvc.perform(get("/api/applications/" + id).header(AUTHORIZATION, key))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        mvc.perform(get("/api/applications").header(AUTHORIZATION, key)).andExpect(jsonPath("$.length()").value(0));
        for (var table : List.of("application_sections", "application_stages", "question_sets")) {
            assertEquals(0L, jdbc.sql("SELECT count(*) FROM " + table + " WHERE application_id = ?").param(id)
                    .query(Long.class).single());
        }
        mvc.perform(delete("/api/applications/" + id).header(AUTHORIZATION, key)).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("다른 사용자의 지원 건은 수정·상태 변경·항목·전형·삭제 모두 404이고 바뀌지 않는다")
    void blocksOtherUsers() throws Exception {
        var owner = testUsers.bearer();
        var other = testUsers.bearer();
        long id = register(owner);
        var base = "/api/applications/" + id;

        mvc.perform(json(put(base), other, "{\"company\":\"침입\",\"role\":\"침입\"}")).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        mvc.perform(json(put(base + "/status"), other, statusBody(statusId(other, 5))))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        mvc.perform(json(put(base + "/sections"), other, "{\"sections\":[]}")).andExpect(status().isNotFound());
        mvc.perform(json(put(base + "/stages"), other, "{\"stages\":[]}")).andExpect(status().isNotFound());
        mvc.perform(delete(base).header(AUTHORIZATION, other)).andExpect(status().isNotFound());

        mvc.perform(get(base).header(AUTHORIZATION, owner))
                .andExpect(jsonPath("$.company").value("예시 회사"))
                .andExpect(jsonPath("$.statusId").value(statusId(owner, 0)))
                .andExpect(jsonPath("$.sections.length()").value(2))
                .andExpect(jsonPath("$.stages.length()").value(3));
    }

    @Test
    @DisplayName("로그인 토큰가 없으면 수정과 삭제가 401 AUTH_REQUIRED다")
    void rejectsMissingKey() throws Exception {
        mvc.perform(put("/api/applications/1").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"company\":\"회사\",\"role\":\"백엔드\"}"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
        mvc.perform(delete("/api/applications/1")).andExpect(status().isUnauthorized());
    }
}
