package com.janovel.domain.schedule.api;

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
import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class ScheduleItemControllerTests {

    private static final String PERSONAL = """
            {"kind":"task","title":"코테 연습","startDate":"2026-12-10","endDate":"2026-12-10",
             "repeat":"daily","repeatUntil":"2026-12-20","completedDates":["2026-12-10"],
             "skippedDates":["2026-12-11"],"color":"green","note":""}
            """;

    private static final String REPLACEMENT = """
            {"replacementId":"single","replacement":{"kind":"task","title":"바꾼 연습",
             "startDate":"2026-12-12","endDate":"2026-12-12","completedDates":["2026-12-12"]}}
            """;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcClient jdbc;

    private ResultActions putItem(String key, String clientId, String body, String ifMatch) throws Exception {
        var request = put("/api/schedule-items/" + clientId).header(AUTHORIZATION, key)
                .contentType(MediaType.APPLICATION_JSON).content(body);
        request.header(IF_MATCH, ifMatch == null ? "0" : ifMatch);
        return mvc.perform(request);
    }

    private ResultActions replace(String key, String date, String body, String version) throws Exception {
        var request = put("/api/schedule-items/series/occurrences/" + date).header(AUTHORIZATION, key)
                .contentType(MediaType.APPLICATION_JSON).content(body);
        if (version != null) request.header(IF_MATCH, version);
        return mvc.perform(request);
    }

    private long register(String key) throws Exception {
        var result = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"company\":\"예시 회사\",\"role\":\"백엔드\"}"))
                .andExpect(status().isCreated()).andReturn();
        return ((Number) JsonPath.read(result.getResponse().getContentAsString(StandardCharsets.UTF_8), "$.id")).longValue();
    }

    private static String interview(long applicationId) {
        return """
                {"applicationId":%d,"kind":"event","type":"면접","title":"기술 면접","startDate":null,"endDate":null}
                """.formatted(applicationId);
    }

    @Test
    @DisplayName("개인 일정을 만들고 목록에서 받는다")
    void createsPersonalItemAndLists() throws Exception {
        var key = testUsers.bearer();

        putItem(key, "item-1", PERSONAL, null).andExpect(status().isOk()).andExpect(header().string(ETAG, "\"1\""));

        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key)).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].clientId").value("item-1"))
                .andExpect(jsonPath("$[0].completedDates[0]").value("2026-12-10"))
                .andExpect(jsonPath("$[0].skippedDates[0]").value("2026-12-11"))
                .andExpect(jsonPath("$[0].applicationId").value((Object) null));
    }

    @Test
    @DisplayName("반복 회차를 한 번만 제외하고 완료한 날을 옮긴 단일 일정과 원본의 새 버전을 반환한다")
    void replacesOneOccurrence() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "series", PERSONAL.replace("daily", "weekly"), "0").andExpect(status().isOk());

        replace(key, "2026-12-10", REPLACEMENT, "\"1\"").andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"2\""))
                .andExpect(jsonPath("$.original.clientId").value("series"))
                .andExpect(jsonPath("$.original.version").value(2))
                .andExpect(jsonPath("$.original.repeat").value("weekly"))
                .andExpect(jsonPath("$.original.skippedDates[0]").value("2026-12-11"))
                .andExpect(jsonPath("$.original.skippedDates[1]").value("2026-12-10"))
                .andExpect(jsonPath("$.replacement.clientId").value("single"))
                .andExpect(jsonPath("$.replacement.version").value(1))
                .andExpect(jsonPath("$.replacement.repeat").value("none"))
                .andExpect(jsonPath("$.replacement.completedDates[0]").value("2026-12-12"));

        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].skippedDates[1]").value("2026-12-10"))
                .andExpect(jsonPath("$[1].title").value("바꾼 연습"));
    }

    @Test
    @DisplayName("다른 계정의 일정이나 먼저 수정한 원본은 회차를 제외하거나 새 일정을 만들지 않는다")
    void rejectsStaleAndForeignOccurrences() throws Exception {
        var owner = testUsers.bearer();
        var other = testUsers.bearer();
        putItem(owner, "series", PERSONAL, "0").andExpect(status().isOk());
        putItem(owner, "series", PERSONAL.replace("코테 연습", "최신 일정"), "1").andExpect(status().isOk());

        replace(other, "2026-12-10", REPLACEMENT, "2").andExpect(status().isConflict());
        replace(owner, "2026-12-10", REPLACEMENT, "1").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("SCHEDULE_CONFLICT"));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, other)).andExpect(jsonPath("$", hasSize(0)));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, owner))
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].title").value("최신 일정"))
                .andExpect(jsonPath("$[0].version").value(2))
                .andExpect(jsonPath("$[0].skippedDates", hasSize(1)));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @DisplayName("새 일정 번호가 이미 쓰이면 먼저 처리한 원본 회차 제외도 롤백한다")
    void duplicateReplacementRollsBackExclusion() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "series", PERSONAL, "0").andExpect(status().isOk());
        putItem(key, "single", PERSONAL, "0").andExpect(status().isOk());

        replace(key, "2026-12-10", REPLACEMENT, "1").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("SCHEDULE_CONFLICT"));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].version").value(1))
                .andExpect(jsonPath("$[0].skippedDates", hasSize(1)))
                .andExpect(jsonPath("$[1].title").value("코테 연습"));
    }

    @Test
    @DisplayName("회차 수정은 원본 양수 버전과 반복하지 않는 개인 일정이 필요하다")
    void validatesOccurrenceRequest() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "series", PERSONAL, "0").andExpect(status().isOk());
        replace(key, "2026-12-10", REPLACEMENT, null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        replace(key, "2026-12-10", REPLACEMENT, "0").andExpect(status().isBadRequest());
        replace(key, "2026-12-10", REPLACEMENT.replace("바꾼 연습", " "), "1").andExpect(status().isBadRequest());
        replace(key, "2026-12-10", REPLACEMENT.replace("\"kind\"", "\"repeat\":\"weekly\",\"kind\""), "1")
                .andExpect(status().isBadRequest());
        replace(key, "2026-12-10", REPLACEMENT.replace("\"kind\":\"task\"", "\"applicationId\":1,\"kind\":\"event\""), "1")
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$", hasSize(1))).andExpect(jsonPath("$[0].version").value(1));
    }

    @Test
    @DisplayName("건너뛴 날과 반복 범위나 요일이 맞지 않는 날에는 대체 일정을 만들지 않는다")
    void rejectsMissingOccurrences() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "series", PERSONAL.replace("daily", "weekly").replace("2026-12-11", "2026-12-17"), "0")
                .andExpect(status().isOk());
        for (var date : new String[]{"2026-12-03", "2026-12-11", "2026-12-17", "2026-12-24"}) {
            replace(key, date, REPLACEMENT, "1").andExpect(status().isConflict());
        }
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$", hasSize(1))).andExpect(jsonPath("$[0].version").value(1));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @DisplayName("이미 천 회차를 건너뛴 원본에는 새 회차를 제외하거나 대체 일정을 추가하지 않는다")
    void respectsSkippedDatesLimit() throws Exception {
        var key = testUsers.bearer();
        var dates = java.util.Collections.nCopies(1000, "\"2026-12-11\"");
        putItem(key, "series", PERSONAL.replace("\"2026-12-11\"", String.join(",", dates)), "0")
                .andExpect(status().isOk());
        replace(key, "2026-12-10", REPLACEMENT, "1").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("SCHEDULE_SKIP_LIMIT"));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$", hasSize(1))).andExpect(jsonPath("$[0].version").value(1));
    }

    @Test
    @DisplayName("버전이 다르면 409 SCHEDULE_CONFLICT로 거절한다")
    void rejectsStaleVersion() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "item-1", PERSONAL, null).andExpect(status().isOk());

        putItem(key, "item-1", PERSONAL, "\"0\"").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("SCHEDULE_CONFLICT"));
        putItem(key, "item-1", PERSONAL, "\"1\"").andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"2\""));
    }

    @Test
    @DisplayName("날짜 없는 면접 일정을 지원 건에 저장한다")
    void savesUndatedInterviewOnApplication() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);

        putItem(key, "iv-1", interview(applicationId), null).andExpect(status().isOk())
                .andExpect(jsonPath("$.applicationId").value(applicationId))
                .andExpect(jsonPath("$.startDate").value((Object) null));
    }

    @Test
    @DisplayName("일정에서 마감 유형을 새로 만들거나 다른 일정을 마감으로 바꿀 수 없다")
    void rejectsNewDeadlineType() throws Exception {
        var key = testUsers.bearer();
        var event = interview(register(key));
        var deadline = event.replace("면접", "마감");
        putItem(key, "new", deadline, null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("SCHEDULE_DEADLINE_RESERVED"));
        putItem(key, "normal", event, null).andExpect(status().isOk());
        putItem(key, "normal", deadline, "1").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("SCHEDULE_DEADLINE_RESERVED"));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key)).andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].type").value("면접")).andExpect(jsonPath("$[0].version").value(1));
    }

    @Test
    @DisplayName("기존 마감 일정은 같은 유형으로 수정할 수 있고 다른 유형으로 바꾼 뒤에는 마감으로 되돌릴 수 없다")
    void preservesExistingDeadlineType() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        var event = interview(applicationId);
        putItem(key, "legacy", event, null).andExpect(status().isOk());
        jdbc.sql("UPDATE schedule_items SET type = '마감' WHERE application_id = ?")
                .param(applicationId).update();
        var deadline = event.replace("면접", "마감");
        putItem(key, "legacy", deadline, "1").andExpect(status().isOk())
                .andExpect(jsonPath("$.type").value("마감")).andExpect(jsonPath("$.version").value(2));
        putItem(key, "legacy", deadline, "1").andExpect(status().isConflict());
        putItem(key, "legacy", event, "2").andExpect(status().isOk());
        putItem(key, "legacy", deadline, "2").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("SCHEDULE_CONFLICT"));
        putItem(key, "legacy", deadline, "3").andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("일정 API도 역전된 시각과 지원 건 체크리스트를 거절하고 지원 건의 종류 누락은 기타로 저장한다")
    void enforcesApplicationScheduleRules() throws Exception {
        var key = testUsers.bearer();
        var id = register(key);
        putItem(key, "bad-time", """
                {"kind":"event","title":"예약","startDate":"2026-12-11","endDate":"2026-12-11",
                 "startTime":"15:00","endTime":"13:00"}
                """, null).andExpect(status().isBadRequest());
        putItem(key, "bad-task", """
                {"kind":"task","title":"할 일","applicationId":%d}
                """.formatted(id), null).andExpect(status().isBadRequest());
        putItem(key, "event", """
                {"kind":"event","title":"결과 발표","applicationId":%d}
                """.formatted(id), null).andExpect(status().isOk()).andExpect(jsonPath("$.type").value("기타"));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key)).andExpect(jsonPath("$", hasSize(1)));
    }

    @Test
    @DisplayName("날짜 없는 개인 일정은 400이다")
    void rejectsUndatedPersonalItem() throws Exception {
        putItem(testUsers.bearer(), "item-1", """
                {"kind":"task","title":"할 일"}
                """, null).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }

    @Test
    @DisplayName("반복 일정은 하루짜리만 허용한다")
    void rejectsMultiDayRepeat() throws Exception {
        putItem(testUsers.bearer(), "item-1", """
                {"kind":"task","title":"할 일","startDate":"2026-12-10","endDate":"2026-12-11","repeat":"daily"}
                """, null).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    }

    @Test
    @DisplayName("다른 사용자의 지원 건을 가리키면 404다")
    void rejectsOthersApplication() throws Exception {
        var applicationId = register(testUsers.bearer());

        putItem(testUsers.bearer(), "iv-1", interview(applicationId), null).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
    }

    @Test
    @DisplayName("만든 뒤 지원 건을 바꾸면 400 SCHEDULE_APPLICATION_FIXED다")
    void rejectsApplicationChange() throws Exception {
        var key = testUsers.bearer();
        var first = register(key);
        var second = register(key);
        putItem(key, "iv-1", interview(first), null).andExpect(status().isOk());

        putItem(key, "iv-1", interview(second), "1").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("SCHEDULE_APPLICATION_FIXED"));
        putItem(key, "iv-1", PERSONAL, "1").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("SCHEDULE_APPLICATION_FIXED"));
    }

    @Test
    @DisplayName("다른 사용자의 일정은 목록에 없고 같은 clientId로 따로 만든다")
    void isolatesUsersAndClientIds() throws Exception {
        var alice = testUsers.bearer();
        var bob = testUsers.bearer();

        putItem(alice, "item-1", PERSONAL, null).andExpect(status().isOk());
        putItem(bob, "item-1", PERSONAL, null).andExpect(status().isOk()).andExpect(header().string(ETAG, "\"1\""));

        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, alice)).andExpect(jsonPath("$", hasSize(1)));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, bob)).andExpect(jsonPath("$", hasSize(1)));
    }

    @Test
    @DisplayName("지원 건 정보를 고쳐도 그 지원 건 일정 저장은 충돌하지 않는다")
    void applicationEditDoesNotConflictWithItem() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        putItem(key, "iv-1", interview(applicationId), null).andExpect(status().isOk());
        mvc.perform(put("/api/applications/" + applicationId).header(AUTHORIZATION, key)
                .contentType(MediaType.APPLICATION_JSON).content("{\"company\":\"바뀐 회사\",\"role\":\"백엔드\"}"))
                .andExpect(status().isOk());

        putItem(key, "iv-1", interview(applicationId), "\"1\"").andExpect(status().isOk());
    }

    @Test
    @DisplayName("지원 건을 지우면 그 지원 건 일정도 지워진다")
    void deletingApplicationDeletesItems() throws Exception {
        var key = testUsers.bearer();
        var applicationId = register(key);
        putItem(key, "iv-1", interview(applicationId), null).andExpect(status().isOk());

        mvc.perform(delete("/api/applications/" + applicationId).header(AUTHORIZATION, key))
                .andExpect(status().isNoContent());

        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key)).andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    @DisplayName("버전 없는 저장·삭제는 400이고 일정은 그대로다")
    void deleteIsIdempotent() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "item-1", PERSONAL, null).andExpect(status().isOk());

        mvc.perform(put("/api/schedule-items/item-1").header(AUTHORIZATION, key)
                .contentType(MediaType.APPLICATION_JSON).content(PERSONAL)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        mvc.perform(delete("/api/schedule-items/item-1").header(AUTHORIZATION, key)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key)).andExpect(jsonPath("$[0].version").value(1));
    }

    @Test
    @DisplayName("값 규칙을 어기면 400 INVALID_REQUEST다")
    void rejectsInvalidValues() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "item-1", PERSONAL.replace("green", "red"), null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        putItem(key, "item-1", PERSONAL.replace("\"task\"", "\"memo\""), null).andExpect(status().isBadRequest());
        putItem(key, "item-1", PERSONAL.replace("\"daily\"", "\"monthly\""), null).andExpect(status().isBadRequest());
        putItem(key, "item-1", PERSONAL.replace("코테 연습", " "), null).andExpect(status().isBadRequest());
        putItem(key, "bad id", PERSONAL, null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        putItem(key, "item-1", PERSONAL.replace("\"kind\"", "\"type\":\"기타메모\",\"kind\""), null)
                .andExpect(status().isBadRequest());
        putItem(key, "item-1", PERSONAL, "abc").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_VERSION"));
    }

    @Test
    @DisplayName("읽은 버전으로만 삭제하고 삭제한 일정을 수정으로 되살리지 않는다")
    void conditionalDeleteAndUpdateDoNotResurrect() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "versioned", PERSONAL, "0").andExpect(status().isOk())
                .andExpect(header().string(ETAG, "\"1\""));
        putItem(key, "versioned", PERSONAL, "1").andExpect(status().isOk());
        mvc.perform(delete("/api/schedule-items/versioned").header(AUTHORIZATION, key).header(IF_MATCH, "1"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("SCHEDULE_CONFLICT"));
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key))
                .andExpect(jsonPath("$[0].version").value(2));
        mvc.perform(delete("/api/schedule-items/versioned").header(AUTHORIZATION, key).header(IF_MATCH, "2"))
                .andExpect(status().isNoContent());
        putItem(key, "versioned", PERSONAL, "2").andExpect(status().isConflict());
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key)).andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    @DisplayName("버전 0 재생성은 소속이 달라도 충돌이고 다른 계정에는 영향을 주지 않는다")
    void createOnlyAndDeleteAreScopedToOwner() throws Exception {
        var alice = testUsers.bearer();
        var bob = testUsers.bearer();
        putItem(alice, "shared", interview(register(alice)), "0").andExpect(status().isOk());
        putItem(alice, "shared", PERSONAL, "0").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("SCHEDULE_CONFLICT"));
        mvc.perform(delete("/api/schedule-items/shared").header(AUTHORIZATION, bob).header(IF_MATCH, "1"))
                .andExpect(status().isConflict());
        putItem(bob, "shared", PERSONAL, "0").andExpect(status().isOk());
        mvc.perform(delete("/api/schedule-items/shared").header(AUTHORIZATION, bob).header(IF_MATCH, "1"))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, alice)).andExpect(jsonPath("$", hasSize(1)));
        mvc.perform(delete("/api/schedule-items/shared").header(AUTHORIZATION, alice).header(IF_MATCH, "abc"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
    }

    @Test
    @DisplayName("삭제된 일정은 양수 버전 저장으로 다시 생성되지 않는다")
    void deletedItemCannotBeUpdated() throws Exception {
        var key = testUsers.bearer();
        putItem(key, "deleted", PERSONAL, "0").andExpect(status().isOk());
        mvc.perform(delete("/api/schedule-items/deleted").header(AUTHORIZATION, key).header(IF_MATCH, "1")).andExpect(status().isNoContent());
        putItem(key, "deleted", PERSONAL, "1").andExpect(status().isConflict());
        mvc.perform(get("/api/schedule-items").header(AUTHORIZATION, key)).andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    @DisplayName("비로그인은 401이다")
    void requiresLogin() throws Exception {
        mvc.perform(get("/api/schedule-items")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("AUTH_REQUIRED"));
        mvc.perform(put("/api/schedule-items/item-1").contentType(MediaType.APPLICATION_JSON).content(PERSONAL))
                .andExpect(status().isUnauthorized());
        mvc.perform(put("/api/schedule-items/series/occurrences/2026-12-10").header(IF_MATCH, "1")
                .contentType(MediaType.APPLICATION_JSON).content(REPLACEMENT)).andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/schedule-items/item-1")).andExpect(status().isUnauthorized());
    }
}
