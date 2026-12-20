package com.janovel.domain.device.auth;

import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.OAuth2AuthenticatedPrincipal;

public record DeviceCaller(long userId, String authorizationId, String agent) {
    public static DeviceCaller current() {
        var principal = (OAuth2AuthenticatedPrincipal) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        return new DeviceCaller(Long.parseLong(principal.getName()), principal.getAttribute("authorization_id"),
                principal.getAttribute("agent"));
    }
}
