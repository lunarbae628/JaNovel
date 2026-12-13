package com.janovel.domain.mcp.auth;

import java.util.Set;

record McpApproval(long userId, String clientId, String redirectUri, String state,
        String codeChallenge, Set<String> scopes) {
    static final String ATTRIBUTE = McpApproval.class.getName();
}
