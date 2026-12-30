package com.janovel.global.ai;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.concurrent.ExecutionException;
import java.util.function.BooleanSupplier;
import java.util.concurrent.CancellationException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.MissingNode;

@Component
public class OpenAiResponses {

    private static final Logger LOG = LoggerFactory.getLogger(OpenAiResponses.class);
    private final JsonMapper json;
    private final OpenAiUsageRecorder recorder;

    public OpenAiResponses(JsonMapper json, OpenAiUsageRecorder recorder) {
        this.json = json;
        this.recorder = recorder;
    }

    public record Result(int statusCode, JsonNode body) {

        /** 429 중 계정 크레딧·예산 소진은 잠시 뒤 다시 보내도 풀리지 않으므로 요청 한도 초과와 구분한다. */
        public boolean quotaExhausted() {
            var error = body.path("error");
            boolean exhausted = statusCode == 429 && ("insufficient_quota".equals(error.path("code").asString(""))
                    || "insufficient_quota".equals(error.path("type").asString("")));
            if (exhausted) {
                LOG.warn("OpenAI 크레딧 또는 예산이 소진돼 AI 요청을 처리하지 못했습니다.");
            }
            return exhausted;
        }
    }

    /** `userId`가 `null`이면 사용자 없이 기록한다. 호출 결과는 도메인별 출력 검증 전에 확정한다. 미완료나 잘못된 출력에도 비용이 든다. */
    public Result send(HttpClient client, HttpRequest request, Long userId, String feature, String model, String effort)
            throws InterruptedException, ExecutionException, TimeoutException {
        return send(client, request, userId, feature, model, effort, null);
    }

    public Result send(HttpClient client, HttpRequest request, Long userId, String feature, String model, String effort,
                       BooleanSupplier cancelled) throws InterruptedException, ExecutionException, TimeoutException {
        if (cancelled != null && cancelled.getAsBoolean()) throw new CancellationException();
        long deadline = System.nanoTime() + request.timeout().orElseThrow().toNanos();
        if (Thread.interrupted()) throw new InterruptedException();
        if (deadline - System.nanoTime() <= 0) throw new TimeoutException();
        var calledAt = OffsetDateTime.now(ZoneOffset.UTC);
        long start = System.nanoTime();
        String status = "failed";
        JsonNode body = MissingNode.getInstance();
        try {
            var call = client.sendAsync(request, HttpResponse.BodyHandlers.ofString());
            HttpResponse<String> response;
            try {
                while (true) {
                    long left = deadline - System.nanoTime();
                    if (left <= 0) throw new TimeoutException();
                    try {
                        response = call.get(cancelled == null ? left : Math.min(left, TimeUnit.SECONDS.toNanos(1)), TimeUnit.NANOSECONDS);
                        break;
                    } catch (TimeoutException e) {
                        if (cancelled == null || deadline - System.nanoTime() <= 0) throw e;
                        if (cancelled.getAsBoolean()) throw new CancellationException();
                    }
                }
            } catch (RuntimeException exception) {
                call.cancel(true);
                throw exception;
            } catch (TimeoutException | InterruptedException exception) {
                call.cancel(true);
                if (exception instanceof TimeoutException) {
                    status = "timeout";
                }
                throw exception;
            } catch (ExecutionException exception) {
                if (exception.getCause() instanceof HttpTimeoutException) {
                    status = "timeout";
                }
                throw exception;
            }
            body = parse(response.body());
            status = switch (response.statusCode()) {
                case 408, 504 -> "timeout";
                case 200 -> switch (body.path("status").asString("")) {
                    case "completed" -> "completed";
                    case "incomplete" -> "incomplete";
                    default -> "failed";
                };
                default -> "failed";
            };
            return new Result(response.statusCode(), body);
        } finally {
            long durationMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
            try {
                recorder.record(userId, feature, model, effort, status, calledAt, durationMs, body.path("usage"));
            } catch (RuntimeException exception) {
                LOG.warn("OpenAI 사용량을 기록하지 못했습니다. ({})", exception.getClass().getSimpleName());
            }
        }
    }

    private JsonNode parse(String body) {
        try {
            return json.readTree(body);
        } catch (JacksonException exception) {
            // 게이트웨이 오류 등 JSON이 아닌 응답도 상태 코드로 처리한다.
            return MissingNode.getInstance();
        }
    }
}
