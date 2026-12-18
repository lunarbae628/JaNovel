package com.janovel.global.jobs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@Import(TestcontainersConfiguration.class)
@SpringBootTest
class OperationLeasesTests {

    private static final ChatErrorCode BUSY = ChatErrorCode.WRITING_CHAT_UNAVAILABLE;

    @Autowired
    private OperationLeases leases;

    @Autowired
    private JdbcClient jdbc;

    @AfterEach
    void clear() {
        jdbc.sql("DELETE FROM operation_leases").update();
    }

    @Test
    @DisplayName("자리 수만큼 서로 다른 자리를 주고 그다음은 바로 거절한다")
    void fillsEachSlotOnceThenRejects() {
        var held = new ArrayList<OperationLeases.Lease>();
        for (int i = 0; i < 3; i++) {
            held.add(leases.acquire("test:a", 3, Duration.ZERO, BUSY));
        }
        assertThat(jdbc.sql("SELECT count(DISTINCT lease_key) FROM operation_leases").query(Long.class).single())
                .isEqualTo(3);
        assertThatThrownBy(() -> leases.acquire("test:a", 3, Duration.ZERO, BUSY))
                .isInstanceOfSatisfying(CustomException.class, error -> assertThat(error.getErrorCode()).isEqualTo(BUSY));

        held.removeFirst().close();
        held.add(leases.acquire("test:a", 3, Duration.ZERO, BUSY));
        held.forEach(OperationLeases.Lease::close);
        assertThat(jdbc.sql("SELECT count(*) FROM operation_leases").query(Long.class).single()).isZero();
    }

    @Test
    @DisplayName("공고 모델 세 자리를 세 요청이 동시에 선점하면 대기 없이 모두 성공한다")
    void concurrentClaimsFillAllSlotsWithoutWaiting() {
        try (var pool = Executors.newFixedThreadPool(3)) {
            for (int round = 0; round < 100; round++) {
                var start = new CountDownLatch(1);
                var claims = new ArrayList<CompletableFuture<OperationLeases.Lease>>();
                for (int i = 0; i < 3; i++) {
                    claims.add(CompletableFuture.supplyAsync(() -> {
                        await(start);
                        return leases.acquire("model:posting", 3, Duration.ZERO, BUSY);
                    }, pool));
                }
                start.countDown();
                var held = claims.stream().map(CompletableFuture::join).toList();
                assertThat(jdbc.sql("SELECT count(*) FROM operation_leases").query(Long.class).single()).isEqualTo(3);
                held.forEach(OperationLeases.Lease::close);
            }
        }
    }

    @Test
    @DisplayName("대기 시간 안에 자리가 비면 기다렸다가 잡는다")
    void waitsUntilReleased() {
        var first = leases.acquire("test:b", 1, Duration.ZERO, BUSY);
        CompletableFuture.runAsync(() -> {
            sleep(300);
            first.close();
        });
        long start = System.nanoTime();
        try (var second = leases.acquire("test:b", 1, Duration.ofSeconds(2), BUSY)) {
            assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(2));
        }
    }

    @Test
    @DisplayName("동시에 잡아도 한 자리를 두 요청이 나눠 갖지 않는다")
    void concurrentAcquiresNeverShareSlot() throws Exception {
        var holding = new AtomicInteger();
        var most = new AtomicInteger();
        var start = new CountDownLatch(1);
        var acquired = new AtomicInteger();
        try (var pool = Executors.newFixedThreadPool(16)) {
            var tasks = new ArrayList<CompletableFuture<Void>>();
            for (int i = 0; i < 16; i++) {
                tasks.add(CompletableFuture.runAsync(() -> {
                    await(start);
                    try (var lease = leases.acquire("test:c", 8, Duration.ofSeconds(3), BUSY)) {
                        most.accumulateAndGet(holding.incrementAndGet(), Math::max);
                        acquired.incrementAndGet();
                        sleep(200);
                        holding.decrementAndGet();
                    }
                }, pool));
            }
            start.countDown();
            CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get();
        }
        assertThat(acquired.get()).isEqualTo(16);
        assertThat(most.get()).isLessThanOrEqualTo(8);
    }

    @Test
    @DisplayName("만료 시각이 지난 자리는 다시 쓴다")
    void reusesExpiredLease() {
        jdbc.sql("""
                INSERT INTO operation_leases (lease_key, holder, expires_at)
                VALUES (encode(sha256(convert_to('0:test:d', 'UTF8')), 'hex'), gen_random_uuid(), now() - interval '1 second')
                """).update();
        try (var lease = leases.acquire("test:d", 1, Duration.ZERO, BUSY)) {
            assertThat(jdbc.sql("SELECT count(*) FROM operation_leases WHERE expires_at > now()")
                    .query(Long.class).single()).isEqualTo(1);
        }
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
    }
}
