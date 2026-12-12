package com.janovel.domain.mcp.auth;

import java.time.Duration;
import java.util.Set;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("janovel.mcp")
public record McpProperties(
        @DefaultValue("http://localhost:5173") String publicUrl,
        @DefaultValue({"https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback",
                "https://chatgpt.com/connector_platform_oauth_redirect"}) Set<String> allowedRedirectUris,
        @DefaultValue("PT1H") Duration accessTokenTtl,
        @DefaultValue("P30D") Duration refreshTokenTtl) {}
