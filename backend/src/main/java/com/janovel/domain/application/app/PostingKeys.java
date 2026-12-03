package com.janovel.domain.application.app;

import static com.janovel.domain.application.exception.PostingErrorCode.INVALID_POSTING_URL;

import com.janovel.domain.application.client.PostingPageClient;
import com.janovel.global.exception.CustomException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

/** 공고 문항 자동 채움과 추출 결과 재사용이 같은 공고를 같은 키로 찾게 한다. */
public final class PostingKeys {

    private static final List<String> SARAMIN_VIEW_PATHS = List.of("/zf_user/jobs/relay/view", "/zf_user/jobs/view");
    private static final Set<String> AD_CLICK_PARAMS = Set.of("gclid", "fbclid", "msclkid");

    private PostingKeys() {
    }

    /** 정규화한 공고 주소의 SHA-256 hex. */
    public static String key(String url) {
        return fingerprint(normalizeUrl(url));
    }

    /** 공고 상세 주소를 같은 공고끼리 같은 문자열이 되게 정규화한다. 상세 주소로 쓸 수 없으면 `INVALID_POSTING_URL`이다. */
    public static String normalizeUrl(String value) {
        URI url;
        try {
            url = URI.create(value.strip());
            PostingPageClient.validate(url);
        } catch (IllegalArgumentException exception) {
            throw new CustomException(INVALID_POSTING_URL, exception);
        }

        String host = url.getHost().toLowerCase(Locale.ROOT).replaceFirst("\\.$", "");
        String rawPath = url.getRawPath().isEmpty() ? "/" : url.getRawPath();
        boolean saramin = host.equals("www.saramin.co.kr") && SARAMIN_VIEW_PATHS.contains(rawPath);
        String path = saramin ? SARAMIN_VIEW_PATHS.get(0) : rawPath;
        String query = url.getRawQuery() == null ? "" : Arrays.stream(url.getRawQuery().split("&"))
                .filter(parameter -> !parameter.isEmpty() && !isTrackingParameter(host, path, saramin, parameter))
                .collect(Collectors.joining("&"));
        String fragment = url.getRawFragment();
        if (saramin && fragment != null && fragment.matches("seq=\\d+")) {
            fragment = null;
        }
        if (path.equals("/") && query.isEmpty() && (fragment == null || fragment.isEmpty())) {
            throw new CustomException(INVALID_POSTING_URL);
        }
        return url.getScheme().toLowerCase(Locale.ROOT) + "://" + host + path
                + (query.isEmpty() ? "" : "?" + query)
                + (fragment == null || fragment.isEmpty() ? "" : "#" + fragment);
    }

    private static boolean isTrackingParameter(String host, String path, boolean saramin, String parameter) {
        String key = parameter.split("=", 2)[0].toLowerCase(Locale.ROOT);
        if (key.startsWith("utm_") || AD_CLICK_PARAMS.contains(key)) {
            return true;
        }
        if (saramin) {
            return !key.equals("rec_idx");
        }
        if (host.equals("www.jobkorea.co.kr") && path.matches("/Recruit/GI_Read/\\d+")) {
            return Set.of("oem_code", "logpath", "stext", "listno", "sc").contains(key);
        }
        return false;
    }

    static String fingerprint(String url) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(url.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }
}
