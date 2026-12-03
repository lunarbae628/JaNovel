package com.janovel.global.security;

import com.janovel.domain.application.app.PostingImportRateLimiter;
import com.janovel.domain.application.app.PostingImportRateLimiter.Target;
import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.global.exception.ErrorResponse;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.json.JsonMapper;

final class PostingImportRateLimitFilter extends OncePerRequestFilter {

    private static final PathPatternRequestMatcher LINK = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/postings/import");
    private static final PathPatternRequestMatcher IMAGE = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/postings/import-image");

    private final PostingImportRateLimiter limiter;
    private final JsonMapper json;

    PostingImportRateLimitFilter(PostingImportRateLimiter limiter, JsonMapper json) {
        this.limiter = limiter;
        this.json = json;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Target target = LINK.matches(request) ? Target.LINK : IMAGE.matches(request) ? Target.IMAGE : null;
        if (target != null && request.getUserPrincipal() instanceof JwtAuthenticationToken principal) {
            long retryAfter = limiter.recordRequest(Long.parseLong(principal.getToken().getSubject()), target);
            if (retryAfter > 0) {
                var error = ErrorResponse.from(PostingErrorCode.TOO_MANY_REQUESTS);
                response.setStatus(error.status());
                response.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(retryAfter));
                response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
                response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                json.writeValue(response.getOutputStream(), error);
                return;
            }
        }
        chain.doFilter(request, response);
    }
}
