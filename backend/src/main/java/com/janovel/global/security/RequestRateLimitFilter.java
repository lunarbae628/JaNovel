package com.janovel.global.security;

import com.janovel.global.security.RequestRateLimiter.Target;
import com.janovel.global.exception.CommonErrorCode;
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

final class RequestRateLimitFilter extends OncePerRequestFilter {

    private static final PathPatternRequestMatcher LINK = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/postings/import");
    private static final PathPatternRequestMatcher IMAGE = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/postings/import-image");

    private static final PathPatternRequestMatcher QUESTION_CHAT = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/questions/{id}/chat");
    private static final PathPatternRequestMatcher EXPERIENCE_CHAT = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/experience-chat");
    private static final PathPatternRequestMatcher INTERVIEW = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/applications/{id}/interview/suggestions");
    private static final PathPatternRequestMatcher INTERVIEW_RESEARCH = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/applications/{id}/interview/research");
    private static final PathPatternRequestMatcher ANSWER_FLOW = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/applications/{id}/interview/answer-flow");
    private static final PathPatternRequestMatcher EXPERIENCE_PLAN = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/applications/{id}/experience-plan/recommendations");
    private static final PathPatternRequestMatcher IMPROVEMENT = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/improvement-requests");

    private static final PathPatternRequestMatcher INSIGHT = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/applications/{id}/insight");

    private static final PathPatternRequestMatcher DEVICE_APPROVAL = PathPatternRequestMatcher.withDefaults()
            .matcher("/api/device/approvals/**");

    private final RequestRateLimiter limiter;
    private final JsonMapper json;

    RequestRateLimitFilter(RequestRateLimiter limiter, JsonMapper json) {
        this.limiter = limiter;
        this.json = json;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Target target = LINK.matches(request) ? Target.LINK : IMAGE.matches(request) ? Target.IMAGE : null;
        if (QUESTION_CHAT.matches(request) || EXPERIENCE_CHAT.matches(request)) {
            target = Target.CHAT;
        } else if (INTERVIEW.matches(request)) {
            target = Target.INTERVIEW;
        } else if (INTERVIEW_RESEARCH.matches(request)) {
            target = Target.INTERVIEW_RESEARCH;
        } else if (ANSWER_FLOW.matches(request)) {
            target = Target.ANSWER_FLOW;
        } else if (EXPERIENCE_PLAN.matches(request)) {
            target = Target.EXPERIENCE_PLAN;
        } else if (IMPROVEMENT.matches(request)) {
            target = Target.IMPROVEMENT;
        } else if (INSIGHT.matches(request)) {
            target = Target.INSIGHT;
        } else if (DEVICE_APPROVAL.matches(request)) {
            target = Target.DEVICE_APPROVAL;
        }
        if (target != null && request.getUserPrincipal() instanceof JwtAuthenticationToken principal) {
            long retryAfter = limiter.recordRequest(Long.parseLong(principal.getToken().getSubject()), target);
            if (retryAfter > 0) {
                var error = ErrorResponse.from(CommonErrorCode.TOO_MANY_REQUESTS);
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
