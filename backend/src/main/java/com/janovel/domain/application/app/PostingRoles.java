package com.janovel.domain.application.app;

import java.text.Normalizer;
import java.util.Locale;

/** 공고의 직무·회사를 같은 것끼리 같은 문자열이 되게 정규화한다. */
public final class PostingRoles {

    private PostingRoles() {
    }

    /** NFC로 합치고 앞뒤 공백을 지우며 연속 공백을 하나로 줄이고 소문자로 바꾼다. */
    public static String roleKey(String role) {
        return Normalizer.normalize(role, Normalizer.Form.NFC).strip()
                .replaceAll("(?U)\\s+", " ").toLowerCase(Locale.ROOT);
    }

    /** `roleKey` 규칙에 더해 `(주)`, `㈜`, `주식회사`와 그 앞뒤 공백을 지운다. */
    public static String companyKey(String company) {
        String name = Normalizer.normalize(company, Normalizer.Form.NFC)
                .replaceAll("(?U)\\s*(\\(주\\)|㈜|주식회사)\\s*", " ");
        return roleKey(name);
    }
}
