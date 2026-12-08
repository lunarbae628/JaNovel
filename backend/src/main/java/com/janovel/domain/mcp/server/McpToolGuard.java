package com.janovel.domain.mcp.server;

import com.janovel.global.exception.CustomException;
import com.janovel.global.security.RequestRateLimiter;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import java.util.Arrays;
import java.util.Collection;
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

    McpToolGuard(RequestRateLimiter limits, JsonMapper json) {
        this.limits = limits;
        this.json = json;
    }

    void check(McpCaller caller, String... scopes) {
        long retry = limits.recordRequest(caller.userId(), RequestRateLimiter.Target.MCP);
        if (retry > 0) throw new ToolError(retry + "초 뒤에 다시 시도해 주세요.");
        if (Arrays.stream(scopes).noneMatch(caller.scopes()::contains)) {
            throw new ToolError("연결할 때 이 작업을 허용하지 않았어요. JaNovel 설정에서 연결을 끊고 다시 연결해 주세요.");
        }
    }

    CallToolResult run(String tool, LongFunction<?> action, String... scopes) {
        var caller = McpCaller.current();
        try {
            check(caller, scopes);
            var result = action.apply(caller.userId());
            var response = CallToolResult.builder().addTextContent(json.writeValueAsString(result)).isError(false).build();
            log.info("userId={} tool={} count={} result=ok", caller.userId(), tool,
                    result instanceof Collection<?> items ? items.size() : 1);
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
