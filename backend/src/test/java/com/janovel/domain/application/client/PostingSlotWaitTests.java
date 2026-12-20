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
import com.janovel.global.ai.OpenAiResponses;
import com.janovel.global.ai.OpenAiUsageRecorder;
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
        var occupied = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        var client = browserClient(occupied, finish);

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
        var client = modelClient(4);
        var slots = (Semaphore) ReflectionTestUtils.getField(client, "activeRequests");
        slots.acquire(4);

        assertBecomesBusy(() -> client.classifyText(1L, "공고 본문", deadline()));
        long shortDeadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(100);
        assertEquals(PostingErrorCode.POSTING_TIMEOUT, assertThrows(CustomException.class,
                () -> client.classifyText(1L, "공고 본문", shortDeadline)).getErrorCode());
        assertTrue(System.nanoTime() - shortDeadline < TimeUnit.SECONDS.toNanos(1));

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var waiting = executor.submit(() -> client.classifyText(1L, "공고 본문", deadline()));
            assertThrows(TimeoutException.class, () -> waiting.get(100, TimeUnit.MILLISECONDS));
            slots.release();
            assertEquals("예시 회사", waiting.get(2, TimeUnit.SECONDS).company());
        }
    }

    @Test
    @DisplayName("설정한 공고 모델 자리 수만큼 동시에 모델을 부르고 넘친 링크는 자리가 날 때까지 기다린다")
    void callsModelUpToConfiguredSlots() throws Exception {
        int slots = 8;
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        var release = new CompletableFuture<Void>();
        var client = modelClient(slots, response -> {
            calls.incrementAndGet();
            return release.thenApply(ignored -> response);
        });
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var results = new java.util.ArrayList<java.util.concurrent.Future<?>>();
            for (int i = 0; i <= slots; i++) {
                results.add(executor.submit(() -> client.classifyText(1L, "공고 본문", deadline())));
            }
            long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while (calls.get() < slots && System.nanoTime() < until) Thread.sleep(20);
            Thread.sleep(300);
            assertEquals(slots, calls.get());

            release.complete(null);
            for (var result : results) {
                assertEquals("예시 회사", ((com.janovel.domain.application.dto.ImportedPosting) result.get(3, TimeUnit.SECONDS)).company());
            }
            assertEquals(slots + 1, calls.get());
        }
    }

    @Test
    @DisplayName("이미지 작업은 모델 슬롯이 찼으면 작업 제한 시간 안에서 슬롯이 날 때까지 기다린다")
    void imageJobWaitsForModelSlot() throws Exception {
        var client = modelClient(4);
        var slots = (Semaphore) ReflectionTestUtils.getField(client, "activeRequests");
        slots.acquire(4);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var image = executor.submit(() -> client.classifyImage(1L, PNG, "image/png",
                    System.nanoTime() + TimeUnit.SECONDS.toNanos(23)));
            assertThrows(TimeoutException.class, () -> image.get(3_500, TimeUnit.MILLISECONDS));
            slots.release();
            assertEquals("예시 회사", image.get(2, TimeUnit.SECONDS).company());
        }
    }

    @Test
    @DisplayName("모델 슬롯을 기다리는 링크 요청은 서버 전체 8건까지이고 넘으면 바로 503이다")
    void capsLinksWaitingForModelSlot() throws Exception {
        var client = modelClient(4);
        var slots = (Semaphore) ReflectionTestUtils.getField(client, "activeRequests");
        slots.acquire(4);
        assertWaitersCapped(() -> client.classifyText(1L, "공고 본문", deadline()));
    }

    @Test
    @DisplayName("브라우저 자리를 기다리는 링크 요청은 서버 전체 8건까지이고 넘으면 바로 503이다")
    void capsLinksWaitingForBrowserWorker() throws Exception {
        var occupied = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        var client = browserClient(occupied, finish);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            executor.submit(() -> client.collect(URL, deadline(), document -> document.text()));
            assertTrue(occupied.await(2, TimeUnit.SECONDS));
            assertWaitersCapped(() -> client.collect(URL, deadline(), document -> document.text()));
            finish.countDown();
        } finally {
            finish.countDown();
            client.close();
        }
    }

    private static void assertWaitersCapped(Runnable call) throws Exception {
        int callers = 12;
        try (var executor = Executors.newFixedThreadPool(callers)) {
            var elapsed = new java.util.ArrayList<java.util.concurrent.Future<Long>>();
            for (int i = 0; i < callers; i++) {
                elapsed.add(executor.submit(() -> {
                    long started = System.nanoTime();
                    assertEquals(PostingErrorCode.POSTING_IMPORT_BUSY,
                            assertThrows(CustomException.class, call::run).getErrorCode());
                    return System.nanoTime() - started;
                }));
            }
            int waited = 0;
            int rejectedAtOnce = 0;
            for (var future : elapsed) {
                long nanos = future.get(10, TimeUnit.SECONDS);
                if (nanos >= TimeUnit.SECONDS.toNanos(3)) {
                    waited++;
                } else if (nanos < TimeUnit.SECONDS.toNanos(1)) {
                    rejectedAtOnce++;
                }
            }
            assertEquals(8, waited);
            assertEquals(4, rejectedAtOnce);
        }
    }

    private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};

    private static PostingModelClient modelClient(int slots) {
        return modelClient(slots, CompletableFuture::completedFuture);
    }

    /** 모델 응답을 {@code reply}로 감싸 돌려주는 가짜 HTTP 클라이언트를 붙인다. */
    private static PostingModelClient modelClient(int slots,
            java.util.function.Function<HttpResponse<String>, CompletableFuture<HttpResponse<String>>> reply) {
        var json = JsonMapper.builder().build();
        var client = new PostingModelClient(json, URI.create(URL), "test-key", "test-model", slots,
                new OpenAiResponses(json, mock(OpenAiUsageRecorder.class)));
        HttpClient http = mock();
        HttpResponse<String> response = mock();
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("""
                {"status":"completed","output":[{"type":"message","content":[{"type":"output_text",
                "text":"{\\"company\\":\\"예시 회사\\",\\"sections\\":[],\\"stages\\":[],\\"questions\\":[],\\"positions\\":[]}"}]}]}
                """);
        when(http.<String>sendAsync(any(), any())).thenAnswer(call -> reply.apply(response));
        ReflectionTestUtils.setField(client, "client", http);
        return client;
    }

    private static PostingBrowserClient browserClient(CountDownLatch occupied, CountDownLatch finish) {
        var client = new PostingBrowserClient("", 1);
        var browser = mock(Browser.class, RETURNS_DEEP_STUBS);
        when(browser.isConnected()).thenReturn(true);
        Page page = browser.newContext(any(Browser.NewContextOptions.class)).newPage();
        var response = mock(com.microsoft.playwright.Response.class);
        when(response.ok()).thenReturn(true);
        when(page.navigate(anyString(), any(Page.NavigateOptions.class))).thenAnswer(call -> {
            occupied.countDown();
            assertTrue(finish.await(15, TimeUnit.SECONDS));
            return response;
        });
        when(page.url()).thenReturn(URL);
        when(page.content()).thenReturn("<main>공고 본문</main>");
        when(page.locator(anyString()).filter(any()).all()).thenReturn(List.of());
        var workers = (List<?>) ReflectionTestUtils.getField(client, "workers");
        ReflectionTestUtils.setField(workers.getFirst(), "browser", browser);
        return client;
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
