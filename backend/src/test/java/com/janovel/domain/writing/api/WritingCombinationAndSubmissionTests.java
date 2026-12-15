package com.janovel.domain.writing.api;

import static org.hamcrest.Matchers.nullValue;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.IF_MATCH;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class WritingCombinationAndSubmissionTests {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers testUsers;

    @Test
    @DisplayName("조합하면 출처와 연결하지 않는 새 버전과 첫 스냅샷이 생기고 현재 버전이 된다")
    void combinesIntoIndependentVersion() throws Exception {
        var entry = register();

        long combined = id(send(post("/api/questions/{id}/combinations", entry.first()), entry.key(),
                "{\"body\":\"두 본문을 합친 답변\",\"description\":\" 좋은 문장만 \"}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("합친 버전"))
                .andExpect(jsonPath("$.description").value("좋은 문장만"))
                .andExpect(jsonPath("$.fromSnapshotId").value(nullValue()))
                .andExpect(jsonPath("$.draft.body").value("두 본문을 합친 답변"))
                .andExpect(jsonPath("$.draft.dirty").value(false))
                .andExpect(jsonPath("$.snapshots.length()").value(1))
                .andExpect(jsonPath("$.snapshots[0].title").value("합친 버전"))
                .andExpect(jsonPath("$.snapshots[0].description").value("좋은 문장만"))
                .andExpect(jsonPath("$.snapshots[0].parentIds").isEmpty()), "$.id");

        history(entry, entry.first()).andExpect(jsonPath("$.activeVersionId").value(combined))
                .andExpect(jsonPath("$.versions[1].draft.baseSnapshotId").isNotEmpty());
        send(post("/api/questions/{id}/combinations", entry.first()), entry.key(), "{\"body\":\"다시 합친 답변\"}")
                .andExpect(status().isCreated()).andExpect(jsonPath("$.name").value("합친 버전 2"));
    }

    @Test
    @DisplayName("조합에 입력한 이름이 겹치면 409이고 빈 본문이면 400 EMPTY_TEXT이며 다른 사용자 문항이면 404다")
    void rejectsInvalidCombination() throws Exception {
        var entry = register();

        send(post("/api/questions/{id}/combinations", entry.first()), entry.key(), "{\"body\":\"답변\",\"name\":\"기본\"}")
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("DUPLICATE_VERSION_NAME"));
        send(post("/api/questions/{id}/combinations", entry.first()), entry.key(), "{\"body\":\" \\u00a0\"}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("EMPTY_TEXT"));
        send(post("/api/questions/{id}/combinations", entry.first()), entry.key(), "{}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        send(post("/api/questions/{id}/combinations", entry.first()), register().key(), "{\"body\":\"답변\"}")
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("QUESTION_NOT_FOUND"));
        history(entry, entry.first()).andExpect(jsonPath("$.versions.length()").value(1));
    }

    @Test
    @DisplayName("연 버전을 기억하면 문항의 현재 버전과 지원 건의 마지막 문항이 바뀌고 그 문항을 지우면 마지막 문항이 비워진다")
    void remembersOpenedVersionAndQuestion() throws Exception {
        var entry = register();
        long second = id(send(post("/api/questions/{id}/versions", entry.second()), entry.key(), "{\"name\":\"짧은 안\"}"), "$.id");
        long firstVersion = activeVersion(entry, entry.first());

        application(entry).andExpect(jsonPath("$.lastQuestionId").value(nullValue()));
        send(put("/api/questions/{id}/active-version", entry.second()), entry.key(), "{\"versionId\":" + second + "}")
                .andExpect(status().isNoContent());
        history(entry, entry.second()).andExpect(jsonPath("$.activeVersionId").value(second));
        application(entry).andExpect(jsonPath("$.lastQuestionId").value(entry.second()));
        mvc.perform(get("/api/applications").header(AUTHORIZATION, entry.key()))
                .andExpect(jsonPath("$[0].lastQuestionId").value(entry.second()));

        send(put("/api/questions/{id}/active-version", entry.second()), entry.key(), "{\"versionId\":" + firstVersion + "}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("VERSION_MISMATCH"));
        send(put("/api/questions/{id}/active-version", entry.second()), entry.key(), "{\"versionId\":1.5}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        send(put("/api/questions/{id}/active-version", entry.second()), register().key(), "{\"versionId\":" + second + "}")
                .andExpect(status().isNotFound());

        send(delete("/api/applications/{a}/questions/{q}", entry.applicationId(), entry.second()), entry.key(), null)
                .andExpect(status().isNoContent());
        application(entry).andExpect(jsonPath("$.lastQuestionId").value(nullValue()));
    }

    @Test
    @DisplayName("제출본은 스냅샷이나 작성 중인 글을 복사하고 원본을 고쳐도 그대로이며 직접 고치면 출처를 두고 이름만 직접 수정이 된다")
    void designatesAndRevisesSubmission() throws Exception {
        var entry = register();
        long version = activeVersion(entry, entry.first());
        long snapshot = id(send(post("/api/versions/{id}/snapshots", version), entry.key(),
                "{\"body\":\"제출할 답변\",\"revision\":0,\"title\":\"제출 전\"}").andExpect(status().isCreated()), "$.snapshot.id");

        submit(entry, "{\"snapshotId\":" + snapshot + "}").andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("제출할 답변"))
                .andExpect(jsonPath("$.sourceSnapshotId").value(snapshot))
                .andExpect(jsonPath("$.sourceVersionId").value(version))
                .andExpect(jsonPath("$.label").value("제출 전"))
                .andExpect(jsonPath("$.updatedAt").isNotEmpty());
        send(put("/api/versions/{id}/draft", version), entry.key(), "{\"body\":\"고친 초안\",\"revision\":1}")
                .andExpect(status().isOk());
        history(entry, entry.first()).andExpect(jsonPath("$.submission.body").value("제출할 답변"));

        submit(entry, "{\"versionId\":" + version + "}").andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("고친 초안"))
                .andExpect(jsonPath("$.sourceSnapshotId").value(nullValue()))
                .andExpect(jsonPath("$.label").value("작성 중 · 기본"));
        submit(entry, "{\"body\":\"제출 직전에 고친 답변\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("제출 직전에 고친 답변"))
                .andExpect(jsonPath("$.sourceVersionId").value(version))
                .andExpect(jsonPath("$.label").value("직접 수정"));
        history(entry, entry.first()).andExpect(jsonPath("$.submission.label").value("직접 수정"));
    }

    @Test
    @DisplayName("자동 저장 전 화면 본문을 버전 출처와 함께 제출본으로 남기고 버전 본문은 그대로 둔다")
    void designatesVisibleVersionBody() throws Exception {
        var entry = register();
        long version = activeVersion(entry, entry.first());
        send(put("/api/versions/{id}/draft", version), entry.key(), "{\"body\":\"서버에 먼저 저장한 답변\",\"revision\":0}")
                .andExpect(status().isOk());

        submit(entry, "{\"versionId\":" + version + ",\"versionBody\":\"화면에서 방금 고친 제 답변\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("화면에서 방금 고친 제 답변"))
                .andExpect(jsonPath("$.sourceVersionId").value(version));
        history(entry, entry.first()).andExpect(jsonPath("$.versions[0].draft.body").value("서버에 먼저 저장한 답변"));

        submit(entry, "{\"versionBody\":\"출처 없는 답변\"}").andExpect(status().isBadRequest());
        submit(entry, "{\"versionId\":" + version + ",\"versionBody\":12}").andExpect(status().isBadRequest());
        submit(entry, "{\"versionId\":" + activeVersion(entry, entry.second()) + ",\"versionBody\":\"다른 문항\"}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("VERSION_MISMATCH"));
    }

    @Test
    @DisplayName("제출본이 없을 때 본문만 고치면 409이고 출처를 하나만 보내지 않거나 빈 본문이거나 다른 문항 기록이면 400이다")
    void rejectsInvalidSubmission() throws Exception {
        var entry = register();
        long version = activeVersion(entry, entry.first());
        long otherSnapshot = id(send(post("/api/versions/{id}/snapshots", activeVersion(entry, entry.second())), entry.key(),
                "{\"body\":\"다른 문항 답변\",\"revision\":0}"), "$.snapshot.id");

        submit(entry, "{\"body\":\"바로 고친 답변\"}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("SUBMISSION_REQUIRED"));
        submit(entry, "{}").andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        submit(entry, "{\"versionId\":" + version + ",\"body\":\"답변\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        submit(entry, "{\"versionId\":" + version + "}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("EMPTY_TEXT"));
        submit(entry, "{\"snapshotId\":" + otherSnapshot + "}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("SNAPSHOT_MISMATCH"));
        submit(entry, "{\"versionId\":" + activeVersion(entry, entry.second()) + "}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("VERSION_MISMATCH"));
        history(entry, entry.first()).andExpect(jsonPath("$.submission").value(nullValue()));
    }

    @Test
    @DisplayName("먼저 수정한 제출본을 이전 갱신 시각으로 수정·교체·해제하거나 미지정으로 보고 덮어쓸 수 없다")
    void protectsNewerSubmission() throws Exception {
        var entry = register();
        long version = activeVersion(entry, entry.first());
        String designate = "{\"versionId\":" + version + ",\"versionBody\":\"처음 지정\"}";
        String path = "/api/questions/{id}/submission";
        send(put(path, entry.first()).header(IF_MATCH, "\"none\""), entry.key(), designate)
                .andExpect(status().isOk());
        String old = JsonPath.read(send(get("/api/applications/{id}/submissions", entry.applicationId()), entry.key(), null)
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8), "$[0].updatedAt");

        var saved = send(put(path, entry.first()).header(IF_MATCH, "\"" + old + "\""), entry.key(), "{\"body\":\"A의 수정\"}")
                .andExpect(status().isOk());
        String latest = JsonPath.read(saved.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8), "$.updatedAt");
        for (String body : new String[]{"{\"body\":\"B의 수정\"}", designate}) {
            send(put(path, entry.first()).header(IF_MATCH, old), entry.key(), body)
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("SUBMISSION_CONFLICT"));
        }
        send(put(path, entry.first()).header(IF_MATCH, "none"), entry.key(), designate)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("SUBMISSION_CONFLICT"));
        send(delete(path, entry.first()).header(IF_MATCH, old), entry.key(), null)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("SUBMISSION_CONFLICT"));
        history(entry, entry.first()).andExpect(jsonPath("$.submission.body").value("A의 수정"));

        send(delete(path, entry.first()).header(IF_MATCH, "\"" + latest + "\""), entry.key(), null)
                .andExpect(status().isNoContent());
        send(put(path, entry.first()).header(IF_MATCH, latest), entry.key(), designate)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("SUBMISSION_CONFLICT"));
        history(entry, entry.first()).andExpect(jsonPath("$.submission").value(nullValue()));
    }

    @Test
    @DisplayName("제출본 지정과 해제는 미지정 여부나 갱신 시각을 보내지 않거나 잘못 보내면 거절한다")
    void requiresSubmissionVersion() throws Exception {
        var entry = register();
        long version = activeVersion(entry, entry.first());
        String path = "/api/questions/{id}/submission";
        for (String tag : new String[]{null, "", "*", "invalid"}) {
            var change = put(path, entry.first());
            var clear = delete(path, entry.first());
            if (tag != null) {
                change.header(IF_MATCH, tag);
                clear.header(IF_MATCH, tag);
            }
            send(change, entry.key(), "{\"versionId\":" + version + ",\"versionBody\":\"지정 시도\"}")
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
            send(clear, entry.key(), null)
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_VERSION"));
        }
        history(entry, entry.first()).andExpect(jsonPath("$.submission").value(nullValue()));
    }

    @Test
    @DisplayName("제출본을 해제하면 비워지고 미지정 상태로 다시 해제해도 204이며 다른 사용자는 지정·해제 모두 404다")
    void clearsSubmission() throws Exception {
        var entry = register();
        long version = activeVersion(entry, entry.first());
        send(put("/api/versions/{id}/draft", version), entry.key(), "{\"body\":\"초안 답변\",\"revision\":0}");
        submit(entry, "{\"versionId\":" + version + "}").andExpect(status().isOk());
        var other = register();

        send(put("/api/questions/{id}/submission", entry.first()).header(IF_MATCH, "none"), other.key(), "{\"versionId\":" + version + "}")
                .andExpect(status().isNotFound());
        send(delete("/api/questions/{id}/submission", entry.first()).header(IF_MATCH, "none"), other.key(), null).andExpect(status().isNotFound());
        history(entry, entry.first()).andExpect(jsonPath("$.submission.body").value("초안 답변"));

        send(delete("/api/questions/{id}/submission", entry.first()).header(IF_MATCH, submissionVersion(entry)), entry.key(), null)
                .andExpect(status().isNoContent());
        send(delete("/api/questions/{id}/submission", entry.first()).header(IF_MATCH, "none"), entry.key(), null)
                .andExpect(status().isNoContent());
        history(entry, entry.first()).andExpect(jsonPath("$.submission").value(nullValue()));
    }

    @Test
    @DisplayName("공통 문항에서 버전과 스냅샷을 만들고 조합한 뒤 마지막으로 연 글을 다시 읽는다")
    void writesAndOpensTemplateVersions() throws Exception {
        String key = testUsers.bearer();
        long question = addTemplateQuestion(key);
        long version = id(send(post("/api/questions/{id}/versions", question), key, "{\"name\":\"짧은 안\"}")
                .andExpect(status().isCreated()), "$.id");
        send(post("/api/versions/{id}/snapshots", version), key,
                "{\"body\":\"짧은 답변\",\"revision\":0}").andExpect(status().isCreated());
        long combination = id(send(post("/api/questions/{id}/combinations", question), key,
                "{\"body\":\"합친 답변\"}").andExpect(status().isCreated()), "$.id");
        send(put("/api/questions/{id}/active-version", question), key, "{\"versionId\":" + combination + "}")
                .andExpect(status().isNoContent());

        send(get("/api/me/essay-template"), key, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.questions[0].draftBody").value("합친 답변"))
                .andExpect(jsonPath("$.lastQuestionId").value(question)).andExpect(jsonPath("$.version").value(1));
        send(get("/api/questions/{id}/writing", question), key, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.activeVersionId").value(combination))
                .andExpect(jsonPath("$.versions[1].snapshots[0].body").value("짧은 답변"))
                .andExpect(jsonPath("$.submission").value(nullValue()));
    }

    @Test
    @DisplayName("다른 사용자의 공통 문항·버전·스냅샷은 404로 응답한다")
    void hidesTemplateWritingFromOthers() throws Exception {
        String owner = testUsers.bearer();
        String other = testUsers.bearer();
        long question = addTemplateQuestion(owner);
        long version = id(send(get("/api/questions/{id}/writing", question), owner, null), "$.activeVersionId");
        long snapshot = id(send(post("/api/versions/{id}/snapshots", version), owner,
                "{\"body\":\"내 글\",\"revision\":0}"), "$.snapshot.id");

        send(get("/api/questions/{id}/writing", question), other, null).andExpect(status().isNotFound());
        send(put("/api/versions/{id}/draft", version), other, "{\"body\":\"다른 글\",\"revision\":1}")
                .andExpect(status().isNotFound());
        send(delete("/api/snapshots/{id}", snapshot), other, null).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("공통 문항의 제출본 지정과 해제는 400으로 거절한다")
    void disallowsTemplateSubmissions() throws Exception {
        String key = testUsers.bearer();
        long question = addTemplateQuestion(key);
        long version = id(send(get("/api/questions/{id}/writing", question), key, null), "$.activeVersionId");

        send(put("/api/questions/{id}/submission", question).header(IF_MATCH, "none"), key, "{\"versionId\":" + version + "}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("SUBMISSION_NOT_ALLOWED"));
        send(delete("/api/questions/{id}/submission", question).header(IF_MATCH, "none"), key, null)
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("SUBMISSION_NOT_ALLOWED"));
    }

    @Test
    @DisplayName("지원 건의 제출본 목록은 지정한 문항만 문항 순서대로 보여 준다")
    void readsOnlyDesignatedSubmissionsInQuestionOrder() throws Exception {
        String key = testUsers.bearer();
        String registered = send(post("/api/applications"), key, """
                {"company":"예시 회사","role":"백엔드","questions":[
                    {"prompt":"지원 동기"},{"prompt":"협업 경험"},{"prompt":"입사 후 포부"}
                ]}
                """).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        long applicationId = number(registered, "$.id");
        long second = number(registered, "$.questions[1].id");
        long third = number(registered, "$.questions[2].id");
        String path = "/api/applications/{id}/submissions";

        send(get(path, applicationId), key, null).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());

        long thirdVersion = id(send(get("/api/questions/{id}/writing", third), key, null), "$.activeVersionId");
        send(put("/api/questions/{id}/submission", third).header(IF_MATCH, "none"), key,
                "{\"versionId\":" + thirdVersion + ",\"versionBody\":\"세 번째 답변\"}")
                .andExpect(status().isOk());

        long secondVersion = id(send(get("/api/questions/{id}/writing", second), key, null), "$.activeVersionId");
        long snapshot = id(send(post("/api/versions/{id}/snapshots", secondVersion), key,
                "{\"body\":\"두 번째 답변\",\"revision\":0,\"title\":\"제출 전\"}"), "$.snapshot.id");
        send(put("/api/questions/{id}/submission", second).header(IF_MATCH, "none"), key, "{\"snapshotId\":" + snapshot + "}")
                .andExpect(status().isOk());

        send(get(path, applicationId), key, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].questionId").value(second)).andExpect(jsonPath("$[0].position").value(2))
                .andExpect(jsonPath("$[0].prompt").value("협업 경험")).andExpect(jsonPath("$[0].body").value("두 번째 답변"))
                .andExpect(jsonPath("$[0].label").value("제출 전"))
                .andExpect(jsonPath("$[0].sourceVersionId").value(secondVersion))
                .andExpect(jsonPath("$[0].sourceSnapshotId").value(snapshot))
                .andExpect(jsonPath("$[0].updatedAt").isNotEmpty())
                .andExpect(jsonPath("$[1].questionId").value(third)).andExpect(jsonPath("$[1].position").value(3))
                .andExpect(jsonPath("$[1].body").value("세 번째 답변"))
                .andExpect(jsonPath("$[1].sourceSnapshotId").value(nullValue()));
    }

    @Test
    @DisplayName("제출본 목록은 없거나 다른 사용자의 지원 건이면 404로 응답한다")
    void doesNotExposeSubmissionsFromOtherApplications() throws Exception {
        var entry = register();

        send(get("/api/applications/{id}/submissions", entry.applicationId()), testUsers.bearer(), null)
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
        send(get("/api/applications/{id}/submissions", 999999999L), entry.key(), null)
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error").value("APPLICATION_NOT_FOUND"));
    }

    private long addTemplateQuestion(String key) throws Exception {
        return id(send(post("/api/me/essay-template/questions").header(IF_MATCH, "0"), key, "{\"prompt\":\"지원 동기\"}")
                .andExpect(status().isOk()), "$.id");
    }

    private Entry register() throws Exception {
        var bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        String key = testUsers.bearer();
        var body = mvc.perform(post("/api/applications").header(AUTHORIZATION, key)
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"company":"예시 회사","role":"백엔드","questions":[{"prompt":"지원 동기"},{"prompt":"협업 경험"}]}
                                """))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        return new Entry(key, number(body, "$.id"), number(body, "$.questions[0].id"), number(body, "$.questions[1].id"));
    }

    private ResultActions history(Entry entry, long questionId) throws Exception {
        return mvc.perform(get("/api/questions/{id}/writing", questionId).header(AUTHORIZATION, entry.key()))
                .andExpect(status().isOk());
    }

    private ResultActions application(Entry entry) throws Exception {
        return mvc.perform(get("/api/applications/{id}", entry.applicationId()).header(AUTHORIZATION, entry.key()))
                .andExpect(status().isOk());
    }

    private long activeVersion(Entry entry, long questionId) throws Exception {
        return id(history(entry, questionId), "$.activeVersionId");
    }

    private ResultActions submit(Entry entry, String body) throws Exception {
        return send(put("/api/questions/{id}/submission", entry.first()).header(IF_MATCH, submissionVersion(entry)), entry.key(), body);
    }

    private String submissionVersion(Entry entry) throws Exception {
        String json = history(entry, entry.first()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        return JsonPath.read(json, "$.submission") == null ? "none" : JsonPath.read(json, "$.submission.updatedAt");
    }

    private ResultActions send(MockHttpServletRequestBuilder request, String key, String body) throws Exception {
        request.header(AUTHORIZATION, key);
        if (body != null) {
            request.contentType(MediaType.APPLICATION_JSON).content(body);
        }
        return mvc.perform(request);
    }

    private static long id(ResultActions result, String path) throws Exception {
        return number(result.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8), path);
    }

    private static long number(String json, String path) {
        return ((Number) JsonPath.read(json, path)).longValue();
    }

    private record Entry(String key, long applicationId, long first, long second) {
    }
}
