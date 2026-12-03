package com.janovel.domain.auth.app;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** 로컬 개발 로그인과 예시 데이터가 함께 쓰는 고정 개발 계정. `local` 프로필에서만 있다. */
@Profile("local")
@Component
public class DevAccount {

    private final OAuthUsers users;

    public DevAccount(OAuthUsers users) {
        this.users = users;
    }

    public long findOrCreate() {
        return users.findOrCreate("dev", "local-dev", "dev@janovel.local", "개발 사용자");
    }
}
