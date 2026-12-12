package com.janovel.domain.application.app;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.janovel.domain.application.dto.ImportedPosting;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class PostingNextCheckTests {

    // 2026-12-03 12:00 KST
    private static final Instant CHECKED = Instant.parse("2026-12-03T03:00:00Z");

    private static ImportedPosting posting(String deadline, String time, List<ImportedPosting.Position> positions) {
        return new ImportedPosting("회사", "백엔드", deadline, time, deadline.isBlank() ? "" : "fixed", List.of(), List.of(), List.of(), positions, "");
    }

    private static ImportedPosting.Position position(String deadline, String time) {
        return new ImportedPosting.Position("직무", deadline, time, deadline.isBlank() ? "" : "fixed", List.of(), List.of(), List.of());
    }

    private static Duration after(ImportedPosting posting) {
        return Duration.between(CHECKED, PostingImports.nextCheck(posting, CHECKED));
    }

    @Test
    @DisplayName("마감이 24시간 밖이면 6시간 뒤 다시 확인한다")
    void farDeadline() {
        assertEquals(Duration.ofHours(6), after(posting("2026-12-10", "18:00", List.of())));
        assertEquals(Duration.ofHours(6), after(posting("2026-12-04", "13:00", List.of())));
    }

    @Test
    @DisplayName("마감이 24시간 안이면 1시간 뒤 다시 확인한다")
    void nearDeadline() {
        assertEquals(Duration.ofHours(1), after(posting("2026-12-04", "11:00", List.of())));
        assertEquals(Duration.ofHours(1), after(posting("2026-12-03", "", List.of())));
        assertEquals(Duration.ofHours(1), after(posting("2026-12-01", "", List.of())));
        assertEquals(Duration.ofHours(1), after(posting("", "", List.of(position("2026-12-20", ""), position("2026-12-03", "18:00")))));
    }

    @Test
    @DisplayName("마감이 없으면 6시간 뒤 다시 확인한다")
    void noDeadline() {
        assertEquals(Duration.ofHours(6), after(posting("", "", List.of())));
        assertEquals(Duration.ofHours(6), after(posting("상시", "", List.of())));
    }
}
