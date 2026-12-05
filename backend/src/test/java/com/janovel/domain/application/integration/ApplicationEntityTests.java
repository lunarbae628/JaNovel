package com.janovel.domain.application.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.entity.Application;
import com.janovel.domain.application.model.DeadlineKind;
import com.janovel.domain.user.entity.User;
import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.time.LocalTime;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

@Import(TestcontainersConfiguration.class)
@SpringBootTest
@Transactional
class ApplicationEntityTests {

    private final EntityManager entityManager;
    private final JdbcTemplate jdbc;

    @Autowired
    ApplicationEntityTests(EntityManager entityManager, JdbcTemplate jdbc) {
        this.entityManager = entityManager;
        this.jdbc = jdbc;
    }

    @Test
    @DisplayName("사용자와 지원 건을 저장하고 기본값과 소유자 관계를 조회한다")
    void loadsApplicationWithDefaults() {
        var owner = new User("owner@example.com", "지원자");
        assertNull(owner.getCreatedAt());
        entityManager.persist(owner);
        long statusId = insertStatus(owner.getId());
        var application = new Application(owner, "회사", "백엔드", statusId);
        entityManager.persist(application);
        entityManager.flush();
        var createdAt = owner.getCreatedAt();
        assertNotNull(createdAt);
        entityManager.clear();

        var stored = entityManager.find(Application.class, application.getId());
        assertEquals(owner.getId(), stored.getUser().getId());
        assertEquals("owner@example.com", stored.getUser().getEmail());
        assertEquals("지원자", stored.getUser().getName());
        assertEquals("Asia/Seoul", stored.getUser().getTimezone());
        assertEquals(createdAt, stored.getUser().getCreatedAt());
        assertEquals("회사", stored.getCompany());
        assertEquals("백엔드", stored.getRole());
        assertEquals(statusId, stored.getStatusId());
        assertEquals("Asia/Seoul", stored.getDeadlineTimezone());
        assertNull(stored.getDeadlineKind());
    }

    @Test
    @DisplayName("PostgreSQL 마감 방식과 상태 번호를 저장하고 조건으로 조회한다")
    void storesDeadlineKindAndStatusId() {
        var owner = new User("owner@example.com", "지원자");
        entityManager.persist(owner);
        long statusId = insertStatus(owner.getId());
        var application = new Application(owner, "회사", "백엔드", statusId);
        application.setDeadlineKind(DeadlineKind.UNTIL_FILLED);
        application.setDeadlineDate(LocalDate.of(2026, 12, 1));
        application.setDeadlineTime(LocalTime.of(18, 0));
        entityManager.persist(application);
        entityManager.flush();
        long id = application.getId();
        entityManager.clear();

        var row = jdbc.queryForMap("SELECT deadline_kind::text, status_id FROM applications WHERE id = ?", id);
        assertEquals("until_filled", row.get("deadline_kind"));
        assertEquals(statusId, row.get("status_id"));

        var stored = entityManager.createQuery(
                "SELECT a FROM Application a WHERE a.id = :id AND a.statusId = :statusId",
                Application.class
        ).setParameter("id", id)
                .setParameter("statusId", statusId)
                .getSingleResult();
        assertEquals(DeadlineKind.UNTIL_FILLED, stored.getDeadlineKind());
        assertEquals(LocalDate.of(2026, 12, 1), stored.getDeadlineDate());
        assertEquals(LocalTime.of(18, 0), stored.getDeadlineTime());
    }

    private long insertStatus(long userId) {
        return jdbc.queryForObject("""
                INSERT INTO application_statuses (user_id, name, color, "group", position)
                VALUES (?, '관심', 'gray', 'not_started', 1) RETURNING id
                """, Long.class, userId);
    }
}
