package com.janovel.domain.improvement.app;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.improvement.dto.ImprovementWrite;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.doAnswer;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class ImprovementRequestsTests {
    @Autowired ImprovementRequests requests;
    @MockitoSpyBean JdbcClient jdbc;

    @Test
    @DisplayName("목록 조회와 집계 사이에 다른 운영자가 읽어도 한 응답의 미열람 의견과 건수는 일치한다")
    void consistentUnreadPage() {
        var key = UUID.randomUUID();
        requests.submit(new ImprovementWrite(key, "알림을 받고 싶어요."));
        long id = jdbc.sql("SELECT id FROM improvement_requests WHERE request_id = ?")
                .param(key).query(Long.class).single();
        try {
            // 목록 조회가 끝나고 집계가 시작되기 전에 다른 트랜잭션에서 읽음을 확정한다.
            doAnswer(call -> {
                CompletableFuture.runAsync(() -> requests.read(id)).get(5, TimeUnit.SECONDS);
                return call.callRealMethod();
            }).doCallRealMethod().when(jdbc).sql(startsWith("SELECT count("));

            var page = requests.list(true, null);
            assertEquals(id, page.items().getFirst().id());
            assertNull(page.items().getFirst().readAt());
            assertEquals(1, page.unread());
            assertEquals(0, requests.list(true, null).unread());
        } finally {
            jdbc.sql("DELETE FROM improvement_requests WHERE id = ?").param(id).update();
        }
    }
}
