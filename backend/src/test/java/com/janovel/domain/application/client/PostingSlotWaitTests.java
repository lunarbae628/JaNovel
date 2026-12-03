package com.janovel.domain.application.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.global.exception.CustomException;
import com.microsoft.playwright.Browser;
import com.microsoft.playwright.Page;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.json.JsonMapper;

class PostingSlotWaitTests {

    private static final String URL = "https://careers.example.com/jobs/1";

    @Test
    @DisplayName("브라우저 자리가 3초 내에 나지 않으면 503이고 그 전에 나면 대기 중인 링크를 처리한다")
    void waitsForBrowserWorker() throws Exception {
        var client = new PostingBrowserClient("", 1);
        var occupied = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        var browser = mock(Browser.class, RETURNS_DEEP_STUBS);
        when(browser.isConnected()).thenReturn(true);
        Page page = browser.newContext(any(Browser.NewContextOptions.class)).newPage();
        var response = mock(com.microsoft.playwright.Response.class);
        when(response.ok()).thenReturn(true);
        when(page.navigate(anyString(), any(Page.NavigateOptions.class))).thenAnswer(call -> {
            occupied.countDown();
            assertTrue(finish.await(8, TimeUnit.SECONDS));
            return response;
        });
        when(page.url()).thenReturn(URL);
        when(page.content()).thenReturn("<main>공고 본문</main>");
        when(page.locator(anyString()).filter(any()).all()).thenReturn(List.of());
        var workers = (List<?>) ReflectionTestUtils.getField(client, "workers");
        ReflectionTestUtils.setField(workers.getFirst(), "browser", browser);

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            try {
                var first = executor.submit(() -> client.collect(URL, deadline(), document -> document.text()));
                assertTrue(occupied.await(2, TimeUnit.SECONDS));
                assertBecomesBusy(() -> client.collect(URL, deadline(), document -> document.text()));

                var waiting = executor.submit(() -> client.collect(URL, deadline(), document -> document.text()));
                assertThrows(TimeoutException.class, () -> waiting.get(100, TimeUnit.MILLISECONDS));
                finish.countDown();
                assertEquals("공고 본문", first.get(2, TimeUnit.SECONDS).text());
                assertEquals("공고 본문", waiting.get(2, TimeUnit.SECONDS).text());
            } finally {
                finish.countDown();
            }
        } finally {
            client.close();
        }
    }

    @Test
    @DisplayName("링크 모델 요청은 슬롯을 최대 3초 기다리고 남은 전체 제한 시간이 짧으면 그 안에서 끝난다")
    void waitsForModelSlotWithinDeadline() throws Exception {
        var client = new PostingModelClient(JsonMapper.builder().build(), URI.create(URL), "test-key", "test-model");
        var slots = (Semaphore) ReflectionTestUtils.getField(client, "activeRequests");
        slots.acquire(4);
        HttpClient http = mock();
        HttpResponse<String> response = mock();
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("""
                {"status":"completed","output":[{"type":"message","content":[{"type":"output_text",
                "text":"{\\"company\\":\\"예시 회사\\",\\"sections\\":[],\\"stages\\":[],\\"questions\\":[],\\"positions\\":[]}"}]}]}
                """);
        when(http.<String>sendAsync(any(), any())).thenReturn(CompletableFuture.completedFuture(response));
        ReflectionTestUtils.setField(client, "client", http);

        assertBecomesBusy(() -> client.classifyText("공고 본문", deadline()));
        long shortDeadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(100);
        assertEquals(PostingErrorCode.POSTING_TIMEOUT, assertThrows(CustomException.class,
                () -> client.classifyText("공고 본문", shortDeadline)).getErrorCode());
        assertTrue(System.nanoTime() - shortDeadline < TimeUnit.SECONDS.toNanos(1));

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var waiting = executor.submit(() -> client.classifyText("공고 본문", deadline()));
            assertThrows(TimeoutException.class, () -> waiting.get(100, TimeUnit.MILLISECONDS));
            slots.release();
            assertEquals("예시 회사", waiting.get(2, TimeUnit.SECONDS).company());
        }
    }

    private static void assertBecomesBusy(Runnable call) {
        long started = System.nanoTime();
        assertEquals(PostingErrorCode.POSTING_IMPORT_BUSY, assertThrows(CustomException.class, call::run).getErrorCode());
        long elapsed = System.nanoTime() - started;
        assertTrue(elapsed >= TimeUnit.SECONDS.toNanos(3) && elapsed < TimeUnit.SECONDS.toNanos(4));
    }

    private static long deadline() {
        return System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
    }
}
