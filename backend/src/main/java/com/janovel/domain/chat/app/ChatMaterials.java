package com.janovel.domain.chat.app;

import com.janovel.domain.chat.client.ChatPrompt;
import com.janovel.domain.chat.client.Turn;
import com.janovel.domain.chat.dto.ChatSend;
import com.janovel.domain.chat.dto.UsedExperience;
import com.janovel.domain.chat.dto.WritingFeedback;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.domain.experience.dto.ExperienceView;
import com.janovel.domain.insight.app.MyInsights;
import com.janovel.domain.insight.app.PostingInsights;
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
    private final PostingInsights insights;
    private final MyInsights myInsights;

    public ChatMaterials(JdbcClient jdbc, UserSettings settings, JsonMapper json, PostingInsights insights,
            MyInsights myInsights) {
        this.jdbc = jdbc;
        this.settings = settings;
        this.json = json;
        this.insights = insights;
        this.myInsights = myInsights;
    }

    public record Prepared(ChatPrompt prompt, List<UsedExperience> usedExperiences, List<String> previousTitles) {}

    /** 구독자의 JaNovel AI 초안 요청이다. 기기 연결 작업에서 `ChatSend.insight`를 더하면 선택 값을 직접 넘긴다. */
    @Transactional(readOnly = true)
    public Prepared prepare(long userId, Long questionId, ChatSend send) {
        return prepare(userId, questionId, send, InsightChoice.JANOVEL);
    }

    @Transactional(readOnly = true)
    public Prepared prepare(long userId, Long questionId, ChatSend send, InsightChoice choice) {
        Map<String, Object> materials = new LinkedHashMap<>();
        boolean extract = "extract".equals(send.action());
        boolean proofread = "proofread".equals(send.action());
        var preferences = settings.find(userId);
        materials.put("settings", Map.of("targetRole", preferences.targetRole(), "writingStyle", preferences.writingStyle()));
        List<ExperienceView> selected = List.of();
        List<String> previousTitles = List.of();
        if (questionId == null) {
            materials.put("storedExperienceTitles", jdbc.sql("""
                    SELECT category, title FROM experiences WHERE user_id = ? ORDER BY id
                    """).param(userId).query().listOfRows());
        } else {
            Long applicationId = questionMaterials(userId, questionId, materials, extract || proofread);
            materials.put("baseText", Objects.requireNonNullElse(send.baseText(), ""));
            if (send.action() != null) {
                boolean exists = jdbc.sql("""
                        SELECT EXISTS(SELECT 1 FROM writing_versions
                        WHERE question_id = ? AND 'draft:server-version-' || id = ?)
                        """).params(questionId, send.source()).query(Boolean.class).single();
                if (!exists) throw new CustomException(ChatErrorCode.CHAT_NOT_FOUND);
            }
            if ("feedback".equals(send.action())) {
                previousTitles = addPreviousFeedback(userId, questionId, send.source(), materials);
            }
            boolean draft = send.kind().equals("draft");
            if (draft && applicationId != null) addInsights(userId, applicationId, choice, materials);
            List<String> ids = draft ? send.experienceIds() : proofread || extract
                    ? List.of() : lastDraftExperienceIds(userId, questionId, send, materials);
            selected = selectedExperiences(userId, ids, draft);
            materials.put("experiences", selected.stream().map(e -> Map.of(
                    "category", e.category(), "title", e.title(), "organization", e.organization(), "period", e.period(),
                    "situation", e.situation(), "task", e.task(), "action", e.action(), "result", e.result(),
                    "content", e.content())).toList());
        }
        List<Turn> history = proofread ? List.of() : jdbc.sql("""
                SELECT role, kind, writing_action, base_text, candidate, concat_ws(E'\\n', nullif(text, ''), feedback::text,
                    CASE WHEN role = 'assistant' AND experience_candidates <> '[]'::jsonb
                         THEN '경험 후보 (' || candidates_status || '): ' || experience_candidates::text END) AS text
                FROM chat_messages WHERE user_id = :user AND question_id IS NOT DISTINCT FROM :question
                  AND source IS NOT DISTINCT FROM :source
                ORDER BY id DESC LIMIT 8
                """).param("user", userId).param("question", questionId, Types.BIGINT)
                .param("source", send.source(), Types.VARCHAR).query((rs, row) -> {
                    String role = rs.getString("role");
                    String text = rs.getString("text");
                    if (extract && "user".equals(role) && "answer".equals(rs.getString("writing_action"))) {
                        // 피드백 화면은 인용 구절과 AI 질문까지 사용자 메시지 한 건으로 저장한다.
                        String marker = "\n답변: ";
                        int start = text.lastIndexOf(marker);
                        if (text.startsWith("구절: ") && start >= 0) text = text.substring(start + marker.length());
                    }
                    String candidate = rs.getString("candidate");
                    if (!candidate.isEmpty()) {
                        String proposal = "chat".equals(rs.getString("kind"))
                                ? previousEdit(rs.getString("base_text"), candidate) : candidate;
                        text = text.isEmpty() ? proposal : text + "\n" + proposal;
                    }
                    return new Turn(role, text);
                }).list().reversed();
        // 채택하지 않은 AI의 수정안이 지원자의 이력으로 섞이지 않게 한다.
        if (extract) history = history.stream().filter(turn -> "user".equals(turn.role())).toList();
        return new Prepared(new ChatPrompt(userId, send.kind(), json.writeValueAsString(materials), send.text(), history, send.model(), send.action()),
                selected.stream().map(e -> new UsedExperience(e.clientId(), e.title())).toList(), previousTitles);
    }

    // 저장한 비교용 본문은 그대로 두고, 후속 대화에서만 수정 전후에 공통인 앞뒤를 생략한다.
    private static String previousEdit(String before, String after) {
        if (before == null || before.isEmpty()) return after;
        int start = 0, left = before.length(), right = after.length();
        while (start < left && start < right && before.charAt(start) == after.charAt(start)) start++;
        while (left > start && right > start && before.charAt(left - 1) == after.charAt(right - 1)) {
            left--;
            right--;
        }
        // 어미나 단어 일부만 잘려서 다음 요청에 전달되지 않게 양쪽을 공백까지 넓힌다.
        while (start > 0 && !Character.isWhitespace(before.charAt(start - 1))) start--;
        while (left < before.length() && !Character.isWhitespace(before.charAt(left))) {
            left++;
            right++;
        }
        String original = before.substring(start, left);
        // 반복된 표현이나 삽입 위치를 구분할 수 없으면 수정안 전체를 보낸다.
        if (original.isEmpty() || before.indexOf(original) != before.lastIndexOf(original)) return after;
        String edit = "수정 제안: “" + original + "” → “" + after.substring(start, right) + "”";
        return edit.length() < after.length() ? edit : after;
    }

    private record Question(String prompt, Integer charLimit, Long applicationId) {}

    private Long questionMaterials(long userId, long questionId, Map<String, Object> materials, boolean bodyOnly) {
        var question = jdbc.sql("""
                SELECT q.prompt, q.char_limit, s.application_id FROM essay_questions q
                JOIN question_sets s ON s.id = q.set_id WHERE s.user_id = ? AND q.id = ?
                """).params(userId, questionId).query(Question.class).optional()
                .orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
        if (bodyOnly) return null;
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
        return question.applicationId();
    }

    private void addInsights(long userId, long applicationId, InsightChoice choice, Map<String, Object> materials) {
        if (choice == InsightChoice.JANOVEL || choice == InsightChoice.BOTH) {
            insights.draftMaterial(userId, applicationId).ifPresent(insight -> materials.put("insight", insight));
        }
        if (choice == InsightChoice.MINE || choice == InsightChoice.BOTH) {
            myInsights.find(userId, applicationId).ifPresent(mine -> materials.put("myInsight", mine.markdown()));
        }
    }

    private List<String> addPreviousFeedback(long userId, long questionId, String source, Map<String, Object> materials) {
        return jdbc.sql("""
                SELECT feedback, base_text FROM chat_messages
                WHERE user_id = ? AND question_id = ? AND source = ? AND feedback IS NOT NULL
                ORDER BY id DESC LIMIT 1
                """).params(userId, questionId, source).query((rs, row) -> {
            var previous = json.readValue(rs.getString("feedback"), WritingFeedback.class);
            var pending = previous.points().stream().filter(point -> !"keep".equals(point.type())).toList();
            materials.put("previousText", rs.getString("base_text"));
            materials.put("previousFeedback", pending);
            return pending.stream().map(WritingFeedback.Point::title).toList();
        }).optional().orElse(List.of());
    }

    private List<String> lastDraftExperienceIds(long userId, long questionId, ChatSend send, Map<String, Object> materials) {
        return jdbc.sql("""
                SELECT candidate, used_experiences FROM chat_messages
                WHERE user_id = :user AND question_id = :question AND role = 'assistant' AND kind = 'draft'
                  AND source IS NOT DISTINCT FROM :source
                ORDER BY id DESC LIMIT 1
                """).param("user", userId).param("question", questionId)
                .param("source", send.source(), Types.VARCHAR).query((rs, row) -> {
                    if ("feedback".equals(send.action())) materials.put("draftReference", rs.getString("candidate"));
                    return json.readTree(rs.getString("used_experiences")).valueStream()
                            .map(item -> item.path("id").asString()).toList();
                }).optional().orElse(List.of());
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
