package com.janovel.domain.mcp.auth;

import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;
import org.springframework.web.util.WebUtils;

@RestController
@RequestMapping("/api/mcp")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
class McpConnectController {
    private final RegisteredClientRepository clients;
    private final McpProperties properties;
    private final McpPendingApprovals pending;

    McpConnectController(RegisteredClientRepository clients, McpProperties properties, McpPendingApprovals pending) {
        this.pending = pending;
        this.clients = clients;
        this.properties = properties;
    }

    @Schema(description = "연결할 앱과 돌아갈 호스트")
    record McpClientView(String name, String redirectHost) {}
    @Schema(description = "인가 요청 주소와 사용자가 허용한 작업")
    record McpApprovalRequest(@NotBlank String authorizeUrl, @NotEmpty Set<@NotBlank String> scopes) {}
    @Schema(description = "선택한 범위로 다시 열 인가 요청 주소")
    record McpApprovalResult(String authorizeUrl) {}

    @Operation(summary = "연결할 앱 확인")
    @ApiResponse(responseCode = "200", description = "등록한 앱 이름과 콜백 호스트")
    @ApiResponse(responseCode = "400", description = "등록하지 않은 콜백")
    @ApiResponse(responseCode = "401", description = "웹 로그인 필요")
    @ApiResponse(responseCode = "404", description = "등록되지 않은 앱")
    @GetMapping("/clients/{clientId}")
    McpClientView client(@PathVariable String clientId, @RequestParam(required = false) String redirectUri) {
        var client = find(clientId);
        var uri = redirectUri == null ? client.getRedirectUris().iterator().next() : redirectUri;
        if (!client.getRedirectUris().contains(uri)) throw invalidRequest();
        return new McpClientView(client.getClientName(), URI.create(uri).getHost());
    }

    @Operation(summary = "MCP 작업 승인", description = "로그인한 사용자의 선택을 세션에 5분 동안 보관하고 한 번 사용한다.")
    @ApiResponse(responseCode = "200", description = "승인 뒤 이동할 인가 요청 주소")
    @ApiResponse(responseCode = "400", description = "잘못된 인가 요청이나 범위")
    @ApiResponse(responseCode = "401", description = "웹 로그인 필요")
    @ApiResponse(responseCode = "404", description = "등록되지 않은 앱")
    @PostMapping("/approvals")
    McpApprovalResult approve(@LoginUser long userId, @Valid @RequestBody McpApprovalRequest input,
            HttpServletRequest request) {
        var params = parameters(input.authorizeUrl());
        var client = find(required(params, "client_id"));
        String redirect = required(params, "redirect_uri");
        String state = required(params, "state");
        String challenge = required(params, "code_challenge");
        var requested = Arrays.asList(required(params, "scope").split(" +"));
        if (!client.getRedirectUris().contains(redirect) || !"code".equals(required(params, "response_type"))
                || !"S256".equals(required(params, "code_challenge_method")) || !challenge.matches("[A-Za-z0-9_-]{43}")
                || !McpScopes.WORK.containsAll(input.scopes()) || !client.getScopes().containsAll(input.scopes())
                || !requested.containsAll(input.scopes())) throw invalidRequest();

        var scopes = new TreeSet<>(input.scopes());
        if (requested.contains(McpScopes.OFFLINE_ACCESS)) scopes.add(McpScopes.OFFLINE_ACCESS);
        var url = UriComponentsBuilder.fromUri(URI.create(input.authorizeUrl()))
                .replaceQueryParam("scope", String.join("%20", scopes)).build(true).toUriString();
        var session = request.getSession();
        request.changeSessionId();
        var user = Long.toString(userId);
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(user, null, List.of()));
        synchronized (WebUtils.getSessionMutex(session)) {
            session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, context);
            pending.remember(session, new McpApproval(user, client.getClientId(), redirect,
                    state, challenge, Set.copyOf(scopes), Instant.now().plusSeconds(300)));
        }
        return new McpApprovalResult(url);
    }

    private MultiValueMap<String,String> parameters(String url) {
        var result = new LinkedMultiValueMap<String,String>();
        try {
            var uri = URI.create(url);
            String endpoint = properties.publicUrl() + "/oauth2/authorize";
            if (uri.getRawFragment() != null || uri.getRawQuery() == null
                    || !url.substring(0, url.indexOf('?')).equals(endpoint)) throw invalidRequest();
            for (String field : uri.getRawQuery().split("&")) {
                var pair = field.split("=", 2);
                var name = URLDecoder.decode(pair[0], StandardCharsets.UTF_8);
                if (pair.length != 2 || result.containsKey(name)) throw invalidRequest();
                result.set(name, URLDecoder.decode(pair[1], StandardCharsets.UTF_8));
            }
        } catch (IllegalArgumentException e) {
            throw invalidRequest();
        }
        return result;
    }

    private static String required(MultiValueMap<String,String> params, String key) {
        var value = params.getFirst(key);
        if (value == null || value.isBlank()) throw invalidRequest();
        return value;
    }

    private RegisteredClient find(String id) {
        var client = clients.findByClientId(id);
        if (client == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return client;
    }

    private static ResponseStatusException invalidRequest() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST);
    }
}
