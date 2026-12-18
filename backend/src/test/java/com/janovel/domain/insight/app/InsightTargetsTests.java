package com.janovel.domain.insight.app;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.app.PostingCache;
import com.janovel.domain.application.app.PostingKeys;
import com.janovel.domain.application.dto.ImportedPosting;
import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.global.exception.CustomException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@Transactional
class InsightTargetsTests {

    @Autowired
    private InsightTargets targets;
    @Autowired
    private PostingCache cache;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private TestUsers users;

    private final String url = "https://careers.example.com/jobs/" + UUID.randomUUID();
    private final String key = PostingKeys.key(url);

    private ImportedPosting posting(String backendBody) {
        var backend = new ImportedPosting.Position("백엔드 개발", "2026-12-24", "", "fixed",
                List.of(new ImportedPosting.Section("주요 업무", backendBody)), List.of(), List.of());
        var data = new ImportedPosting.Position("데이터 엔지니어", "2026-12-24", "", "fixed",
                List.of(new ImportedPosting.Section("주요 업무", "파이프라인")), List.of(), List.of());
        return new ImportedPosting("㈜샘플", "", "2026-12-24", "", "fixed",
                List.of(new ImportedPosting.Section("회사 소개", "소개")), List.of("서류"), List.of(),
                List.of(backend, data), "본문");
    }

    private void savePosting(ImportedPosting payload, String hash) {
        cache.save(key, url, payload, hash, "v1", Instant.now(), Instant.now().plusSeconds(3600));
    }

    private long application(long userId, String company, String role, String sourceUrl, String deadline) {
        long status = jdbc.sql("SELECT id FROM application_statuses WHERE user_id = :userId AND position = 1")
                .param("userId", userId).query(Long.class).optional()
                .orElseGet(() -> jdbc.sql("""
                        INSERT INTO application_statuses (user_id, name, color, "group", position)
                        VALUES (:userId, '관심', 'gray', 'not_started', 1) RETURNING id
                        """).param("userId", userId).query(Long.class).single());
        return jdbc.sql("""
                INSERT INTO applications (user_id, company, role, source_url, source_text, deadline_date, status_id)
                VALUES (:userId, :company, :role, :url, '지원 건 본문', CAST(:deadline AS date), :status) RETURNING id
                """).param("userId", userId).param("company", company).param("role", role).param("url", sourceUrl)
                .param("deadline", deadline).param("status", status).query(Long.class).single();
    }

    @Test
    @DisplayName("링크 공고는 직무로 공유 키를 만들고 입력은 공고에서 가져온다")
    void linkPostingSharesByRole() {
        long user = users.create();
        savePosting(posting("API"), "h1");
        long id = application(user, "샘플", " 백엔드  개발 ", url, null);

        var target = targets.resolve(user, id);
        assertTrue(target.shared());
        assertEquals(key, target.postingKey());
        assertEquals("백엔드 개발", target.roleKey());
        assertNull(target.applicationId());
        assertEquals("샘플", target.companyKey());
        assertEquals(LocalDate.of(2026, 12, 24), target.deadline());
        assertEquals(List.of(new ImportedPosting.Section("회사 소개", "소개"),
                new ImportedPosting.Section("주요 업무", "API")), target.input().sections());

        jdbc.sql("INSERT INTO application_sections (application_id, title, body, position) VALUES (:id, '다른', '글', 1)")
                .param("id", id).update();
        assertEquals(target.inputHash(), targets.resolve(user, id).inputHash());
        assertTrue(targets.sharedFor(user, id).isPresent());
    }

    @Test
    @DisplayName("입력 해시는 공고 해시와 직무로만 정해진다")
    void inputHashUsesPostingHashAndRole() {
        long user = users.create();
        savePosting(posting("API"), "h1");
        long id = application(user, "샘플", "백엔드 개발", url, null);
        String first = targets.resolve(user, id).inputHash();

        savePosting(posting("API"), "h2");
        String changedHash = targets.resolve(user, id).inputHash();
        assertNotEquals(first, changedHash);

        savePosting(posting("API"), "h2");
        jdbc.sql("UPDATE postings SET payload = replace(payload::text, '파이프라인', '배치')::jsonb WHERE posting_key = :k")
                .param("k", key).update();
        assertEquals(changedHash, targets.resolve(user, id).inputHash());
    }

    @Test
    @DisplayName("직무가 하나뿐인 공고는 상위 직무와 비교한다")
    void singlePositionComparesTopLevelRole() {
        long user = users.create();
        savePosting(new ImportedPosting("샘플", "서버 개발자", "2026-12-24", "", "fixed", List.of(), List.of(),
                List.of(), List.of(), "본문"), "h1");
        assertTrue(targets.resolve(user, application(user, "샘플", "서버 개발자", url, null)).shared());
        assertFalse(targets.resolve(user, application(user, "샘플", "프론트엔드", url, null)).shared());
    }

    @Test
    @DisplayName("직무가 맞지 않으면 지원 건 전용으로 만들고 입력은 지원 건에서 가져온다")
    void unmatchedRoleFallsBackToPrivate() {
        long user = users.create();
        savePosting(posting("API"), "h1");
        long id = application(user, "샘플", "프론트엔드", url, null);
        jdbc.sql("INSERT INTO application_sections (application_id, title, body, position) VALUES (:id, '업무', 'UI', 1)")
                .param("id", id).update();

        var target = targets.resolve(user, id);
        assertFalse(target.shared());
        assertEquals(id, target.applicationId());
        assertNull(target.postingKey());
        assertEquals("프론트엔드", target.input().role());
        assertEquals(List.of(new ImportedPosting.Section("업무", "UI")), target.input().sections());
        assertEquals("지원 건 본문", target.input().sourceText());
        assertTrue(targets.sharedFor(user, id).isEmpty());
    }

    @Test
    @DisplayName("링크가 없는 이미지 지원 건은 회사·직무·마감이 같은 완료된 공유 인사이트에 맞춘다")
    void imageMatchesSharedInsightByCompanyRoleDeadline() {
        long user = users.create();
        savePosting(posting("API"), "h1");
        jdbc.sql("""
                INSERT INTO posting_insights (posting_key, role_key, company_key, deadline, payload, generated_at)
                VALUES (:k, '백엔드 개발', '샘플', DATE '2026-12-24', '{}'::jsonb, now())
                """).param("k", key).update();

        var matched = targets.resolve(user, application(user, "㈜샘플", "백엔드 개발", null, "2026-12-24"));
        assertTrue(matched.shared());
        assertEquals(key, matched.postingKey());
        assertFalse(targets.resolve(user, application(user, "㈜샘플", "백엔드 개발", null, "2026-12-25")).shared());
        assertFalse(targets.resolve(user, application(user, "㈜샘플", "백엔드 개발", null, null)).shared());
    }

    @Test
    @DisplayName("공고 상세 주소가 아닌 링크는 예외 없이 전용으로 다룬다")
    void invalidSourceUrlFallsBackToPrivate() {
        long user = users.create();
        var target = targets.resolve(user, application(user, "샘플", "백엔드 개발", "https://example.com/", null));
        assertFalse(target.shared());
    }

    @Test
    @DisplayName("다른 사용자의 지원 건은 찾을 수 없다")
    void otherUsersApplicationIsNotFound() {
        long owner = users.create();
        long other = users.create();
        long id = application(owner, "샘플", "백엔드 개발", null, null);
        var failure = assertThrows(CustomException.class, () -> targets.resolve(other, id));
        assertEquals(ApplicationErrorCode.APPLICATION_NOT_FOUND, failure.getErrorCode());
    }

    @Test
    @DisplayName("작업기는 공유 행과 전용 행의 입력을 다시 계산하고 원본이 없으면 비어 있다")
    void forRowRecomputesAndEmptyWhenSourceGone() {
        long user = users.create();
        savePosting(posting("API"), "h1");
        long id = application(user, "샘플", "백엔드 개발", url, null);
        long privateId = application(user, "샘플", "프론트엔드", null, null);
        long sharedRow = jdbc.sql("INSERT INTO posting_insights (posting_key, role_key) VALUES (:k, '백엔드 개발') RETURNING id")
                .param("k", key).query(Long.class).single();
        long privateRow = jdbc.sql("INSERT INTO posting_insights (application_id) VALUES (:id) RETURNING id")
                .param("id", privateId).query(Long.class).single();
        long goneRow = jdbc.sql("INSERT INTO posting_insights (posting_key, role_key) VALUES (:k, '없는 직무') RETURNING id")
                .param("k", "c".repeat(64)).query(Long.class).single();

        assertEquals(targets.resolve(user, id), targets.forRow(sharedRow).orElseThrow());
        assertEquals(targets.resolve(user, privateId), targets.forRow(privateRow).orElseThrow());
        assertTrue(targets.forRow(goneRow).isEmpty());
    }
}
