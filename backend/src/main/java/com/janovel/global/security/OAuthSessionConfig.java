package com.janovel.global.security;

import org.apache.catalina.session.StandardManager;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class OAuthSessionConfig {

    @Bean
    WebServerFactoryCustomizer<TomcatServletWebServerFactory> oauthSessionLimit(
            @Value("${janovel.auth.max-oauth-sessions:1000}") int maximum) {
        if (maximum < 1) throw new IllegalArgumentException("OAuth 대기 세션 상한은 1 이상이어야 합니다.");
        return factory -> factory.addContextCustomizers(context -> {
            var manager = new StandardManager();
            manager.setMaxActiveSessions(maximum);
            manager.setPathname(null);
            context.setManager(manager);
        });
    }
}
