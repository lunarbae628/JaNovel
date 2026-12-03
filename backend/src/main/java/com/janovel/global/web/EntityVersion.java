package com.janovel.global.web;

import com.janovel.global.exception.CustomException;
import com.janovel.global.exception.ErrorCode;
import java.util.regex.Pattern;

/**
 * 낙관적 잠금 버전을 요청 헤더와 주고받는다. 수정 요청은 조회 때 받은 버전을 {@code If-Match}로 보내고,
 * 응답의 {@code ETag}로 새 버전을 받는다.
 */
public final class EntityVersion {

    private static final Pattern TAG = Pattern.compile("(?:W/)?\"?(\\d{1,18})\"?");

    private EntityVersion() {
    }

    /** {@code If-Match} 값을 버전으로 읽는다. 없으면 null이다. 숫자가 아니면 {@code invalid}로 거절한다. */
    public static Long parse(String ifMatch, ErrorCode invalid) {
        if (ifMatch == null || ifMatch.isBlank()) {
            return null;
        }
        var match = TAG.matcher(ifMatch.strip());
        if (!match.matches()) {
            throw new CustomException(invalid);
        }
        return Long.parseLong(match.group(1));
    }

    public static String tag(long version) {
        return "\"" + version + "\"";
    }
}
