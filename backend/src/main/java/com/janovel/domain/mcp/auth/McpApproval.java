package com.janovel.domain.mcp.auth;

import java.time.Instant;
import java.util.Set;

record McpApproval(String userId, String clientId, String redirectUri, String state,
        String codeChallenge, Set<String> scopes, Instant expiresAt) {
    static final String ATTRIBUTE = McpApproval.class.getName();
}
