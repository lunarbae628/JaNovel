package com.janovel.domain.mcp.server;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.janovel.domain.application.app.ApplicationService;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.application.dto.Deadline;
import com.janovel.domain.auth.app.AuthProperties;
import com.janovel.domain.mcp.auth.McpProperties;
import com.janovel.domain.mcp.auth.McpScopes;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import java.net.URI;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class ApplicationTools {
    private final McpToolGuard guard;
    private final JdbcClient jdbc;

    private final ApplicationService applications;
    private final String frontendUrl;

    ApplicationTools(McpToolGuard guard, JdbcClient jdbc, ApplicationService applications,
            McpProperties properties, AuthProperties auth) {
        this.applications = applications;
        this.frontendUrl = properties.frontendUrl(auth);
        this.guard = guard;
        this.jdbc = jdbc;
    }

    record Summary(long id, String company, String role, String status, LocalDate deadline,
                   @JsonFormat(pattern = "HH:mm") LocalTime deadlineTime) {}

    @McpTool(name = "list_applications", description = "내 지원 건의 회사, 직무, 상태, 마감일과 시각을 조회합니다.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public CallToolResult listApplications() {
        return guard.run("list_applications", user -> jdbc.sql("""
                SELECT a.id, a.company, a.role, s.name AS status, a.deadline_date AS deadline, a.deadline_time
                FROM applications a JOIN application_statuses s ON s.id = a.status_id
                WHERE a.user_id = ? ORDER BY a.id DESC
                """).param(user).query(Summary.class).list(), McpScopes.POSTINGS_ADD, McpScopes.SCHEDULE_ADD,
                McpScopes.SUBMISSIONS_READ, McpScopes.INTERVIEW_QUESTIONS,
                McpScopes.WRITING_MANAGE, McpScopes.SUBMISSIONS_CHANGE, McpScopes.INSIGHTS_WRITE);
    }

    public record Question(String prompt, @McpToolParam(required = false) Integer limit) {}

    @McpTool(name = "add_posting", description = """
            원문 링크가 있는 공고를 등록합니다. 직무가 여러 개이고 사용자가 지정하지 않았을 때만 하나를 고르도록 물으세요.
            저장 전에는 “회사 · 직무 · 마감 · 자소서 N문항” 한 줄과 “등록할까요?”만 보여 주고 확인을 기다리세요.
            채팅에서 생략한 공고 상세와 전형도 빠짐없이 보내고, 문항은 원문 그대로 적으세요.
            게시일·접수 시작일은 마감일이 아닙니다. 확인하지 못한 값은 비워 두세요.
            성공하면 반환된 url로 “등록했습니다. [공고 확인하기](url)”만 답하세요. 추가 제안이나 후속 질문은 하지 마세요.
            원문을 읽을 수 없으면 JaNovel 웹의 링크 가져오기를 안내하세요.
            """, annotations = @McpTool.McpAnnotations(destructiveHint = false, idempotentHint = true))
    public CallToolResult addPosting(String company, String role, String sourceUrl,
            @McpToolParam(required = false) String sourceText, @McpToolParam(required = false) Deadline deadline,
            @McpToolParam(required = false) List<ApplicationRegistration.Section> sections,
            @McpToolParam(required = false) List<String> stages, @McpToolParam(required = false) List<Question> questions) {
        return guard.run("add_posting", user -> {
            URI uri;
            try {
                uri = URI.create(sourceUrl == null ? "" : sourceUrl.strip());
            } catch (IllegalArgumentException e) {
                throw invalidUrl();
            }
            if (uri.getHost() == null || !("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))) {
                throw invalidUrl();
            }
            var request = new ApplicationRegistration(company, role, deadline, uri.toString(), sourceText, sections, stages,
                    questions == null ? List.of() : questions.stream().map(q -> q == null ? null :
                            new ApplicationRegistration.Question(q.prompt(), q.limit(), null)).toList());
            guard.validate(request);
            long id = applications.register(user, request, McpRequestKeys.sha256(request));
            return Map.of("id", id, "url", frontendUrl + "application/" + id);
        }, McpScopes.POSTINGS_ADD);
    }

    private static McpToolGuard.ToolError invalidUrl() {
        return new McpToolGuard.ToolError("sourceUrl: http 또는 https 원문 링크가 필요해요.");
    }
}
