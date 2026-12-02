package com.janovel.domain.auth.app;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("janovel.auth")
public record AuthProperties(
        @DefaultValue("janovel") String issuer,
        @DefaultValue("janovel-api") String audience,
        @DefaultValue("PT15M") Duration accessTokenTtl,
        @DefaultValue("P30D") Duration refreshTokenTtl,
        String signingKey,
        @DefaultValue("http://localhost:5173") List<String> allowedOrigins,
        @DefaultValue("true") boolean secureCookie,
        @DefaultValue("/") String frontendUrl
) {
}
