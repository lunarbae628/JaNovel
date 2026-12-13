package com.janovel.domain.mcp.server;

import com.janovel.domain.auth.app.AuthProperties;
import com.janovel.domain.experience.app.ExperienceInbox;
import com.janovel.domain.experience.dto.ExperienceFields;
import com.janovel.domain.mcp.auth.McpProperties;
import com.janovel.domain.mcp.auth.McpScopes;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import java.util.ArrayList;
import java.util.List;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.stereotype.Component;

@Component
public class ExperienceTools {
    private final ExperienceInbox inbox;
    private final McpToolGuard guard;
    private final String frontendUrl;

    ExperienceTools(ExperienceInbox inbox, McpToolGuard guard, McpProperties properties, AuthProperties auth) {
        this.inbox = inbox;
        this.guard = guard;
        this.frontendUrl = properties.frontendUrl(auth);
    }

    record Receipt(int received, int skipped, List<String> errors, String message) {}

    @McpTool(name = "import_experiences", description = """
            경험을 1~100개 받아 미리보기에 둡니다. 경험·프로젝트는 STAR 칸, 학력·자격증·수상·기술은 내용 칸을 사용하세요.
            사용자가 웹에서 저장할 항목을 고릅니다.
            """, annotations = @McpTool.McpAnnotations(destructiveHint = false))
    public CallToolResult importExperiences(List<ExperienceFields> items) {
        return guard.run("import_experiences", user -> {
            if (items == null || items.isEmpty() || items.size() > 100) {
                throw new McpToolGuard.ToolError("items: 한 번에 1~100개를 보내 주세요.");
            }
            var valid = new ArrayList<ExperienceFields>();
            var errors = new ArrayList<String>();
            for (int i = 0; i < items.size(); i++) {
                var item = items.get(i);
                var violations = guard.errors(item);
                if (violations.isEmpty()) valid.add(item);
                for (String field : violations) errors.add("items[" + i + "]." + field);
            }
            int received = inbox.receive(user, valid);
            var receipt = new Receipt(received, valid.size() - received, errors,
                    frontendUrl + "#/experiences 에서 저장할 경험을 골라 주세요.");
            return new McpToolGuard.Batch(receipt, received, !errors.isEmpty());
        }, McpScopes.EXPERIENCES_IMPORT);
    }
}
