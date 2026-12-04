package com.janovel.domain.writing.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.writing.app.EssayTemplateService;
import jakarta.persistence.EntityManager;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@ActiveProfiles("local")
@Transactional
class EssayTemplateServiceTests {

    @Autowired
    private EssayTemplateService templates;

    @Autowired
    private TestUsers testUsers;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private EntityManager entityManager;

    @Test
    @DisplayName("마지막으로 연 버전을 고르지 않은 문항은 첫 버전의 글과 줄바꿈을 그대로 읽는다")
    void returnsFirstDraftWithoutActiveVersion() {
        long userId = testUsers.create();
        long question = templates.add(userId, 0, new ApplicationRegistration.Question("지원 동기", 700, null)).body().id();
        String body = " 첫째 문단\n\n둘째 문단 ";
        entityManager.flush();
        jdbc.update("UPDATE essay_questions SET active_version_id = NULL WHERE id = ?", question);
        jdbc.update("UPDATE writing_versions SET draft_body = ? WHERE question_id = ?", body, question);

        jdbc.update("INSERT INTO writing_versions (question_id, name, position, draft_body) VALUES (?, '다른 안', 2, '다른 글')",
                question);

        var view = templates.find(userId);

        assertEquals(List.of(body), view.questions().stream().map(item -> item.draftBody()).toList());
        assertEquals(1, view.version());
    }
}
