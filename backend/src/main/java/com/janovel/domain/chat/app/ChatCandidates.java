package com.janovel.domain.chat.app;

import com.janovel.domain.chat.dto.ChatCandidateSelection;
import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.domain.experience.app.Experiences;
import com.janovel.domain.experience.dto.ExperienceFields;
import com.janovel.domain.experience.dto.ExperienceImportWrite;
import com.janovel.global.exception.CustomException;
import jakarta.validation.Validator;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Service
public class ChatCandidates {

    private static final TypeReference<List<ExperienceCandidate>> CANDIDATES = new TypeReference<>() {};

    private final JdbcClient jdbc;
    private final JsonMapper json;
    private final Validator validator;
    private final Experiences experiences;

    public ChatCandidates(JdbcClient jdbc, JsonMapper json, Validator validator, Experiences experiences) {
        this.jdbc = jdbc;
        this.json = json;
        this.validator = validator;
        this.experiences = experiences;
    }

    @Transactional
    public ChatCandidateSelection.Result resolve(long userId, long messageId, ChatCandidateSelection request) {
        // 가져오기와 계정 삭제가 사용하는 계정 행을 메시지 행보다 먼저 잠근다.
        jdbc.sql("SELECT id FROM users WHERE id = ? FOR UPDATE")
                .param(userId).query(Long.class).optional()
                .orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
        var message = jdbc.sql("""
                SELECT candidates_status, experience_candidates
                FROM chat_messages
                WHERE id = ? AND user_id = ? AND role = 'assistant' AND candidates_status <> 'none'
                FOR UPDATE
                """).params(messageId, userId)
                .query((rs, row) -> new CandidateMessage(rs.getString("candidates_status"), rs.getString("experience_candidates")))
                .optional().orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));

        if (!"pending".equals(message.status())) {
            return new ChatCandidateSelection.Result(message.status(), 0, 0);
        }
        if (request.keys().isEmpty()) {
            updateStatus(userId, messageId, "dismissed");
            return new ChatCandidateSelection.Result("dismissed", 0, 0);
        }

        var candidates = json.readValue(message.candidates(), CANDIDATES);
        var items = request.keys().stream().map(key -> itemForKey(messageId, candidates, key)).toList();
        var selection = new ExperienceImportWrite(items);
        if (!validator.validate(selection).isEmpty()) {
            throw new CustomException(ChatErrorCode.INVALID_REQUEST);
        }
        var imported = experiences.importItems(userId, selection);
        updateStatus(userId, messageId, "saved");
        return new ChatCandidateSelection.Result("saved", imported.created(), imported.skipped());
    }

    private ExperienceImportWrite.Item itemForKey(long messageId, List<ExperienceCandidate> candidates, String key) {
        var candidate = candidates.stream().filter(item -> key.equals(item.key())).findFirst()
                .orElseThrow(() -> new CustomException(ChatErrorCode.INVALID_REQUEST));
        var fields = new ExperienceFields(candidate.category(), candidate.title(), candidate.organization(), candidate.period(),
                candidate.situation(), candidate.task(), candidate.action(), candidate.result(), candidate.content());
        return new ExperienceImportWrite.Item("chat-" + messageId + "-" + key, fields);
    }

    private void updateStatus(long userId, long messageId, String status) {
        jdbc.sql("UPDATE chat_messages SET candidates_status = ? WHERE id = ? AND user_id = ?")
                .params(status, messageId, userId).update();
    }

    private record CandidateMessage(String status, String candidates) {}
}
