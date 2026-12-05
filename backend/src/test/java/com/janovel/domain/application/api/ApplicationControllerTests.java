package com.janovel.domain.application.api;

import static org.hamcrest.Matchers.nullValue;
import static org.hamcrest.Matchers.startsWith;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.http.HttpHeaders.LOCATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import jakarta.persistence.EntityManagerFactory;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
class ApplicationControllerTests {

    private static final String FULL_REQUEST = """
            {
              "company": "  예시 회사  ",
              "role": " 백엔드 개발자 ",
              "deadline": {"kind": "fixed", "date": "2026-12-16", "time": "23:59"},
              "sourceUrl": "https://careers.example.com/jobs/1",
              "sourceText": "공고 원문",
              "sections": [{"title": "업무", "body": "API 개발"}, {"title": "우대 사항", "body": "Docker 경험"}],
              "stages": ["서류전형", "1차 면접", "합격"],
              "questions": [{"prompt": " 지원 동기를 알려 주세요. ", "limit": null}, {"prompt": "협업 경험을 알려 주세요.", "limit": 800}]
            }
            """;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    private long register(String key, String body) throws Exception {
        var result = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn();
        return ((Number) JsonPath.read(result.getResponse().getContentAsString(StandardCharsets.UTF_8), "$.id")).longValue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "Bearer invalid", "Basic abcdef"})
    @DisplayName("로그인 토큰가 없거나 형식이 틀리면 목록 조회와 등록이 401 AUTH_REQUIRED로 거부된다")
    void rejectsMissingOrMalformedKey(String header) throws Exception {
        var list = get("/api/applications");
        var create = post("/api/applications").contentType(MediaType.APPLICATION_JSON)
                .content("{\"company\":\"예시 회사\",\"role\":\"백엔드\"}");
        if (!header.isEmpty()) {
            list.header(AUTHORIZATION, header);
            create.header(AUTHORIZATION, header);
        }

        mvc.perform(list).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
        mvc.perform(create).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
    }

    @Test
    @DisplayName("처음 조회하는 로그인 토큰는 캐시하지 않는 빈 목록을 받는다")
    void listsNothingForNewKey() throws Exception {
        mvc.perform(get("/api/applications").header(AUTHORIZATION, testUsers.bearer()))
                .andExpect(status().isOk())
                .andExpect(header().string(CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    @DisplayName("마감·원문·항목·전형을 함께 등록하고 같은 값을 상세 조회한다")
    void registersAndFindsFullApplication() throws Exception {
        String key = testUsers.bearer();

        var created = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON).content(FULL_REQUEST))
                .andExpect(status().isCreated())
                .andExpect(header().string(LOCATION, startsWith("/api/applications/")))
                .andExpect(jsonPath("$.company").value("예시 회사"))
                .andExpect(jsonPath("$.role").value("백엔드 개발자"))
                .andExpect(jsonPath("$.status").value("interested"))
                .andExpect(jsonPath("$.deadline.kind").value("fixed"))
                .andExpect(jsonPath("$.deadline.date").value("2026-12-16"))
                .andExpect(jsonPath("$.deadline.time").value("23:59"))
                .andExpect(jsonPath("$.sections.length()").value(2))
                .andExpect(jsonPath("$.sections[0].title").value("업무"))
                .andExpect(jsonPath("$.stages.length()").value(3))
                .andExpect(jsonPath("$.stages[2].name").value("합격"))
                .andExpect(jsonPath("$.questions.length()").value(2))
                .andExpect(jsonPath("$.questions[0].prompt").value("지원 동기를 알려 주세요."))
                .andExpect(jsonPath("$.questions[0].limit").value(nullValue()))
                .andExpect(jsonPath("$.questions[1].limit").value(800))
                .andReturn();
        long id = ((Number) JsonPath.read(created.getResponse().getContentAsString(StandardCharsets.UTF_8), "$.id")).longValue();

        mvc.perform(get("/api/applications/" + id).header(AUTHORIZATION, key))
                .andExpect(status().isOk())
                .andExpect(header().string(CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(id))
                .andExpect(jsonPath("$.sourceUrl").value("https://careers.example.com/jobs/1"))
                .andExpect(jsonPath("$.sections[1].body").value("Docker 경험"))
                .andExpect(jsonPath("$.stages[0].name").value("서류전형"))
                .andExpect(jsonPath("$.questions[1].prompt").value("협업 경험을 알려 주세요."))
                .andExpect(jsonPath("$.questions[1].limit").value(800));
    }

    @Test
    @DisplayName("회사와 직무만 등록하면 마감은 null이고 항목·전형·문항은 빈 배열이다")
    void registersMinimalApplication() throws Exception {
        mvc.perform(post("/api/applications").header(AUTHORIZATION, testUsers.bearer())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"company\":\"두 번째 회사\",\"role\":\"디자이너\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.deadline").value(nullValue()))
                .andExpect(jsonPath("$.sections.length()").value(0))
                .andExpect(jsonPath("$.stages.length()").value(0))
                .andExpect(jsonPath("$.questions.length()").value(0));
    }

    @Test
    @DisplayName("목록은 최근에 등록한 순서이고 다른 로그인 토큰에는 보이지 않으며 상세 조회는 404다")
    void separatesOwners() throws Exception {
        String owner = testUsers.bearer();
        String other = testUsers.bearer();
        long first = register(owner, FULL_REQUEST);
        register(owner, "{\"company\":\"두 번째 회사\",\"role\":\"디자이너\"}");

        mvc.perform(get("/api/applications").header(AUTHORIZATION, owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].company").value("두 번째 회사"))
                .andExpect(jsonPath("$[1].deadline.date").value("2026-12-16"));
        mvc.perform(get("/api/applications").header(AUTHORIZATION, other))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get("/api/applications/" + first).header(AUTHORIZATION, other))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
    }

    @Test
    @DisplayName("목록 항목은 전형과 문항 수를 돌려주고 지원 건이 늘어도 SQL 횟수는 같다")
    void summarizesApplicationsWithoutQueriesPerApplication() throws Exception {
        String key = testUsers.bearer();
        register(key, FULL_REQUEST);
        var statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);

        try {
            long before = statistics.getPrepareStatementCount();
            mvc.perform(get("/api/applications").header(AUTHORIZATION, key))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.length()").value(1))
                    .andExpect(jsonPath("$[0].stages[0].name").value("서류전형"))
                    .andExpect(jsonPath("$[0].stages[2].name").value("합격"))
                    .andExpect(jsonPath("$[0].currentStageId").value(nullValue()))
                    .andExpect(jsonPath("$[0].outcomeOptionId").value(nullValue()))
                    .andExpect(jsonPath("$[0].questionCount").value(2));
            long one = statistics.getPrepareStatementCount() - before;
            assertTrue(one > 0);

            register(key, FULL_REQUEST);
            register(key, "{\"company\":\"문항 없는 회사\",\"role\":\"백엔드\"}");
            before = statistics.getPrepareStatementCount();
            mvc.perform(get("/api/applications").header(AUTHORIZATION, key))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.length()").value(3))
                    .andExpect(jsonPath("$[0].questionCount").value(0))
                    .andExpect(jsonPath("$[0].stages").isEmpty())
                    .andExpect(jsonPath("$[2].questionCount").value(2));
            assertEquals(one, statistics.getPrepareStatementCount() - before);
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    @Test
    @DisplayName("없는 지원 건 상세 조회는 404 APPLICATION_NOT_FOUND다")
    void returnsNotFoundForMissingApplication() throws Exception {
        mvc.perform(get("/api/applications/999999999").header(AUTHORIZATION, testUsers.bearer()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"company\":\"   \",\"role\":\"백엔드\"}",
            "{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"deadline\":{\"kind\":\"fixed\"}}",
            "{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"deadline\":{\"kind\":\"always_open\",\"date\":\"2026-12-16\"}}",
            "{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"deadline\":{\"kind\":\"someday\"}}",
            "{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"questions\":[{\"prompt\":\"  \"}]}",
            "{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"questions\":[{\"prompt\":\"문항\",\"limit\":0}]}",
            "{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"questions\":[{\"prompt\":\"문항\",\"limit\":500.5}]}",
            "{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"questions\":[{\"prompt\":\"문항\",\"limit\":\"500\"}]}",
            "{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"stages\":[\"1\",\"2\",\"3\",\"4\",\"5\",\"6\",\"7\",\"8\",\"9\",\"10\",\"11\",\"12\",\"13\",\"14\",\"15\",\"16\",\"17\",\"18\",\"19\",\"20\",\"21\"]}"
    })
    @DisplayName("회사명이 공백이거나 마감 조합·종류가 틀리거나 전형이 20개를 넘거나 문항이 잘못되면 400 INVALID_REQUEST다")
    void rejectsInvalidRequest(String body) throws Exception {
        mvc.perform(post("/api/applications").header(AUTHORIZATION, testUsers.bearer())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }

    @Test
    @DisplayName("지원 건 등록 때 첫 글을 주면 기본 버전의 작성 중인 글로 그대로 저장한다")
    void startsDefaultVersionWithRegisteredDraftBody() throws Exception {
        String key = testUsers.bearer();
        var response = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"company":"예시 회사","role":"백엔드","questions":[
                                    {"prompt":"지원 동기","draftBody":" 첫 문단\\n\\n둘째 문단 "},
                                    {"prompt":"협업 경험","draftBody":null},
                                    {"prompt":"입사 후 포부"}
                                ]}
                                """)).andExpect(status().isCreated()).andReturn().getResponse()
                .getContentAsString(StandardCharsets.UTF_8);
        long first = ((Number) JsonPath.read(response, "$.questions[0].id")).longValue();

        mvc.perform(get("/api/questions/{id}/writing", first).header(AUTHORIZATION, key))
                .andExpect(status().isOk()).andExpect(jsonPath("$.versions[0].name").value("기본"))
                .andExpect(jsonPath("$.versions[0].draft.body").value(" 첫 문단\n\n둘째 문단 "))
                .andExpect(jsonPath("$.versions[0].draft.dirty").value(true))
                .andExpect(jsonPath("$.versions[0].draft.revision").value(0))
                .andExpect(jsonPath("$.versions[0].draft.baseSnapshotId").value(nullValue()));
        for (int index = 1; index <= 2; index++) {
            long question = ((Number) JsonPath.read(response, "$.questions[" + index + "].id")).longValue();
            mvc.perform(get("/api/questions/{id}/writing", question).header(AUTHORIZATION, key))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.versions[0].draft.body").value(""))
                    .andExpect(jsonPath("$.versions[0].draft.dirty").value(false));
        }
    }

    @Test
    @DisplayName("지원 건 등록 때 20,001자나 NUL이 든 첫 글은 400으로 거절한다")
    void rejectsInvalidFirstDraftBody() throws Exception {
        var key = testUsers.bearer();
        for (String invalid : List.of("가".repeat(20_001), "본문\\u0000")) {
            mvc.perform(post("/api/applications").header(AUTHORIZATION, key).contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"company":"예시 회사","role":"백엔드","questions":[{"prompt":"문항","draftBody":"%s"}]}
                                    """.formatted(invalid)))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        }
    }

    @Test
    @DisplayName("문항이 30개를 넘으면 400 INVALID_REQUEST다")
    void rejectsTooManyQuestions() throws Exception {
        String questions = IntStream.range(0, 31).mapToObj(index -> "{\"prompt\":\"문항 " + index + "\"}")
                .collect(Collectors.joining(","));

        mvc.perform(post("/api/applications").header(AUTHORIZATION, testUsers.bearer())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"company\":\"예시 회사\",\"role\":\"백엔드\",\"questions\":[" + questions + "]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }
}
