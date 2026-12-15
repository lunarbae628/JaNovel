package com.janovel.domain.chat.app;

import com.janovel.domain.chat.dto.ChatMessageView;
import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.dto.UsedExperience;
import com.janovel.domain.chat.dto.WritingFeedback;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.domain.writing.dao.EssayQuestionRepository;
import com.janovel.global.exception.CustomException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Service
public class ChatMessages {

    private static final TypeReference<List<UsedExperience>> USED_EXPERIENCES = new TypeReference<>() {};
    private static final TypeReference<List<ExperienceCandidate>> EXPERIENCE_CANDIDATES = new TypeReference<>() {};

    private final JdbcClient jdbc;
    private final EssayQuestionRepository questions;
    private final JsonMapper json;
    private final boolean localModelComparison;

    public ChatMessages(JdbcClient jdbc, EssayQuestionRepository questions, JsonMapper json, Environment environment) {
        this.jdbc = jdbc;
        this.questions = questions;
        this.json = json;
        this.localModelComparison = environment.matchesProfiles("local & !prod");
    }

    String localModel(String model) {
        return localModelComparison ? model : null;
    }

    @Transactional(readOnly = true)
    public List<ChatMessageView> list(long userId, Long questionId) {
        requireQuestionOwner(userId, questionId);
        return thread("""
                SELECT id, client_id, role, kind, responder, model, text, candidate, base_text, source,
                       used_experiences, experience_candidates, candidates_status, writing_action, feedback, created_at
                FROM chat_messages
                WHERE user_id = :userId AND %s
                ORDER BY id DESC
                LIMIT 200
                """, userId, questionId).query(this::map).list().reversed();
    }

    long generation(long userId, Long questionId) {
        var query = questionId == null
                ? jdbc.sql("SELECT experience_chat_generation FROM users WHERE id = ?").param(userId)
                : jdbc.sql("""
                        SELECT q.chat_generation FROM essay_questions q
                        JOIN question_sets s ON s.id = q.set_id
                        WHERE q.id = ? AND s.user_id = ?
                        """).params(questionId, userId);
        return query.query(Long.class).optional().orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
    }

    @Transactional
    public void delete(long userId, Long questionId) {
        requireQuestionOwner(userId, questionId);
        // 응답 저장과 같은 행을 먼저 잠근다. 빈 대화에도 진행 중인 첫 요청이 있을 수 있다.
        if (questionId == null) {
            jdbc.sql("UPDATE users SET experience_chat_generation = experience_chat_generation + 1 WHERE id = ?")
                    .param(userId).update();
        } else {
            jdbc.sql("UPDATE essay_questions SET chat_generation = chat_generation + 1 WHERE id = ?")
                    .param(questionId).update();
        }
        thread("DELETE FROM chat_messages WHERE user_id = :userId AND %s", userId, questionId).update();
    }

    private void requireQuestionOwner(long userId, Long questionId) {
        if (questionId != null && questions.findSetIdByQuestionAndOwner(questionId, userId).isEmpty()) {
            throw new CustomException(ChatErrorCode.CHAT_NOT_FOUND);
        }
    }

    private JdbcClient.StatementSpec thread(String sql, long userId, Long questionId) {
        if (questionId == null) {
            return jdbc.sql(sql.formatted("question_id IS NULL")).param("userId", userId);
        }
        return jdbc.sql(sql.formatted("question_id = :questionId"))
                .param("userId", userId).param("questionId", questionId, Types.BIGINT);
    }

    public ChatMessageView map(ResultSet rs, int rowNum) throws SQLException {
        return new ChatMessageView(
                rs.getLong("id"), rs.getString("client_id"), rs.getString("role"), rs.getString("kind"),
                rs.getString("responder"), localModel(rs.getString("model")), rs.getString("text"), rs.getString("candidate"),
                rs.getString("base_text"), rs.getString("source"),
                json.readValue(rs.getString("used_experiences"), USED_EXPERIENCES),
                json.readValue(rs.getString("experience_candidates"), EXPERIENCE_CANDIDATES),
                rs.getString("candidates_status"), rs.getString("writing_action"),
                rs.getString("feedback") == null ? null : json.readValue(rs.getString("feedback"), WritingFeedback.class),
                rs.getObject("created_at", OffsetDateTime.class).toInstant());
    }
}
