package com.janovel.domain.chat.client;

import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.ai.OpenAiResponses;
import com.janovel.global.exception.CustomException;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

public class OpenAiChatModel implements ChatModel {

    private static final String DEFAULT_MODEL = "gpt-6.2-sol";
    private static final String DEFAULT_DRAFT_MODEL = "gpt-6.3-astra";
    private static final int MAX_OUTPUT_TOKENS = 8_000;
    private static final Duration TIMEOUT = Duration.ofSeconds(55);
    private static final String ESSAY_GUIDE = readGuide("/prompts/essay-guide.md");
    private static final String REVISION_GUIDE = readGuide("/prompts/writing-revision.md");
    private static final String FEEDBACK_GUIDE = readGuide("/prompts/writing-feedback.md");

    private final OpenAiResponses responses;
    private final JsonMapper json;
    private final URI endpoint;
    private final String key;
    private final String model;
    private final String draftModel;
    private final ChatReplyFormat format;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    public OpenAiChatModel(JsonMapper json, URI endpoint, String key, String model, String draftModel,
                           OpenAiResponses responses) {
        this.responses = responses;
        this.json = json;
        this.endpoint = endpoint;
        this.key = key.strip();
        this.model = model.isBlank() ? DEFAULT_MODEL : model.strip();
        this.draftModel = draftModel.isBlank() ? DEFAULT_DRAFT_MODEL : draftModel.strip();
        this.format = new ChatReplyFormat(json);
    }

    private static String readGuide(String path) {
        try (var stream = OpenAiChatModel.class.getResourceAsStream(path)) {
            if (stream == null) {
                throw new IllegalStateException(path + " 안내문이 없습니다.");
            }
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }

    @Override
    public ModelReply reply(ChatPrompt request) {
        if (key.isEmpty()) {
            throw new CustomException(ChatErrorCode.WRITING_CHAT_UNAVAILABLE);
        }
        try {
            boolean draft = request.kind().equals("draft");
            boolean feedback = "feedback".equals(request.action());
            boolean proofread = "proofread".equals(request.action());
            String task;
            if (draft) {
                task = ESSAY_GUIDE + "\n" + ChatTaskRules.DRAFT;
            } else if (request.kind().equals("experience")) {
                task = ChatTaskRules.EXPERIENCE_CHAT + ChatTaskRules.EXPERIENCE_FIELDS;
            } else if ("extract".equals(request.action())) {
                task = ChatTaskRules.EXTRACT + ChatTaskRules.EXPERIENCE_FIELDS;
            } else if (proofread) {
                task = ChatTaskRules.PROOFREAD;
            } else {
                task = ESSAY_GUIDE + "\n" + REVISION_GUIDE + "\n" + (feedback ? FEEDBACK_GUIDE : ChatTaskRules.CHANGES_GUIDE);
                if ("answer".equals(request.action())) {
                    task += ChatTaskRules.ANSWER;
                } else if (!feedback) {
                    task += ChatTaskRules.NEW_EXPERIENCE + ChatTaskRules.EXPERIENCE_FIELDS;
                }
            }
            // GPT-6.2 이후 최상위 instructions는 캐시되지 않아, 고정 지시를 input 첫 developer 메시지로 보낸다.
            var input = new ArrayList<Map<String, String>>();
            input.add(Map.of("role", "developer", "content", ChatTaskRules.INSTRUCTIONS + task));
            request.history().forEach(turn -> input.add(Map.of("role", turn.role(), "content", turn.text())));
            input.add(Map.of("role", "user", "content",
                    "현재 대화 자료:\n" + request.materials() + "\n\n새 요청:\n" + request.request()));
            boolean useDraftModel = draft || feedback;
            String selectedModel = request.model() != null ? request.model()
                    : useDraftModel ? draftModel : proofread ? "gpt-6-luna" : model;
            String effort = useDraftModel ? "high" : "medium";
            var body = Map.of("model", selectedModel, "store", false, "input", input,
                    "reasoning", Map.of("effort", effort), "max_output_tokens", MAX_OUTPUT_TOKENS,
                    "text", Map.of("format", Map.of("type", "json_schema", "name", "writing_chat",
                            "strict", true, "schema", format.schema(ChatReplyFormat.shape(request)))));
            var response = requestModel(request.userId(), request.kind(), selectedModel, effort, json.writeValueAsString(body));
            return readReply(response, request, selectedModel);
        } catch (JacksonException exception) {
            throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED, exception);
        }
    }

    private JsonNode requestModel(long userId, String feature, String selectedModel, String effort, String body) {
        var request = HttpRequest.newBuilder(endpoint).timeout(TIMEOUT)
                .header("Content-Type", "application/json").header("Authorization", "Bearer " + key)
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        try {
            var result = responses.send(http, request, userId, feature, selectedModel, effort);
            return switch (result.statusCode()) {
                case 200 -> result.body();
                case 408, 504 -> throw new CustomException(ChatErrorCode.WRITING_CHAT_TIMEOUT);
                case 429 -> throw new CustomException(result.quotaExhausted()
                        ? ChatErrorCode.WRITING_CHAT_UNAVAILABLE : ChatErrorCode.AI_BUSY);
                default -> throw new CustomException(ChatErrorCode.WRITING_CHAT_UNAVAILABLE);
            };
        } catch (TimeoutException exception) {
            throw new CustomException(ChatErrorCode.WRITING_CHAT_TIMEOUT, exception);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new CustomException(ChatErrorCode.WRITING_CHAT_UNAVAILABLE, exception);
        } catch (ExecutionException exception) {
            var code = exception.getCause() instanceof HttpTimeoutException
                    ? ChatErrorCode.WRITING_CHAT_TIMEOUT : ChatErrorCode.WRITING_CHAT_UNAVAILABLE;
            throw new CustomException(code, exception.getCause());
        }
    }

    private ModelReply readReply(JsonNode response, ChatPrompt request, String selectedModel) {
        if (response != null && response.path("status").asString("").equals("completed")) {
            for (JsonNode item : response.path("output")) {
                for (JsonNode part : item.path("content")) {
                    if (part.path("type").asString("").equals("output_text")) {
                        var message = format.readMessage(json.readTree(part.path("text").asString("")), request, selectedModel);
                        if (message == null) break;
                        return message;
                    }
                }
            }
        }
        throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
    }
}
