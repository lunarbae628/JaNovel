package com.janovel.domain.mcp.server;

import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.BearerTokenAuthentication;

record McpCaller(long userId, Set<String> scopes) {
    static McpCaller current() {
        if (!(SecurityContextHolder.getContext().getAuthentication() instanceof BearerTokenAuthentication auth)) {
            throw new IllegalStateException("MCP 인증이 필요해요.");
        }
        var scopes = auth.getAuthorities().stream().map(a -> a.getAuthority())
                .filter(name -> name.startsWith("SCOPE_")).map(name -> name.substring(6)).collect(Collectors.toSet());
        return new McpCaller(Long.parseLong(auth.getName()), scopes);
    }
}
