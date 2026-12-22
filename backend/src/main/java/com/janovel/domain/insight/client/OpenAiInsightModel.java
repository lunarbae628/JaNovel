package com.janovel.domain.insight.client;

import com.janovel.domain.insight.app.InsightInput;
import com.janovel.domain.insight.app.StrategyInput;
import com.janovel.domain.insight.dto.ApplicationStrategy;
import com.janovel.domain.insight.app.InsightSanitizer;
import com.janovel.domain.insight.dto.PostingInsight;
import com.janovel.global.ai.OpenAiResponses;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** OpenAI Responses API의 웹 검색으로 공고 인사이트를 만든다. */
public class OpenAiInsightModel implements InsightModel {

    private static final Logger LOG = LoggerFactory.getLogger(OpenAiInsightModel.class);
    private static final String DEFAULT_RESEARCH_MODEL = "gpt-6.2-sol";
    private static final String DEFAULT_STRATEGY_MODEL = "gpt-6.3-astra";
    private static final String EFFORT = "high";
    private static final int MAX_OUTPUT_TOKENS = 30_000;
    private static final Duration TIMEOUT = Duration.ofSeconds(180);
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");
    private static final String GUIDE = readGuide("/prompts/posting-insight.md");

    private static final String STRATEGY_GUIDE = readGuide("/prompts/application-strategy.md");
    private final JsonMapper json;
    private final URI endpoint;
    private final String key;
    private final String researchModel;
    private final String strategyModel;
    private final OpenAiResponses responses;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    public OpenAiInsightModel(JsonMapper json, URI endpoint, String key, String researchModel, String strategyModel,
                              OpenAiResponses responses) {
        this.json = json;
        this.endpoint = endpoint;
        this.key = key.strip();
        this.researchModel = researchModel == null || researchModel.isBlank()
                ? DEFAULT_RESEARCH_MODEL : researchModel.strip();
        this.strategyModel = strategyModel == null || strategyModel.isBlank()
                ? DEFAULT_STRATEGY_MODEL : strategyModel.strip();
        this.responses = responses;
    }

    private static String readGuide(String path) {
        try (var stream = OpenAiInsightModel.class.getResourceAsStream(path)) {
            if (stream == null) {
                throw new IllegalStateException(path + " 안내문이 없습니다.");
            }
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }

    @Override
    public InsightReply analyze(Long userId, InsightInput input) {
        try {
            // GPT-6.2 이후 최상위 instructions는 캐시되지 않아 고정 지시를 input 첫 developer 메시지로 보낸다.
            String guide = GUIDE.replace("{오늘}", LocalDate.now(KST).toString());
            var body = Map.of(
                    "max_output_tokens", MAX_OUTPUT_TOKENS,
                    "tools", List.of(Map.of("type", "web_search")), "tool_choice", "required",
                    "include", List.of("web_search_call.action.sources"),
                    "input", List.of(Map.of("role", "developer", "content", guide),
                            Map.of("role", "user", "content", userMessage(input))),
                    "text", Map.of("format", Map.of("type", "json_schema", "name", "posting_insight",
                            "strict", true, "schema", PostingInsight.jsonSchema())));
            var response = send(userId, researchModel, body);
            return read(response);
        } catch (JacksonException exception) {
            throw new InsightModelException("인사이트 응답을 처리하지 못했습니다.", exception);
        }
    }

    @Override
    public ApplicationStrategy.Advice advise(long userId, StrategyInput input) {
        // 개인 경험은 공개 조사와 대화 이력을 공유하지 않으며 웹 검색 도구도 제공하지 않는다.
        var body = Map.of(
                "max_output_tokens", 12_000,
                "input", List.of(Map.of("role", "developer", "content", STRATEGY_GUIDE),
                        Map.of("role", "user", "content", json.writeValueAsString(input))),
                "text", Map.of("format", Map.of("type", "json_schema", "name", "application_strategy",
                        "strict", true, "schema", ApplicationStrategy.jsonSchema())));
        var response = send(userId, strategyModel, body);
        if ("completed".equals(response.path("status").asString(""))) {
            for (var item : response.path("output")) {
                if (!"message".equals(item.path("type").asString(""))) continue;
                for (var part : item.path("content")) {
                    if ("output_text".equals(part.path("type").asString(""))) {
                        return json.readValue(part.path("text").asString(""), ApplicationStrategy.Advice.class);
                    }
                }
            }
        }
        throw new InsightModelException("지원 전략 응답을 완료하지 못했습니다.");
    }

    static String userMessage(InsightInput input) {
        var posting = new StringBuilder();
        for (var section : orEmpty(input.sections())) {
            posting.append("## ").append(section.title()).append('\n').append(section.body()).append("\n\n");
        }
        if (!orEmpty(input.stages()).isEmpty()) {
            posting.append("## 전형\n").append(String.join(" → ", input.stages())).append("\n\n");
        }
        if (!orEmpty(input.questions()).isEmpty()) {
            posting.append("## 자소서 문항\n");
            input.questions().forEach(question -> posting.append("- ").append(question.prompt())
                    .append(question.limit() == null ? "" : " (" + question.limit() + "자)").append('\n'));
            posting.append('\n');
        }
        if (input.sourceText() != null && !input.sourceText().isBlank()) {
            posting.append("## 원문\n").append(input.sourceText());
        }
        // 공고 안의 닫는 표시가 구분을 끝내지 못하게 지운다.
        String wrapped = posting.toString().strip().replace("</공고 원문>", "");
        return "회사: " + input.company() + "\n직무: " + input.role()
                + (input.deadline() == null || input.deadline().isBlank() ? "" : "\n마감: " + input.deadline())
                + "\n\n<공고 원문>\n" + wrapped + "\n</공고 원문>";
    }

    private static <T> List<T> orEmpty(List<T> list) {
        return list == null ? List.of() : list;
    }

    private JsonNode send(Long userId, String model, Map<String, ?> payload) {
        var body = new LinkedHashMap<String, Object>(payload);
        body.put("model", model);
        body.put("store", false);
        body.put("reasoning", Map.of("effort", EFFORT));
        var request = HttpRequest.newBuilder(endpoint).timeout(TIMEOUT)
                .header("Content-Type", "application/json").header("Authorization", "Bearer " + key)
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
        try {
            var result = responses.send(http, request, userId, "insight", model, EFFORT);
            if (result.statusCode() != 200) {
                throw new InsightModelException("OpenAI 응답 코드 " + result.statusCode()
                        + (result.quotaExhausted() ? " (크레딧 소진)" : ""));
            }
            return result.body();
        } catch (TimeoutException exception) {
            throw new InsightModelException("인사이트 호출 시간이 초과됐습니다.", exception);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new InsightModelException("인사이트 호출이 중단됐습니다.", exception);
        } catch (ExecutionException exception) {
            throw new InsightModelException("인사이트 호출에 실패했습니다.", exception.getCause());
        }
    }

    private InsightReply read(JsonNode response) {
        if (!response.path("status").asString("").equals("completed")) {
            throw new InsightModelException("응답이 완료되지 않았습니다. status=" + response.path("status").asString(""));
        }
        Set<String> searched = new LinkedHashSet<>();
        int searches = 0;
        boolean searchedSuccessfully = false;
        String text = null;
        for (JsonNode item : response.path("output")) {
            switch (item.path("type").asString("")) {
                case "web_search_call" -> {
                    searches++;
                    if (!"completed".equals(item.path("status").asString(""))) continue;
                    searchedSuccessfully = true;
                    for (JsonNode source : item.path("action").path("sources")) {
                        addUrl(searched, source.path("url"));
                    }
                }
                case "message" -> {
                    for (JsonNode part : item.path("content")) {
                        if (!part.path("type").asString("").equals("output_text")) continue;
                        text = part.path("text").asString(""); // 마지막 메시지의 출력이 최종 답이다
                        for (JsonNode annotation : part.path("annotations")) {
                            addUrl(searched, annotation.path("url"));
                            addUrl(searched, annotation.path("url_citation").path("url"));
                        }
                    }
                }
                default -> { }
            }
        }
        LOG.info("insight searches={}", searches);
        if (!searchedSuccessfully) {
            throw new InsightModelException("완료된 웹 검색이 없습니다.");
        }
        if (text == null) {
            throw new InsightModelException("응답에 출력 텍스트가 없습니다.");
        }
        try {
            var insight = json.readValue(text, PostingInsight.class);
            return new InsightReply(InsightSanitizer.clean(insight, searched), researchModel);
        } catch (JacksonException | IllegalArgumentException exception) {
            throw new InsightModelException("인사이트 형식이 맞지 않습니다.", exception);
        }
    }

    private static void addUrl(Set<String> urls, JsonNode url) {
        if (url.isString() && !url.asString().isBlank()) {
            urls.add(url.asString());
        }
    }
}
