package com.janovel.domain.application.api;

import static org.hamcrest.Matchers.contains;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.http.HttpHeaders.IF_MATCH;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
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
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class ApplicationStatusControllerTests {

    private static final String PATH = "/api/application-statuses";
    private static final String APPLICATIONS = "/api/applications";

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    @Test
    @DisplayName("상태 목록 조회와 편집은 로그인한 계정만 할 수 있다")
    void requiresLogin() throws Exception {
        for (var request : List.of(get(PATH), post(PATH), patch(PATH + "/1"),
                put(PATH + "/order"), delete(PATH + "/1"))) {
            mvc.perform(request).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
        }
    }

    @Test
    @DisplayName("기본 상태의 이름·색·묶음·순서가 유지되고 다른 계정에는 별도 목록이 생긴다")
    void createsDefaultsOnceForEachUser() throws Exception {
        String key = testUsers.bearer();
        String first = body(defaults(key).andReturn());
        String again = body(defaults(key).andReturn());
        String other = body(defaults(testUsers.bearer()).andReturn());

        assertEquals(first, again);
        assertNotEquals(first, other);
    }

    @Test
    @DisplayName("두 탭이 동시에 처음 조회해도 같은 기본 상태 아홉 개만 받는다")
    void concurrentFirstRequestsShareDefaults() throws Exception {
        String key = testUsers.bearer();
        var start = new CyclicBarrier(2);

        try (var executor = Executors.newFixedThreadPool(2)) {
            var request = (java.util.concurrent.Callable<String>) () -> {
                start.await(5, TimeUnit.SECONDS);
                return body(defaults(key).andReturn());
            };
            var first = executor.submit(request);
            var second = executor.submit(request);
            assertEquals(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
        }
    }

    @Test
    @DisplayName("지원 건 두 개를 동시에 처음 등록해도 같은 기본 상태에 배정한다")
    void concurrentFirstRegistrationsShareDefaults() throws Exception {
        String key = testUsers.bearer();
        var start = new CyclicBarrier(2);

        try (var executor = Executors.newFixedThreadPool(2)) {
            var request = (java.util.concurrent.Callable<Long>) () -> {
                start.await(5, TimeUnit.SECONDS);
                return number(register(key), "$.statusId");
            };
            var first = executor.submit(request);
            var second = executor.submit(request);
            long defaultId = first.get(10, TimeUnit.SECONDS);
            assertEquals(defaultId, second.get(10, TimeUnit.SECONDS));
            list(key).andExpect(jsonPath("$.length()").value(9))
                    .andExpect(jsonPath("$[0].id").value(defaultId))
                    .andExpect(jsonPath("$[0].applicationCount").value(2));
        }
    }

    @Test
    @DisplayName("새 상태는 맨 뒤에 추가되고 이름·색·묶음과 전체 순서를 수정할 수 있다")
    void addsEditsAndReordersStatuses() throws Exception {
        String key = testUsers.bearer();
        long added = add(key, "  과제 제출  ");

        list(key).andExpect(jsonPath("$[9].id").value(added))
                .andExpect(jsonPath("$[9].name").value("과제 제출"))
                .andExpect(jsonPath("$[9].color").value("blue"))
                .andExpect(jsonPath("$[9].group").value("in_progress"))
                .andExpect(jsonPath("$[9].applicationCount").value(0));
        mvc.perform(json(patch(PATH + "/" + added), key, input(" 과제 완료 ", "purple", "done")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("과제 완료"))
                .andExpect(jsonPath("$.color").value("purple")).andExpect(jsonPath("$.group").value("done"));

        var reversed = new ArrayList<>(ids(key));
        Collections.reverse(reversed);
        mvc.perform(json(put(PATH + "/order"), key, "{\"ids\":" + reversed + "}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(added));
        assertEquals(reversed, ids(key));
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"name\":\" \",\"color\":\"blue\",\"group\":\"done\"}",
            "{\"name\":\"x\\u0000y\",\"color\":\"blue\",\"group\":\"done\"}",
            "{\"name\":\"1234567890123456789012345678901\",\"color\":\"blue\",\"group\":\"done\"}",
            "{\"name\":\"새 상태\",\"color\":\"black\",\"group\":\"done\"}",
            "{\"name\":\"새 상태\",\"color\":\"blue\",\"group\":\"closed\"}"})
    @DisplayName("비어 있거나 잘못된 이름·색·묶음으로 상태를 만들 수 없다")
    void rejectsInvalidInput(String input) throws Exception {
        mvc.perform(json(post(PATH), testUsers.bearer(), input))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }

    @Test
    @DisplayName("추가하거나 고칠 때 같은 계정에 이미 있는 상태 이름을 거절한다")
    void rejectsDuplicateNames() throws Exception {
        String key = testUsers.bearer();
        long id = add(key, "과제 제출");

        mvc.perform(json(post(PATH), key, input(" 관심 ", "blue", "done")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("STATUS_NAME_DUPLICATE"));
        mvc.perform(json(patch(PATH + "/" + id), key, input(" 관심 ", "blue", "done")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("STATUS_NAME_DUPLICATE"));
        list(key).andExpect(jsonPath("$[9].name").value("과제 제출"));
    }

    @Test
    @DisplayName("한 계정에 상태 30개가 있으면 더 만들 수 없다")
    void rejectsMoreThanThirtyStatuses() throws Exception {
        long userId = testUsers.create();
        String key = testUsers.bearerFor(userId);
        defaults(key);
        jdbc.sql("""
                INSERT INTO application_statuses (user_id, name, color, "group", position)
                SELECT :userId, '테스트 상태 ' || position, 'blue', 'in_progress', position
                FROM generate_series(10, 30) AS seed(position)
                """).param("userId", userId).update();

        mvc.perform(json(post(PATH), key, input("한도 초과", "blue", "done")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("STATUS_LIMIT_EXCEEDED"));
        list(key).andExpect(jsonPath("$.length()").value(30));
    }

    @Test
    @DisplayName("순서 요청에 빠지거나 중복되거나 다른 계정의 상태가 있으면 기존 순서를 유지한다")
    void rejectsMismatchedOrder() throws Exception {
        String key = testUsers.bearer();
        var before = ids(key);
        long foreign = ids(testUsers.bearer()).getFirst();
        var duplicate = new ArrayList<>(before);
        duplicate.set(0, before.getLast());
        var other = new ArrayList<>(before);
        other.set(0, foreign);

        for (var invalid : List.of(before.subList(1, before.size()), duplicate, other)) {
            mvc.perform(json(put(PATH + "/order"), key, "{\"ids\":" + invalid + "}"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("STATUS_ORDER_MISMATCH"));
        }
        assertEquals(before, ids(key));
    }

    @Test
    @DisplayName("다른 계정의 상태를 고치거나 지울 수 없다")
    void blocksOtherUsers() throws Exception {
        String key = testUsers.bearer();
        long foreign = ids(testUsers.bearer()).getFirst();

        mvc.perform(json(patch(PATH + "/" + foreign), key, input("바꾼 이름", "blue", "done")))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("STATUS_NOT_FOUND"));
        mvc.perform(delete(PATH + "/" + foreign).header(AUTHORIZATION, key))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("STATUS_NOT_FOUND"));
    }

    @Test
    @DisplayName("세 지원 건이 쓰는 상태를 옮겨 지우면 각 버전이 올라 오래된 저장을 거절한다")
    void movesApplicationsBeforeDeletingStatus() throws Exception {
        String key = testUsers.bearer();
        var statuses = ids(key);
        long source = statuses.get(4);
        long target = statuses.get(3);
        var applications = new ArrayList<Long>();
        for (int index = 0; index < 3; index++) {
            long id = number(register(key), "$.id");
            applications.add(id);
            mvc.perform(json(put(APPLICATIONS + "/" + id + "/status"), key, "{\"statusId\":" + source + "}")
                            .header(IF_MATCH, "0"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1));
        }
        list(key).andExpect(jsonPath("$[4].applicationCount").value(3));
        for (var request : List.of(delete(PATH + "/" + source), delete(PATH + "/" + source).param("moveTo", "" + source))) {
            mvc.perform(request.header(AUTHORIZATION, key))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("STATUS_MOVE_REQUIRED"));
        }
        mvc.perform(delete(PATH + "/" + source).param("moveTo", "" + target).header(AUTHORIZATION, key))
                .andExpect(status().isNoContent());
        list(key).andExpect(jsonPath("$.length()").value(8))
                .andExpect(jsonPath("$[3].applicationCount").value(3));

        for (long id : applications) {
            String path = APPLICATIONS + "/" + id;
            mvc.perform(get(path).header(AUTHORIZATION, key)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.statusId").value(target)).andExpect(jsonPath("$.version").value(2));
            mvc.perform(json(put(path + "/status"), key, "{\"statusId\":" + target + "}").header(IF_MATCH, "1"))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("APPLICATION_CONFLICT"));
        }
    }

    @Test
    @DisplayName("쓰지 않는 상태는 바로 지울 수 있고 마지막 상태는 지울 수 없다")
    void deletesUnusedStatusesExceptTheLast() throws Exception {
        String key = testUsers.bearer();
        var statuses = ids(key);
        for (var id : statuses.subList(1, statuses.size())) {
            mvc.perform(delete(PATH + "/" + id).header(AUTHORIZATION, key)).andExpect(status().isNoContent());
        }

        mvc.perform(delete(PATH + "/" + statuses.getFirst()).header(AUTHORIZATION, key))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("STATUS_LAST_ONE"));
        assertEquals(List.of(statuses.getFirst()), ids(key));
    }

    @Test
    @DisplayName("새 지원 건은 시작 전 상태 중 첫 상태를 쓰고 시작 전이 없으면 전체 첫 상태를 쓴다")
    void picksFirstNotStartedStatusWithFallback() throws Exception {
        String key = testUsers.bearer();
        var reordered = new ArrayList<>(ids(key));
        long interested = reordered.removeFirst();
        long writing = reordered.getFirst();
        reordered.add(interested);
        mvc.perform(json(put(PATH + "/order"), key, "{\"ids\":" + reordered + "}"))
                .andExpect(status().isOk());
        assertEquals(interested, number(register(key), "$.statusId"));

        mvc.perform(json(patch(PATH + "/" + interested), key, input("관심", "gray", "in_progress")))
                .andExpect(status().isOk());
        assertEquals(writing, number(register(key), "$.statusId"));
    }

    private ResultActions defaults(String key) throws Exception {
        return list(key).andExpect(header().string(CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$[*].name", contains("관심", "작성 중", "서류 제출", "서류 합격", "면접 합격",
                        "최종 합격", "서류 불합격", "면접 불합격", "지원 취소")))
                .andExpect(jsonPath("$[*].color", contains("gray", "ochre", "blue", "purple", "purple",
                        "green", "red", "red", "gray")))
                .andExpect(jsonPath("$[*].group", contains("not_started", "in_progress", "in_progress", "in_progress",
                        "in_progress", "done", "done", "done", "done")))
                .andExpect(jsonPath("$[0].id").isNumber());
    }

    private ResultActions list(String key) throws Exception {
        return mvc.perform(get(PATH).header(AUTHORIZATION, key)).andExpect(status().isOk());
    }

    private List<Long> ids(String key) throws Exception {
        List<Number> ids = JsonPath.read(body(list(key).andReturn()), "$[*].id");
        return ids.stream().map(Number::longValue).toList();
    }

    private long add(String key, String name) throws Exception {
        return number(mvc.perform(json(post(PATH), key, input(name, "blue", "in_progress")))
                .andExpect(status().isCreated()).andReturn(), "$.id");
    }

    private MvcResult register(String key) throws Exception {
        return mvc.perform(json(post(APPLICATIONS), key, "{\"company\":\"회사\",\"role\":\"백엔드\"}"))
                .andExpect(status().isCreated()).andReturn();
    }

    private static String input(String name, String color, String group) {
        return """
                {"name":"%s","color":"%s","group":"%s"}
                """.formatted(name, color, group);
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String key, String body) {
        return request.header(AUTHORIZATION, key).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private static long number(MvcResult result, String path) throws Exception {
        return ((Number) JsonPath.read(body(result), path)).longValue();
    }

    private static String body(MvcResult result) throws Exception {
        return result.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }
}
