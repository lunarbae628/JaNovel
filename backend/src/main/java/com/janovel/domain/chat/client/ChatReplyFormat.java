package com.janovel.domain.chat.client;

import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.dto.WritingFeedback;
import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.global.exception.CustomException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 작업별 응답 JSON 스키마와 모델이 낸 JSON 객체를 {@link ModelReply}로 읽는 규칙. 모든 ChatModel이 같이 쓴다. */
public final class ChatReplyFormat {

    public enum Shape { CANDIDATE, CHANGES, FEEDBACK }

    private static final String SCHEMA = """
            {
              "type":"object","additionalProperties":false,
              "required":["reply","%1$s","experienceCandidates"],
              "properties":{
                "reply":{"type":"string"},
                "%1$s":%2$s,
                "experienceCandidates":{"type":"array","items":{
                  "type":"object","additionalProperties":false,
                  "required":["key","category","title","organization","period","situation","task","action","result","content"],
                  "properties":{
                    "key":{"type":"string"},"category":{"type":"string"},"title":{"type":"string"},
                    "organization":{"type":"string"},"period":{"type":"string"},"situation":{"type":"string"},
                    "task":{"type":"string"},"action":{"type":"string"},"result":{"type":"string"},"content":{"type":"string"}
                  }
                }}
              }
            }
            """;
    private static final String CHANGES_SCHEMA = """
            {"type":"array","items":{
              "type":"object","additionalProperties":false,"required":["original","replacement"],
              "properties":{"original":{"type":"string"},"replacement":{"type":"string"}}
            }}
            """;
    private static final String FEEDBACK_SCHEMA = """
            {
              "type":"object","additionalProperties":false,"required":["reply","points","checks"],
              "properties":{
                "reply":{"type":"string"},
                "points":{"type":"array","minItems":1,"maxItems":4,"items":{
                  "type":"object","additionalProperties":false,
                  "required":["type","title","quote","reason","question","suggestion"],
                  "properties":{
                    "type":{"type":"string","enum":["ask","improve","keep"]},
                    "title":{"type":"string"},"quote":{"type":"string"},"reason":{"type":"string"},
                    "question":{"type":"string"},"suggestion":{"type":"string"}
                  }
                }},
                "checks":{"type":"array","maxItems":4,"items":{
                  "type":"object","additionalProperties":false,"required":["title","resolved"],
                  "properties":{"title":{"type":"string"},"resolved":{"type":"boolean"}}
                }}
              }
            }
            """;

    private final JsonMapper json;
    private final JsonNode candidateSchema;
    private final JsonNode changesSchema;
    private final JsonNode feedbackSchema;

    public ChatReplyFormat(JsonMapper json) {
        this.json = json;
        this.candidateSchema = json.readTree(SCHEMA.formatted("candidate", "{\"type\":\"string\"}"));
        this.changesSchema = json.readTree(SCHEMA.formatted("changes", CHANGES_SCHEMA));
        this.feedbackSchema = json.readTree(FEEDBACK_SCHEMA);
    }

    public static Shape shape(ChatPrompt prompt) {
        if (prompt.kind().equals("draft") || prompt.kind().equals("experience")
                || "extract".equals(prompt.action()) || "proofread".equals(prompt.action())) {
            return Shape.CANDIDATE;
        }
        return "feedback".equals(prompt.action()) ? Shape.FEEDBACK : Shape.CHANGES;
    }

    public JsonNode schema(Shape shape) {
        return switch (shape) {
            case CANDIDATE -> candidateSchema;
            case CHANGES -> changesSchema;
            case FEEDBACK -> feedbackSchema;
        };
    }

    /** output은 모델이 낸 JSON 객체 하나다. 형식이 틀리면 WRITING_CHAT_FAILED다. */
    public ModelReply read(JsonNode output, ChatPrompt prompt, String model) {
        if (!matches(output, schema(shape(prompt)))) throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
        ModelReply message = readMessage(output, prompt, model);
        if (message == null) throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
        return message;
    }

    // 기기는 구조화 출력을 보장하지 않는다. 위 세 스키마는 모든 속성이 필수이고 추가 속성을 허용하지 않는다.
    public static boolean matches(JsonNode value, JsonNode schema) {
        if (value == null) return false;
        return switch (schema.path("type").asString()) {
            case "object" -> value.isObject() && value.size() == schema.path("required").size()
                    && schema.path("required").valueStream().allMatch(key ->
                    matches(value.get(key.asString()), schema.path("properties").path(key.asString())));
            case "array" -> value.isArray() && value.size() >= schema.path("minItems").asInt(0)
                    && value.size() <= schema.path("maxItems").asInt(Integer.MAX_VALUE)
                    && value.valueStream().allMatch(item -> matches(item, schema.path("items")));
            case "string" -> value.isString() && (!schema.has("enum")
                    || schema.path("enum").valueStream().anyMatch(value::equals));
            case "boolean" -> value.isBoolean();
            default -> false;
        };
    }

    // OpenAI 응답의 불완전한 메시지는 건너뛰고 다음 메시지를 확인한다.
    ModelReply readMessage(JsonNode output, ChatPrompt prompt, String model) {
        if (output == null || !output.path("reply").isString()) {
            return null;
        }
        var shape = shape(prompt);
        if (shape == Shape.FEEDBACK) {
            return readFeedback(output, model);
        }
        if (shape == Shape.CANDIDATE && !output.path("candidate").isString()) {
            return null;
        }
        String reply = output.path("reply").asString("").strip();
        var candidates = readCandidates(output.path("experienceCandidates"));
        if (shape == Shape.CANDIDATE) {
            return new ModelReply(reply, output.path("candidate").asString().strip(), candidates, model);
        }
        String base = json.readTree(prompt.materials()).path("baseText").asString("");
        var revision = applyChanges(base, output.path("changes"));
        if (revision.isEmpty()) {
            if (reply.isBlank()) throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
            return new ModelReply(reply, "", List.of(), model, null, true);
        }
        return new ModelReply(reply, revision.get(), candidates, model);
    }

    private ModelReply readFeedback(JsonNode output, String model) {
        if (!output.path("points").isArray() || !output.path("checks").isArray()) {
            return null;
        }
        // DTO 변환 전에 검사해 숫자 제목이나 문자열 "true"가 정상 값으로 바뀌지 않게 한다.
        var fields = feedbackSchema.at("/properties/points/items/required");
        if (output.path("points").valueStream().anyMatch(point -> fields.valueStream()
                .anyMatch(field -> !point.path(field.asString()).isString()))
                || output.path("checks").valueStream().anyMatch(check ->
                !check.path("title").isString() || !check.path("resolved").isBoolean())) {
            return null;
        }
        var points = output.path("points").valueStream()
                .map(point -> json.treeToValue(point, WritingFeedback.Point.class)).toList();
        var checks = output.path("checks").valueStream()
                .map(check -> json.treeToValue(check, WritingFeedback.Check.class)).toList();
        return new ModelReply(output.path("reply").asString().strip(), "", List.of(), model,
                new WritingFeedback(points, checks));
    }

    // 형식은 맞지만 원문에서 위치를 정할 수 없으면 Optional.empty(), 수정할 내용이 없으면 빈 문자열이다.
    private static Optional<String> applyChanges(String body, JsonNode changes) {
        if (!changes.isArray()) throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
        if (changes.isEmpty()) return Optional.of("");
        record Edit(int start, int end, String replacement) {}
        var edits = new ArrayList<Edit>();
        for (var change : changes) {
            if (!change.path("original").isString() || !change.path("replacement").isString()) {
                throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
            }
            String original = change.path("original").asString();
            String replacement = change.path("replacement").asString();
            if (original.indexOf(0) >= 0 || replacement.indexOf(0) >= 0) {
                throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
            }
            // 앞선 수정으로 위치가 바뀌지 않도록 요청 시점의 본문에서 찾고, 불일치 뒤에도 나머지 형식을 검사한다.
            int start = body.indexOf(original);
            if (start < 0 || start != body.lastIndexOf(original) || (body.isEmpty() && changes.size() != 1)) continue;
            edits.add(new Edit(start, start + original.length(), replacement));
        }
        if (edits.size() != changes.size()) return Optional.empty();
        edits.sort(Comparator.comparingInt(Edit::start));
        var result = new StringBuilder();
        int cursor = 0;
        for (var edit : edits) {
            if (edit.start() < cursor) return Optional.empty();
            result.append(body, cursor, edit.start()).append(edit.replacement());
            cursor = edit.end();
        }
        String candidate = result.append(body, cursor, body.length()).toString();
        if (candidate.isBlank() || candidate.length() > 100_000) throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
        return Optional.of(candidate.equals(body) ? "" : candidate);
    }

    private List<ExperienceCandidate> readCandidates(JsonNode candidates) {
        var result = new ArrayList<ExperienceCandidate>();
        if (!candidates.isArray()) {
            return result;
        }
        var required = candidateSchema.path("properties").path("experienceCandidates").path("items").path("required");
        for (JsonNode candidate : candidates) {
            if (!candidate.isObject() || required.valueStream().map(JsonNode::asString)
                    .anyMatch(field -> !candidate.path(field).isString())) {
                continue;
            }
            result.add(new ExperienceCandidate(
                    candidate.path("key").asString(""), candidate.path("category").asString(""),
                    candidate.path("title").asString(""), candidate.path("organization").asString(""),
                    candidate.path("period").asString(""), candidate.path("situation").asString(""),
                    candidate.path("task").asString(""), candidate.path("action").asString(""),
                    candidate.path("result").asString(""), candidate.path("content").asString("")));
        }
        return result;
    }
}
