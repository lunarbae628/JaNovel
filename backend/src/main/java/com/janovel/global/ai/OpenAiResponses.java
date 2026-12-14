package com.janovel.global.ai;

import java.net.ConnectException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.concurrent.ExecutionException;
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

    public record Result(int statusCode, JsonNode body) {}

    /** 호출 결과는 도메인별 출력 검증 전에 확정한다. 미완료나 잘못된 출력에도 비용이 든다. */
    public Result send(HttpClient client, HttpRequest request, long userId, String feature, String model, String effort,
                       long inputEstimate, int maxOutputTokens)
            throws InterruptedException, ExecutionException, TimeoutException {
        long deadline = System.nanoTime() + request.timeout().orElseThrow().toNanos();
        var reservation = recorder.reserve(userId, feature, model, inputEstimate, maxOutputTokens, deadline);
        // DB 선점을 기다린 시간도 모델 호출 기한에 포함한다. 전송 전 취소에는 사용량이 없다.
        boolean interrupted = Thread.interrupted();
        if (interrupted || deadline - System.nanoTime() <= 0) {
            if (reservation != null) recorder.release(reservation);
            if (interrupted) throw new InterruptedException();
            throw new TimeoutException();
        }
        var calledAt = reservation == null ? OffsetDateTime.now(ZoneOffset.UTC) : reservation.calledAt();
        boolean rejected = false;
        long start = System.nanoTime();
        String status = "failed";
        JsonNode body = MissingNode.getInstance();
        try {
            var call = client.sendAsync(request, HttpResponse.BodyHandlers.ofString());
            HttpResponse<String> response;
            try {
                response = call.get(Math.max(1, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
            } catch (TimeoutException | InterruptedException exception) {
                call.cancel(true);
                if (exception instanceof TimeoutException) {
                    status = "timeout";
                }
                throw exception;
            } catch (ExecutionException exception) {
                rejected = exception.getCause() instanceof ConnectException;
                if (exception.getCause() instanceof HttpTimeoutException) {
                    status = "timeout";
                }
                throw exception;
            }
            // 명시적인 요청 거절은 돌려주되 408, 5xx, 전송 도중 연결 종료는 과금 여부를 알 수 없다.
            rejected = response.statusCode() >= 400 && response.statusCode() < 500 && response.statusCode() != 408;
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
                recorder.record(userId, feature, model, effort, status, calledAt, durationMs, body.path("usage"),
                        reservation, rejected);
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
