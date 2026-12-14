package com.janovel.domain.application.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.app.PostingCache;
import com.janovel.domain.application.app.PostingImportService;
import com.janovel.domain.application.app.PostingImportService.Extraction;
import com.janovel.domain.application.app.PostingImportService.InputCheck;
import com.janovel.domain.application.app.PostingImports;
import com.janovel.domain.application.client.PostingModelClient;
import com.janovel.domain.application.dto.ImportedPosting;
import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.global.exception.CustomException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;

/** 저장본 조회·저장은 실제 DB로, 원문 수집과 모델 호출은 `PostingImportService` mock으로 확인한다. */
@Import(TestcontainersConfiguration.class)
@SpringBootTest
class PostingImportsTests {

    private static final Instant NOW = Instant.parse("2026-12-03T03:00:00Z");

    @Autowired
    private PostingCache cache;

    @Autowired
    private JdbcTemplate jdbc;

    private final PostingImportService service = mock(PostingImportService.class);
    private final PostingModelClient model = mock(PostingModelClient.class);
    private PostingImports imports;
    private String url;

    @BeforeEach
    void setUp() {
        when(model.model()).thenReturn("gpt-test");
        imports = new PostingImports(service, cache, model, Clock.fixed(NOW, ZoneOffset.UTC));
        url = "https://careers.example.com/jobs/" + UUID.randomUUID();
    }

    private static ImportedPosting posting(String company) {
        return new ImportedPosting(company, "백엔드", "", "", "", List.of(), List.of(), List.of(), List.of(), "");
    }

    /** 원문을 읽었다고 보고 입력 해시를 `hash`로 정한다. 저장본을 쓰라고 하면 그 값을, 아니면 `fresh`를 돌려준다. */
    private void extracts(String hash, ImportedPosting fresh) {
        when(service.importPosting(anyLong(), anyString(), any(InputCheck.class))).thenAnswer(call -> {
            InputCheck check = call.getArgument(2);
            var stored = check.reuse(hash);
            return stored.map(value -> new Extraction(value, hash, true, true)).orElseGet(() -> new Extraction(fresh, hash, false, true));
        });
    }

    private Instant refreshAfter() {
        return jdbc.queryForObject("SELECT refresh_after FROM postings WHERE posting_url = ?",
                java.sql.Timestamp.class, url).toInstant();
    }

    @Test
    @DisplayName("같은 공고를 두 번 가져오면 두 번째는 원문을 읽지 않고 저장본을 돌려준다")
    void reusesWithinPeriod() {
        extracts("a".repeat(64), posting("처음"));
        assertFalse(imports.importLink(1L, url, false).reused());
        var second = imports.importLink(1L, url, false);
        assertTrue(second.reused());
        assertEquals("처음", second.posting().company());
        verify(service, times(1)).importPosting(anyLong(), anyString(), any(InputCheck.class));
        assertEquals(NOW.plusSeconds(6 * 3600), refreshAfter());
    }

    @Test
    @DisplayName("추적 값만 다른 주소는 같은 저장본을 쓴다")
    void sameKeyForTrackingParameters() {
        extracts("a".repeat(64), posting("처음"));
        imports.importLink(1L, url, false);
        assertTrue(imports.importLink(1L, url + "?utm_source=newsletter", false).reused());
        verify(service, times(1)).importPosting(anyLong(), anyString(), any(InputCheck.class));
    }

    @Test
    @DisplayName("다시 확인할 때가 지나면 원문을 읽고 입력이 같으면 모델 없이 저장본을 쓴다")
    void sameInputAfterPeriod() {
        extracts("a".repeat(64), posting("처음"));
        imports.importLink(1L, url, false);
        jdbc.update("UPDATE postings SET refresh_after = ? WHERE posting_url = ?",
                java.sql.Timestamp.from(NOW.minusSeconds(60)), url);
        extracts("a".repeat(64), posting("바뀌면 안 됨"));
        var again = imports.importLink(1L, url, false);
        assertTrue(again.reused());
        assertEquals("처음", again.posting().company());
        verify(service, times(2)).importPosting(anyLong(), anyString(), any(InputCheck.class));
        assertEquals(NOW.plusSeconds(6 * 3600), refreshAfter());
    }

    @Test
    @DisplayName("입력이 바뀌면 새 결과로 바꾼다")
    void changedInput() {
        extracts("a".repeat(64), posting("처음"));
        imports.importLink(1L, url, false);
        jdbc.update("UPDATE postings SET refresh_after = ? WHERE posting_url = ?",
                java.sql.Timestamp.from(NOW.minusSeconds(60)), url);
        extracts("b".repeat(64), posting("새 공고"));
        var again = imports.importLink(1L, url, false);
        assertFalse(again.reused());
        assertEquals("새 공고", imports.importLink(1L, url, false).posting().company());
    }

    @Test
    @DisplayName("추출기 버전이 바뀌면 다시 추출한다")
    void extractorVersionChange() {
        extracts("a".repeat(64), posting("처음"));
        imports.importLink(1L, url, false);
        when(model.model()).thenReturn("gpt-new");
        extracts("a".repeat(64), posting("새 모델"));
        var again = imports.importLink(1L, url, false);
        assertFalse(again.reused());
        assertEquals("새 모델", again.posting().company());
    }

    @Test
    @DisplayName("다시 가져오기는 저장본을 건너뛰고 새 결과로 바꾼다")
    void refreshSkipsStored() {
        extracts("a".repeat(64), posting("처음"));
        imports.importLink(1L, url, false);
        extracts("a".repeat(64), posting("다시"));
        var again = imports.importLink(1L, url, true);
        assertFalse(again.reused());
        assertEquals("다시", again.posting().company());
        assertEquals("다시", imports.importLink(1L, url, false).posting().company());
    }

    @Test
    @DisplayName("추출에 실패하면 저장하지 않고 다음 요청은 다시 추출한다")
    void failureKeepsStored() {
        extracts("a".repeat(64), posting("처음"));
        imports.importLink(1L, url, false);
        var expired = java.sql.Timestamp.from(NOW.minusSeconds(60));
        jdbc.update("UPDATE postings SET refresh_after = ? WHERE posting_url = ?", expired, url);
        when(service.importPosting(anyLong(), anyString(), any(InputCheck.class)))
                .thenThrow(new CustomException(PostingErrorCode.POSTING_TIMEOUT));
        assertThrows(CustomException.class, () -> imports.importLink(1L, url, false));
        assertEquals(expired.toInstant(), refreshAfter());
        extracts("a".repeat(64), posting("무시"));
        assertTrue(imports.importLink(1L, url, false).reused());
    }

    @Test
    @DisplayName("같은 공고를 동시에 가져와도 추출은 한 번이다")
    void concurrentRequestsShareOneExtraction() throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(service.importPosting(anyLong(), anyString(), any(InputCheck.class))).thenAnswer(call -> {
            entered.countDown();
            assertTrue(release.await(5, TimeUnit.SECONDS));
            return new Extraction(posting("동시"), "c".repeat(64), false, true);
        });
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> imports.importLink(1L, url, false));
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            var second = executor.submit(() -> imports.importLink(1L, url, true));
            Thread.sleep(200);
            release.countDown();
            assertEquals("동시", first.get(5, TimeUnit.SECONDS).posting().company());
            var joined = second.get(5, TimeUnit.SECONDS);
            assertEquals("동시", joined.posting().company());
            assertFalse(joined.reused());
        }
        verify(service, times(1)).importPosting(anyLong(), anyString(), any(InputCheck.class));
    }

    @Test
    @DisplayName("공고 키를 만들 수 없는 루트 주소는 저장하지 않고 그대로 가져온다")
    void importsRootUrlWithoutCache() {
        when(service.importPosting(anyLong(), anyString(), any(InputCheck.class)))
                .thenReturn(new Extraction(posting("루트"), "d".repeat(64), false, true));
        var result = imports.importLink(1L, "https://careers.example.com/", false);
        assertEquals("루트", result.posting().company());
        assertFalse(result.reused());
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM postings WHERE posting_url = 'https://careers.example.com/'",
                Integer.class));
    }

    @Test
    @DisplayName("다시 가져오기는 저장본을 재사용한 진행 중 확인에 합류해도 새로 추출한 결과를 받는다")
    void refreshDoesNotReceiveReusedResultFromInFlightCheck() throws Exception {
        extracts("a".repeat(64), posting("처음"));
        imports.importLink(1L, url, false);
        jdbc.update("UPDATE postings SET refresh_after = ? WHERE posting_url = ?",
                java.sql.Timestamp.from(NOW.minusSeconds(60)), url);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(service.importPosting(anyLong(), anyString(), any(InputCheck.class))).thenAnswer(call -> {
            InputCheck check = call.getArgument(2);
            var stored = check.reuse("a".repeat(64));
            if (stored.isPresent()) {
                entered.countDown();
                assertTrue(release.await(5, TimeUnit.SECONDS));
                return new Extraction(stored.get(), "a".repeat(64), true, true);
            }
            return new Extraction(posting("새로 추출"), "a".repeat(64), false, true);
        });
        try (var executor = Executors.newFixedThreadPool(2)) {
            var normal = executor.submit(() -> imports.importLink(1L, url, false));
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            var refresh = executor.submit(() -> imports.importLink(1L, url, true));
            Thread.sleep(200);
            release.countDown();
            assertTrue(normal.get(5, TimeUnit.SECONDS).reused());
            var refreshed = refresh.get(5, TimeUnit.SECONDS);
            assertFalse(refreshed.reused());
            assertEquals("새로 추출", refreshed.posting().company());
        }
    }

    @Test
    @DisplayName("본문 이미지를 받지 못한 추출은 저장하지 않는다")
    void doesNotStoreExtractionWithMissingImages() throws Exception {
        var pageClient = mock(com.janovel.domain.application.client.PostingPageClient.class);
        when(pageClient.fetch(url)).thenReturn(org.jsoup.Jsoup.parse("""
                <main><h2>주요 업무</h2><p>결제 API를 개발합니다.</p><h2>지원 요건</h2><p>Spring 개발 경험</p>
                <img src="https://cdn.example.com/requirements.png" width="800" height="1600"></main>
                """, url));
        when(pageClient.fetchImage(anyString(), anyLong()))
                .thenThrow(new CustomException(PostingErrorCode.POSTING_TIMEOUT));
        when(model.classifyText(anyLong(), anyString(), anyLong()))
                .thenReturn(posting("이미지 없이 읽은 결과"));
        var realService = new PostingImportService(pageClient,
                mock(com.janovel.domain.application.client.PostingBrowserClient.class), model,
                tools.jackson.databind.json.JsonMapper.builder().build());
        var real = new PostingImports(realService, cache, model, Clock.fixed(NOW, ZoneOffset.UTC));

        assertEquals("이미지 없이 읽은 결과", real.importLink(1L, url, false).posting().company());
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM postings WHERE posting_url = ?", Integer.class, url));
    }
}
