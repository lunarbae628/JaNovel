package com.janovel.domain.mcp.server;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.janovel.domain.application.app.ApplicationService;
import com.janovel.domain.application.dto.ApplicationDetail;
import com.janovel.domain.application.dto.Deadline;
import com.janovel.domain.application.model.DeadlineKind;
import com.janovel.domain.auth.app.AuthProperties;
import com.janovel.domain.insight.app.MyInsights;
import com.janovel.domain.mcp.auth.McpProperties;
import com.janovel.domain.mcp.auth.McpScopes;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.stereotype.Component;

@Component
public class InsightTools {
    private final McpToolGuard guard;
    private final ApplicationService applications;
    private final MyInsights insights;
    private final String frontendUrl;

    InsightTools(McpToolGuard guard, ApplicationService applications, MyInsights insights,
            McpProperties properties, AuthProperties auth) {
        this.guard = guard;
        this.applications = applications;
        this.insights = insights;
        this.frontendUrl = properties.frontendUrl(auth);
    }

    record PostingDeadline(DeadlineKind kind, LocalDate date, @JsonFormat(pattern = "HH:mm") LocalTime time) {
        static PostingDeadline from(Deadline deadline) {
            return deadline == null ? null : new PostingDeadline(deadline.kind(), deadline.date(), deadline.time());
        }
    }

    record Posting(long applicationId, String company, String role, PostingDeadline deadline, String sourceUrl,
                   List<ApplicationDetail.Section> sections, List<ApplicationDetail.Stage> stages) {}

    record Saved(long applicationId, OffsetDateTime updatedAt, String url) {}

    @McpTool(name = "get_application_posting", description = """
            지원 건의 회사, 직무, 마감, 공고 항목, 전형, 원문 주소(sourceUrl)를 읽습니다.
            이 자료로 회사·직무·현직자 인터뷰·뉴스를 웹에서 찾아 인사이트를 만들고 save_posting_insight로 저장하세요.
            list_applications에서 찾은 applicationId를 입력하세요.
            """, annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public CallToolResult getApplicationPosting(long applicationId) {
        return guard.run("get_application_posting", user -> {
            var detail = applications.find(user, applicationId);
            return new Posting(detail.id(), detail.company(), detail.role(), PostingDeadline.from(detail.deadline()),
                    detail.sourceUrl(), detail.sections(), detail.stages());
        }, McpScopes.INSIGHTS_WRITE);
    }

    @McpTool(name = "save_posting_insight", description = """
            내 AI가 만든 공고 인사이트를 마크다운으로 지원 건에 저장합니다. 같은 지원 건에 다시 저장하면 이전 글을 덮어씁니다.
            저장한 인사이트는 나만 봅니다. 공백뿐인 글, 30,000자를 넘는 글, NUL 문자는 저장하지 않습니다.
            성공하면 반환된 url로 “저장했습니다. [인사이트 확인하기](url)”만 답하세요.
            """, annotations = @McpTool.McpAnnotations(destructiveHint = false, idempotentHint = true))
    public CallToolResult savePostingInsight(long applicationId, String markdown) {
        return guard.run("save_posting_insight", user -> new Saved(applicationId,
                insights.save(user, applicationId, markdown), frontendUrl + "write/" + applicationId + "?panel=insight"),
                McpScopes.INSIGHTS_WRITE);
    }
}
