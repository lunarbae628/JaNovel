package com.janovel.domain.chat.app;

import com.janovel.domain.chat.client.ChatPrompt;
import com.janovel.domain.chat.client.Turn;
import com.janovel.domain.chat.dto.ChatSend;
import com.janovel.domain.chat.dto.UsedExperience;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.domain.experience.dto.ExperienceView;
import com.janovel.domain.settings.app.UserSettings;
import com.janovel.global.exception.CustomException;
import java.sql.Types;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

@Service
public class ChatMaterials {

    private final JdbcClient jdbc;
    private final UserSettings settings;
    private final JsonMapper json;

    public ChatMaterials(JdbcClient jdbc, UserSettings settings, JsonMapper json) {
        this.jdbc = jdbc;
        this.settings = settings;
        this.json = json;
    }

    public record Prepared(ChatPrompt prompt, List<UsedExperience> usedExperiences) {}

    @Transactional(readOnly = true)
    public Prepared prepare(long userId, Long questionId, ChatSend send) {
        Map<String, Object> materials = new LinkedHashMap<>();
        var preferences = settings.find(userId);
        materials.put("settings", Map.of("targetRole", preferences.targetRole(), "writingStyle", preferences.writingStyle()));
        List<ExperienceView> selected = List.of();
        if (questionId == null) {
            materials.put("storedExperienceTitles", jdbc.sql("""
                    SELECT category, title FROM experiences WHERE user_id = ? ORDER BY id
                    """).param(userId).query().listOfRows());
        } else {
            questionMaterials(userId, questionId, materials);
            materials.put("baseText", Objects.requireNonNullElse(send.baseText(), ""));
            boolean draft = send.kind().equals("draft");
            var ids = draft ? send.experienceIds() : lastDraftExperienceIds(userId, questionId);
            selected = selectedExperiences(userId, ids, draft);
            materials.put("experiences", selected.stream().map(e -> Map.of(
                    "category", e.category(), "title", e.title(), "organization", e.organization(), "period", e.period(),
                    "situation", e.situation(), "task", e.task(), "action", e.action(), "result", e.result(),
                    "content", e.content())).toList());
        }
        var history = jdbc.sql("""
                SELECT role, concat_ws(E'\\n', nullif(text, ''), nullif(candidate, ''),
                    CASE WHEN role = 'assistant' AND experience_candidates <> '[]'::jsonb
                         THEN '경험 후보 (' || candidates_status || '): ' || experience_candidates::text END) AS text
                FROM chat_messages WHERE user_id = :user AND question_id IS NOT DISTINCT FROM :question
                ORDER BY id DESC LIMIT 8
                """).param("user", userId).param("question", questionId, Types.BIGINT).query(Turn.class).list().reversed();
        return new Prepared(new ChatPrompt(userId, send.kind(), json.writeValueAsString(materials), send.text(), history, send.model()),
                selected.stream().map(e -> new UsedExperience(e.clientId(), e.title())).toList());
    }

    private record Question(String prompt, Integer charLimit, Long applicationId) {}

    private void questionMaterials(long userId, long questionId, Map<String, Object> materials) {
        var question = jdbc.sql("""
                SELECT q.prompt, q.char_limit, s.application_id FROM essay_questions q
                JOIN question_sets s ON s.id = q.set_id WHERE s.user_id = ? AND q.id = ?
                """).params(userId, questionId).query(Question.class).optional()
                .orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
        materials.put("question", question.prompt());
        materials.put("charLimit", question.charLimit());
        if (question.applicationId() != null) {
            String posting = jdbc.sql("""
                    SELECT left(concat_ws(E'\\n', a.company, a.role, (
                        SELECT string_agg(concat_ws(E'\\n', s.title, s.body), E'\\n' ORDER BY s.position)
                        FROM application_sections s WHERE s.application_id = a.id
                    )), 20000) FROM applications a WHERE a.id = ? AND a.user_id = ?
                    """).params(question.applicationId(), userId).query(String.class).optional()
                    .orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
            materials.put("posting", posting);
        }
    }

    private List<String> lastDraftExperienceIds(long userId, long questionId) {
        return jdbc.sql("""
                SELECT element->>'id' FROM (
                    SELECT used_experiences FROM chat_messages
                    WHERE user_id = ? AND question_id = ? AND role = 'assistant' AND kind = 'draft'
                    ORDER BY id DESC LIMIT 1
                ) latest, jsonb_array_elements(latest.used_experiences) WITH ORDINALITY AS used(element, position)
                ORDER BY used.position
                """).params(userId, questionId).query(String.class).list();
    }

    private List<ExperienceView> selectedExperiences(long userId, List<String> ids, boolean requireAll) {
        if (ids.isEmpty()) return List.of();
        var byId = jdbc.sql("""
                SELECT client_id, category, title, organization, period, situation, task, action, result, content,
                       version, created_at, updated_at FROM experiences
                WHERE user_id = :user AND client_id IN (SELECT jsonb_array_elements_text(CAST(:ids AS jsonb)))
                """).param("user", userId).param("ids", json.writeValueAsString(ids))
                .query(ExperienceView.class).list().stream().collect(Collectors.toMap(ExperienceView::clientId, Function.identity()));
        if (requireAll && byId.size() != ids.size()) throw new CustomException(ChatErrorCode.INVALID_REQUEST);
        var selected = ids.stream().map(byId::get).filter(Objects::nonNull).toList();
        long length = selected.stream().mapToLong(e -> (long) e.title().length() + e.organization().length()
                + e.period().length() + e.situation().length() + e.task().length() + e.action().length()
                + e.result().length() + e.content().length()).sum();
        if (length > 100_000) throw new CustomException(ChatErrorCode.CHAT_EXPERIENCE_TOO_LONG);
        return selected;
    }
}
