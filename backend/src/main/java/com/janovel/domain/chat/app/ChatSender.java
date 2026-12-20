package com.janovel.domain.chat.app;

import com.janovel.global.jobs.OperationLeases;
import com.janovel.domain.chat.client.ChatModel;
import com.janovel.domain.chat.client.DeviceChatModels;
import com.janovel.domain.chat.client.ModelReply;
import com.janovel.domain.chat.dto.ChatExchange;
import com.janovel.domain.chat.dto.ChatMessageView;
import com.janovel.domain.chat.dto.ChatSend;
import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import java.sql.Types;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@Service
public class ChatSender {

    private static final String PARTIAL_NOTE = "\n\n본문에 표시할 수 없는 제안은 뺐어요.";
    private static final Set<String> CHAT_MODELS = Set.of("gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra");
    private static final Set<String> STAR_CATEGORIES = Set.of("experience", "project");
    private static final Set<String> CONTENT_CATEGORIES = Set.of("education", "certificate", "award", "skill");
    private static final int MAX_CANDIDATES = 20;

    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final ChatMessages messages;
    private final ChatMaterials materials;
    private final ChatModel model;
    private final OperationLeases leases;
    private final AiQuota quota;
    private final AiSlots aiSlots;
    private final Optional<DeviceChatModels> devices;

    public ChatSender(JdbcClient jdbc, PlatformTransactionManager transactionManager, JsonMapper json,
                      ChatMessages messages, ChatMaterials materials, ChatModel model,
                      OperationLeases leases, AiQuota quota, AiSlots aiSlots,
                      Optional<DeviceChatModels> devices) {
        this.devices = devices;
        this.quota = quota;
        this.aiSlots = aiSlots;
        this.leases = leases;
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(transactionManager);
        this.json = json;
        this.messages = messages;
        this.materials = materials;
        this.model = model;
    }

    public ChatExchange send(long userId, Long questionId, ChatSend request) {
        ChatSend send = validateThreadFields(questionId, request);
        long generation = messages.generation(userId, questionId);
        var previous = storedExchange(userId, questionId, send.clientId());
        if (previous.isPresent()) {
            return previous.get();
        }

        // AI 자리 대기 15초 + 모델 55초 + 저장을 넘겨 기다려야 같은 요청의 첫 응답을 돌려줄 수 있다.
        String key = "chat:" + userId + ":" + send.clientId();
        boolean codex = "codex".equals(send.responder());
        try (var requestLease = codex ? devices.orElseThrow().acquireRequest(leases, key)
                : leases.acquire(key, 1, java.time.Duration.ofSeconds(75), ChatErrorCode.WRITING_CHAT_TIMEOUT)) {
            var stored = storedExchange(userId, questionId, send.clientId());
            if (stored.isPresent()) return stored.get();
            // 같은 요청을 기다렸다면 첫 실패 뒤에 지운 본문을 다시 보내거나 80초를 더 기다리지 않는다.
            if (codex && requestLease.waited()) {
                throw new CustomException(messages.generation(userId, questionId) != generation
                        ? ChatErrorCode.CHAT_CLEARED : ChatErrorCode.WRITING_CHAT_FAILED);
            }
            return complete(userId, questionId, send, generation);
        }
    }

    private ChatExchange complete(long userId, Long questionId, ChatSend send, long generation) {
        var prepared = materials.prepare(userId, questionId, send);
        ChatModel selected = "codex".equals(send.responder()) ? devices.orElseThrow().forAgent(send.responder()) : model;
        Long reservation = "janovel".equals(selected.responder()) ? quota.reserve(userId, send) : null;
        try {
            var reply = generate(questionId, send, prepared, selected);
            return transactions.execute(status -> {
                var exchange = saveExchange(userId, questionId, send, prepared, reply, generation, selected.responder());
                if (reservation != null) {
                    if (reply.partial()) quota.release(reservation);
                    else quota.confirm(reservation);
                }
                return exchange;
            });
        } catch (RuntimeException exception) {
            if (reservation != null) quota.release(reservation);
            throw exception;
        }
    }

    private ModelReply generate(Long questionId, ChatSend send, ChatMaterials.Prepared prepared, ChatModel selected) {
        ModelReply response;
        if ("codex".equals(selected.responder())) {
            response = selected.reply(prepared.prompt());
        } else {
            try (var slot = aiSlots.acquire()) {
                response = selected.reply(prepared.prompt());
            }
        }
        if (response.refused()) return new ModelReply(withoutNul(response.reply()), "", List.of());
        if ("feedback".equals(send.action())) {
            var feedback = response.feedback();
            if (feedback == null || !feedback.hasValidContent(prepared.previousTitles())) {
                throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
            }
            if (!feedback.quotesMatch(send.baseText())) return explanationOnly(response);
            return new ModelReply(withoutNul(response.reply()), "", List.of(), response.model(), feedback);
        }
        if (response.partial()) return explanationOnly(response);
        boolean extract = "extract".equals(send.action());
        var reply = new ModelReply(withoutNul(response.reply()),
                questionId == null || extract ? "" : withoutNul(response.candidate()),
                send.action() == null || extract ? sanitizeCandidates(response.candidates()) : List.of(), response.model());
        boolean visible = !reply.reply().isBlank() || !reply.candidate().isBlank() || !reply.candidates().isEmpty();
        if (!visible || ("draft".equals(send.kind()) && reply.candidate().isBlank())) {
            throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
        }

        return reply;
    }

    private ModelReply explanationOnly(ModelReply response) {
        String reply = withoutNul(response.reply()).strip();
        if (reply.isEmpty()) throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
        return new ModelReply(reply + PARTIAL_NOTE, "", List.of(), response.model(), null, true);
    }

    private ChatSend validateThreadFields(Long questionId, ChatSend send) {
        boolean codex = "codex".equals(send.responder());
        if (codex && devices.isEmpty()) throw new CustomException(ChatErrorCode.INVALID_REQUEST);
        if (send.action() != null && (questionId == null || !"chat".equals(send.kind())
                || !List.of("feedback", "answer", "proofread", "extract").contains(send.action())
                || send.baseText() == null || send.baseText().isBlank()
                || send.source() == null || !send.source().matches("draft:server-version-[1-9][0-9]{0,18}"))) {
            throw new CustomException(ChatErrorCode.INVALID_REQUEST);
        }
        if (!codex && send.model() != null && !CHAT_MODELS.contains(send.model())) {
            throw new CustomException(ChatErrorCode.INVALID_REQUEST);
        }
        String selectedModel = codex ? null : messages.localModel(send.model());
        if (questionId == null) {
            return new ChatSend(send.clientId(), "experience", send.text(), null, null, List.of(), selectedModel, null, send.responder());
        }

        List<String> experienceIds = Objects.requireNonNullElse(send.experienceIds(), List.of());
        boolean validSelection = switch (Objects.requireNonNullElse(send.kind(), "")) {
            case "chat" -> experienceIds.isEmpty();
            case "draft" -> !experienceIds.isEmpty()
                    && experienceIds.stream().noneMatch(id -> id == null || id.isBlank() || id.indexOf(0) >= 0)
                    && new HashSet<>(experienceIds).size() == experienceIds.size();
            default -> false;
        };
        if (!validSelection || invalidText(send.baseText(), 100_000) || invalidText(send.source(), 100)) {
            throw new CustomException(ChatErrorCode.INVALID_REQUEST);
        }
        return new ChatSend(send.clientId(), send.kind(), send.text(), send.baseText(), send.source(), experienceIds, selectedModel, send.action(), send.responder());
    }

    private boolean invalidText(String value, int maxLength) {
        return value != null && (value.length() > maxLength || value.indexOf(0) >= 0);
    }

    private Optional<ChatExchange> storedExchange(long userId, Long questionId, String clientId) {
        var stored = jdbc.sql("""
                SELECT *, question_id IS NOT DISTINCT FROM :questionId AS same_thread
                FROM chat_messages
                WHERE user_id = :userId AND client_id IN (:clientId, :replyId)
                ORDER BY id
                """).param("questionId", questionId, Types.BIGINT).param("userId", userId)
                .param("clientId", clientId).param("replyId", clientId + ":reply")
                .query((rs, rowNum) -> {
                    if (!rs.getBoolean("same_thread")) {
                        throw new CustomException(ChatErrorCode.CHAT_NOT_FOUND);
                    }
                    return messages.map(rs, rowNum);
                }).list();
        if (stored.isEmpty()) {
            return Optional.empty();
        }
        if (stored.size() != 2 || !"user".equals(stored.getFirst().role()) || !"assistant".equals(stored.getLast().role())) {
            throw new CustomException(ChatErrorCode.CHAT_NOT_FOUND);
        }
        return Optional.of(new ChatExchange(stored.getFirst(), stored.getLast()));
    }

    private ChatExchange saveExchange(long userId, Long questionId, ChatSend send, ChatMaterials.Prepared prepared,
                                      ModelReply reply, long generation, String responder) {
        // 모델 호출 뒤 같은 대화의 메시지 쌍을 저장하는 동안만 직렬화한다.
        String userLock = questionId == null ? "FOR NO KEY UPDATE" : "FOR KEY SHARE";
        long current = jdbc.sql("SELECT experience_chat_generation FROM users WHERE id = :userId " + userLock)
                .param("userId", userId).query(Long.class).optional()
                .orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
        if (questionId != null) {
            // 모델이 응답하는 동안 삭제된 문항에는 저장하지 않고, 저장 중에는 문항 삭제가 기다리게 한다.
            current = jdbc.sql("""
                    SELECT q.chat_generation FROM essay_questions q
                    JOIN question_sets s ON s.id = q.set_id
                    WHERE q.id = :questionId AND s.user_id = :userId
                    FOR NO KEY UPDATE OF q
                    """).param("questionId", questionId).param("userId", userId).query(Long.class).optional()
                    .orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
        }

        if (current != generation) {
            throw new CustomException(ChatErrorCode.CHAT_CLEARED);
        }

        var usedExperiences = "draft".equals(send.kind()) || "feedback".equals(send.action())
                ? prepared.usedExperiences() : List.of();
        List<ChatMessageView> inserted = jdbc.sql("""
                WITH sent AS (
                    INSERT INTO chat_messages (user_id, question_id, client_id, role, kind, text, base_text, source, writing_action)
                    VALUES (:userId, :questionId, :clientId, 'user', :kind, :text, :baseText, :source, :action)
                    ON CONFLICT (user_id, client_id) DO NOTHING
                    RETURNING *
                ), answered AS (
                    INSERT INTO chat_messages (user_id, question_id, client_id, role, kind, responder, model, text, candidate,
                                               base_text, source, writing_action, feedback, used_experiences, experience_candidates, candidates_status)
                    SELECT user_id, question_id, :replyId, 'assistant', kind, :responder, :model, :reply, :candidate,
                           base_text, source, writing_action, CAST(:feedback AS jsonb),
                           CAST(:usedExperiences AS jsonb), CAST(:candidates AS jsonb), :candidatesStatus
                    FROM sent
                    RETURNING *
                )
                SELECT * FROM sent
                UNION ALL
                SELECT * FROM answered
                ORDER BY id
                """).param("userId", userId).param("questionId", questionId, Types.BIGINT)
                .param("clientId", send.clientId()).param("kind", send.kind()).param("text", send.text())
                .param("baseText", send.baseText()).param("source", send.source()).param("replyId", send.clientId() + ":reply")
                .param("responder", responder).param("model", reply.model(), Types.VARCHAR)
                .param("action", send.action(), Types.VARCHAR)
                .param("feedback", reply.feedback() == null ? null : json.writeValueAsString(reply.feedback()), Types.VARCHAR)
                .param("reply", reply.reply()).param("candidate", reply.candidate())
                .param("usedExperiences", json.writeValueAsString(usedExperiences))
                .param("candidates", json.writeValueAsString(reply.candidates()))
                .param("candidatesStatus", reply.candidates().isEmpty() ? "none" : "pending")
                .query(messages::map).list();
        if (inserted.isEmpty()) {
            // 충돌한 INSERT 다음 SELECT는 먼저 커밋한 요청의 메시지 쌍을 읽는다.
            return storedExchange(userId, questionId, send.clientId())
                    .orElseThrow(() -> new CustomException(ChatErrorCode.CHAT_NOT_FOUND));
        }
        return new ChatExchange(inserted.getFirst(), inserted.getLast());
    }

    private List<ExperienceCandidate> sanitizeCandidates(List<ExperienceCandidate> candidates) {
        var cleaned = new ArrayList<ExperienceCandidate>();
        for (var candidate : candidates) {
            if (candidate == null || candidate.category() == null) {
                continue;
            }
            String category = candidate.category();
            boolean star = STAR_CATEGORIES.contains(category);
            String title = truncate(withoutNul(candidate.title()).strip(), 200);
            if (title.isEmpty() || !(star || CONTENT_CATEGORIES.contains(category))) {
                continue;
            }
            cleaned.add(new ExperienceCandidate(
                    Integer.toString(cleaned.size() + 1), category, title,
                    truncate(candidate.organization(), 200), truncate(candidate.period(), 100),
                    star ? truncate(candidate.situation(), 1000) : "",
                    star ? truncate(candidate.task(), 1000) : "",
                    star ? truncate(candidate.action(), 3000) : "",
                    star ? truncate(candidate.result(), 1000) : "",
                    star ? "" : truncate(candidate.content(), 4000)));
            if (cleaned.size() == MAX_CANDIDATES) {
                break;
            }
        }
        return cleaned;
    }

    private String truncate(String value, int maxLength) {
        String text = withoutNul(value);
        if (text.length() <= maxLength) {
            return text;
        }
        int end = Character.isHighSurrogate(text.charAt(maxLength - 1)) ? maxLength - 1 : maxLength;
        return text.substring(0, end);
    }

    private String withoutNul(String text) {
        return Objects.requireNonNullElse(text, "").replace("\0", "");
    }
}
