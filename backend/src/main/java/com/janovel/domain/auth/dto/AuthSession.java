package com.janovel.domain.auth.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;

public record AuthSession(
        @Schema(description = "JaNovel API에 Bearer로 보내는 액세스 토큰") String accessToken,
        @Schema(description = "토큰 유효 시간(초)", example = "900") long expiresIn,
        @Schema(description = "현재 로그인한 사용자") User user
) {
    public record User(
            @Schema(description = "JaNovel 사용자 ID") long id,
            @Schema(description = "재사용하지 않는 계정 식별자") UUID accountId,
            @Schema(description = "표시 이름") String name,
            @Schema(description = "계정 이메일") String email,
            @Schema(description = "계정 역할. ADMIN은 운영자 메뉴를 사용할 수 있다.") Role role
    ) {
    }

    public enum Role { USER, ADMIN }
}
