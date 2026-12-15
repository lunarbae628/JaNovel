package com.janovel.domain.mcp.server;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.writing.app.EssayTemplateService;
import com.janovel.domain.writing.dto.DraftWrite;
import com.janovel.domain.writing.dto.SubmissionChange;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Import;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Import({TestcontainersConfiguration.class, TestUsers.class})
class McpWritingTests extends McpEssaySupport {
    @Autowired EssayTemplateService templates;

    @Test
    @DisplayName("자소서 권한으로 내 지원 건과 공통 문항을 찾고 작성 이력을 읽되 제출본과 다른 계정은 가린다")
    void questionsAndHistory() throws Exception {
        long user = users.create();
        var app = application(user);
        var token = connect(user, "writing.manage").access();
        var q = app.questions().getFirst().id();
        var args = Map.of("applicationId", app.id());
        assertEquals(app.id(), read(token, "list_applications", Map.of()).get(0).get("id").asLong());
        assertEquals(q, read(token, "list_essay_questions", args).at("/0/id").asLong());
        templates.add(user, 0, new ApplicationRegistration.Question("공통 문항", 900, null));
        assertEquals("공통 문항", read(token, "list_essay_questions", Map.of()).at("/0/prompt").asString());
        long v = writing.find(user, q).activeVersionId();
        writing.changeSubmission(user, q, new SubmissionChange(null, v, null, "제출본 비공개"), "none");
        var history = read(token, "list_writing_history", Map.of("questionId", q));
        assertEquals("미제출 본문", history.at("/versions/0/draft/body").asString());
        assertFalse(history.toString().contains("제출본 비공개"));
        denied(token, "list_submissions", args);
        denied(connect(user, "submissions.read").access(), "list_writing_history", Map.of("questionId", q));
        var other = connect(users.create(), "writing.manage").access();
        denied(other, "list_essay_questions", args);
        denied(other, "list_writing_history", Map.of("questionId", q));
        denied(other, "update_writing_draft", Map.of("versionId", v, "revision", 0, "body", "바꿈"));
        denied(other, "create_writing_version", Map.of("questionId", q, "name", "다른 계정"));
    }

    @Test
    @DisplayName("기존 버전 수정 전 원문을 한 번만 남기고 웹 저장 뒤 늦은 수정과 스냅샷 요청을 막는다")
    void preserveAndConflict() throws Exception {
        long user = users.create();
        long q = application(user).questions().getFirst().id();
        long v = writing.find(user, q).activeVersionId();
        var token = connect(user, "writing.manage").access();
        var args = Map.of("versionId", v, "revision", 0, "body", "수정한 내용");
        denied(connect(user, "schedule.add").access(), "update_writing_draft", args);
        var updated = read(token, "update_writing_draft", args);
        long revision = updated.get("revision").asLong();
        var version = writing.find(user, q).versions().getFirst();
        assertEquals("미제출 본문", version.snapshots().getFirst().body());
        assertEquals("수정한 내용", version.draft().body());
        assertEquals(version.draft().revision(), revision);
        denied(token, "update_writing_draft", args);
        denied(token, "update_writing_draft", Map.of("versionId", v, "revision", revision, "body", " "));
        var snapshot = read(token, "create_snapshot", Map.of("versionId", v, "revision", revision, "title", "수정본"));
        assertEquals("수정한 내용", snapshot.at("/snapshot/body").asString());
        long next = snapshot.at("/draft/revision").asLong();
        var second = read(token, "update_writing_draft", Map.of("versionId", v, "revision", next, "body", "한 번 더"));
        long old = second.get("revision").asLong();
        writing.saveDraft(user, v, new DraftWrite("웹에서 먼저 저장", old));
        denied(token, "create_snapshot", Map.of("versionId", v, "revision", old));
        denied(token, "update_writing_draft", Map.of("versionId", v, "revision", old, "body", "늦은 글"));
        var current = writing.find(user, q).versions().getFirst();
        assertEquals("웹에서 먼저 저장", current.draft().body());
        assertEquals(2, current.snapshots().size());
    }

    @Test
    @DisplayName("스냅샷에서 새 버전을 만들고 제목과 설명을 바꿔도 원문이 남고 같은 이름의 재전송은 거절한다")
    void branchAndRename() throws Exception {
        long user = users.create();
        long q = application(user).questions().getFirst().id();
        long v = writing.find(user, q).activeVersionId();
        String token = connect(user, "writing.manage").access();
        long snapshot = read(token, "create_snapshot", Map.of("versionId", v, "revision", 0)).at("/snapshot/id").asLong();
        var args = Map.of("questionId", q, "fromSnapshotId", snapshot, "name", "다른 안", "body", "다른 내용");
        long branch = read(token, "create_writing_version", args).get("id").asLong();
        denied(token, "create_writing_version", args);
        denied(token, "create_writing_version", Map.of("questionId", q, "name", "  "));
        denied(token, "create_writing_version", Map.of("questionId", q, "name", "다른 문항", "fromSnapshotId", -1));
        read(token, "update_writing_version", Map.of("versionId", branch, "name", "새 이름", "description", "설명"));
        read(token, "update_snapshot", Map.of("snapshotId", snapshot, "title", "원문", "description", "설명"));
        var versions = writing.find(user, q).versions();
        assertEquals(2, versions.size());
        assertEquals(snapshot, versions.getLast().fromSnapshotId());
        assertEquals("다른 내용", versions.getLast().draft().body());
        assertEquals("새 이름", versions.getLast().name());
        assertEquals("원문", versions.getFirst().snapshots().getFirst().title());
        assertEquals("미제출 본문", versions.getFirst().snapshots().getFirst().body());
        assertEquals("미제출 본문", versions.getFirst().draft().body());
    }

    @Test
    @DisplayName("별도 권한으로만 제출본을 지정·교체·직접 수정하고 원본과 제출본이 각각 바뀌면 덮어쓰지 않는다")
    void submissions() throws Exception {
        long user = users.create();
        var app = application(user);
        long q = app.questions().getFirst().id();
        long v = writing.find(user, q).activeVersionId();
        var token = connect(user, "writing.manage", "submissions.change").access();
        var args = Map.of("questionId", q, "versionId", v, "revision", 0, "expectedUpdatedAt", "none");
        denied(connect(user, "writing.manage", "submissions.read").access(), "update_submission", args);
        denied(connect(user, "submissions.change").access(), "update_submission", args);
        denied(connect(users.create(), "writing.manage", "submissions.change").access(), "update_submission", args);
        writing.saveDraft(user, v, new DraftWrite("최신 글", 0L));
        denied(token, "update_submission", args);
        assertNull(writing.find(user, q).submission());
        var set = read(token, "update_submission", Map.of("questionId", q, "versionId", v, "revision", 1, "expectedUpdatedAt", "none"));
        assertEquals("최신 글", set.get("body").asString());
        var now = read(token, "list_submissions", Map.of("applicationId", app.id())).at("/submissions/0/updatedAt").asString();
        var patch = Map.of("questionId", q, "body", "새 제출본", "expectedUpdatedAt", now);
        var changed = read(token, "update_submission", patch);
        assertEquals("새 제출본", changed.get("body").asString());
        var snapshot = read(token, "create_snapshot", Map.of("versionId", v, "revision", 1)).at("/snapshot/id").asLong();
        var fromSnapshot = read(token, "update_submission", Map.of("questionId", q, "snapshotId", snapshot,
                "expectedUpdatedAt", changed.get("updatedAt").asString()));
        assertEquals(snapshot, fromSnapshot.get("sourceSnapshotId").asLong());
        writing.changeSubmission(user, q, new SubmissionChange(null, null, "웹 수정", null), fromSnapshot.get("updatedAt").asString());
        denied(token, "update_submission", patch);
        assertEquals("웹 수정", writing.find(user, q).submission().body());
        assertEquals("최신 글", writing.find(user, q).versions().getFirst().draft().body());
    }
}
