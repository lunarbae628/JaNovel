package com.janovel.domain.mcp.auth;

import jakarta.servlet.http.HttpSession;
import java.util.ArrayList;
import java.util.Map;
import java.util.WeakHashMap;
import org.springframework.stereotype.Component;
import org.springframework.web.util.WebUtils;

@Component
public class McpPendingApprovals {
    private record Connection(String userId, String clientId) {}

    // 세션이 만료되면 이 색인 때문에 세션이 남지 않도록 약한 참조를 쓴다.
    private final Map<HttpSession, Connection> sessions = new WeakHashMap<>();

    synchronized void remember(HttpSession session, McpApproval approval) {
        sessions.put(session, new Connection(approval.userId(), approval.clientId()));
        session.setAttribute(McpApproval.ATTRIBUTE, approval);
    }

    public void cancel(long userId, String clientId) {
        var connection = new Connection(Long.toString(userId), clientId);
        var matches = new ArrayList<HttpSession>();
        synchronized (this) {
            sessions.forEach((session, key) -> {
                if (connection.equals(key)) matches.add(session);
            });
        }
        for (var session : matches) {
            try {
                synchronized (WebUtils.getSessionMutex(session)) {
                    var approval = (McpApproval) session.getAttribute(McpApproval.ATTRIBUTE);
                    if (approval != null && connection.userId().equals(approval.userId())
                            && clientId.equals(approval.clientId())) {
                        McpApprovalValidator.consume(session, approval);
                    }
                }
            } catch (IllegalStateException expired) {
                // 목록을 가져온 뒤 만료된 세션에는 이미 승인이 없다.
            }
        }
    }
}
