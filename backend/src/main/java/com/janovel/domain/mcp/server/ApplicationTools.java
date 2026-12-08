package com.janovel.domain.mcp.server;

import com.janovel.domain.mcp.auth.McpScopes;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import java.time.LocalDate;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class ApplicationTools {
    private final McpToolGuard guard;
    private final JdbcClient jdbc;

    ApplicationTools(McpToolGuard guard, JdbcClient jdbc) {
        this.guard = guard;
        this.jdbc = jdbc;
    }

    record Summary(long id, String company, String role, String status, LocalDate deadline) {}

    @McpTool(name = "list_applications", description = "일정을 연결할 내 지원 건의 회사, 직무, 상태와 마감일을 조회합니다.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public CallToolResult listApplications() {
        return guard.run("list_applications", user -> jdbc.sql("""
                SELECT a.id, a.company, a.role, s.name AS status, a.deadline_date AS deadline
                FROM applications a JOIN application_statuses s ON s.id = a.status_id
                WHERE a.user_id = ? ORDER BY a.id DESC
                """).param(user).query(Summary.class).list(), McpScopes.POSTINGS_ADD, McpScopes.SCHEDULE_ADD);
    }
}
