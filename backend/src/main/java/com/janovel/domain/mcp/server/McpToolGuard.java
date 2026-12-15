package com.janovel.domain.mcp.server;

import com.janovel.global.exception.CustomException;
import com.janovel.global.security.RequestRateLimiter;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import jakarta.validation.Validator;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.function.LongFunction;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
class McpToolGuard {
    private static final Logger log = LoggerFactory.getLogger(McpToolGuard.class);
    private final RequestRateLimiter limits;
    private final JsonMapper json;
    private final Validator validator;

    McpToolGuard(RequestRateLimiter limits, JsonMapper json, Validator validator) {
        this.limits = limits;
        this.json = json;
        this.validator = validator;
    }

    void check(McpCaller caller, String... scopes) {
        long retry = limits.recordRequest(caller.userId(), RequestRateLimiter.Target.MCP);
        if (retry > 0) throw new ToolError(retry + "초 뒤에 다시 시도해 주세요.");
        if (Arrays.stream(scopes).noneMatch(caller.scopes()::contains)) {
            throw new ToolError("연결할 때 이 작업을 허용하지 않았어요. 사용 중인 AI에서 JaNovel을 다시 연결하고 필요한 작업을 선택해 주세요.");
        }
    }

    List<String> errors(Object input) {
        if (input == null) return List.of("항목이 비어 있어요.");
        return validator.validate(input).stream()
                .map(v -> v.getPropertyPath() + ": " + v.getMessage()).sorted().toList();
    }

    void validate(Object input) {
        var errors = errors(input);
        if (!errors.isEmpty()) throw new ToolError(String.join("\n", errors));
    }

    record Batch(Object value, int count, boolean hasErrors) {}

    CallToolResult run(String tool, LongFunction<?> action, String... scopes) {
        var caller = McpCaller.current();
        try {
            check(caller, scopes);
            var result = action.apply(caller.userId());
            var batch = result instanceof Batch b ? b :
                    new Batch(result, result instanceof Collection<?> items ? items.size() : 1, false);
            var response = CallToolResult.builder().addTextContent(json.writeValueAsString(batch.value()))
                    .isError(batch.hasErrors()).build();
            log.info("userId={} tool={} count={} result={}", caller.userId(), tool, batch.count(),
                    batch.hasErrors() ? "invalid_items" : "ok");
            return response;
        } catch (RuntimeException failure) {
            log.info("userId={} tool={} count=0 result=error", caller.userId(), tool);
            String message = failure instanceof ToolError || failure instanceof CustomException
                    ? failure.getMessage() : "요청을 처리하지 못했어요.";
            return CallToolResult.builder().addTextContent(message).isError(true).build();
        }
    }

    static class ToolError extends RuntimeException {
        ToolError(String message) { super(message); }
    }
}
