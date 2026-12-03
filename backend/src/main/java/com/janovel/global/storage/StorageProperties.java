package com.janovel.global.storage;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * S3 호환 저장소 설정. {@code endpoint}가 있으면 MinIO처럼 path-style 주소를 쓴다.
 * {@code publicEndpoint}는 브라우저가 받을 서명 주소의 호스트다.
 */
@ConfigurationProperties("janovel.storage")
public record StorageProperties(
        String endpoint,
        String publicEndpoint,
        @DefaultValue("janovel") String bucket,
        String accessKey,
        String secretKey,
        @DefaultValue("us-east-1") String region
) {
}
