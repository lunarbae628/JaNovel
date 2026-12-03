package com.janovel.global.storage;

import java.io.InputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.event.EventListener;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.AwsCredentialsProvider;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.NoSuchBucketException;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

/** AWS SDK로 S3 호환 저장소(MinIO, S3 등)를 다룬다. */
public class S3ObjectStorage implements ObjectStorage, AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(S3ObjectStorage.class);

    private final String bucket;
    private final S3Client client;
    private final S3Presigner presigner;

    public S3ObjectStorage(StorageProperties properties) {
        this.bucket = properties.bucket();
        var region = Region.of(properties.region());
        var credentials = credentials(properties);
        var endpoint = blankToNull(properties.endpoint());
        var publicEndpoint = blankToNull(properties.publicEndpoint()) != null
                ? properties.publicEndpoint() : endpoint;

        var clientBuilder = S3Client.builder().region(region).credentialsProvider(credentials);
        if (endpoint != null) {
            clientBuilder.endpointOverride(URI.create(endpoint)).forcePathStyle(true);
        }
        this.client = clientBuilder.build();

        var presignerBuilder = S3Presigner.builder().region(region).credentialsProvider(credentials);
        if (publicEndpoint != null) {
            presignerBuilder.endpointOverride(URI.create(publicEndpoint))
                    .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build());
        }
        this.presigner = presignerBuilder.build();
    }

    @Override
    public void put(String key, String contentType, long size, InputStream body) {
        client.putObject(request -> request.bucket(bucket).key(key).contentType(contentType).contentLength(size),
                RequestBody.fromInputStream(body, size));
    }

    @Override
    public void delete(String key) {
        client.deleteObject(request -> request.bucket(bucket).key(key));
    }

    @Override
    public URI presignGet(String key, Duration ttl) {
        var presigned = presigner.presignGetObject(request -> request.signatureDuration(ttl)
                .getObjectRequest(get -> get.bucket(bucket).key(key)));
        try {
            return presigned.url().toURI();
        } catch (URISyntaxException exception) {
            throw new IllegalStateException("서명 주소를 만들 수 없습니다.", exception);
        }
    }

    @Override
    public void ensureBucket() {
        try {
            client.headBucket(request -> request.bucket(bucket));
        } catch (NoSuchBucketException missing) {
            client.createBucket(request -> request.bucket(bucket));
        }
    }

    /** 저장소가 아직 준비되지 않아도 서버는 뜨게 둔다. 업로드·재생에서 다시 실패가 드러난다. */
    @EventListener(ApplicationReadyEvent.class)
    public void prepareBucket() {
        try {
            ensureBucket();
        } catch (RuntimeException exception) {
            log.warn("파일 저장소 버킷 '{}'을 준비하지 못했습니다: {}", bucket, exception.toString());
        }
    }

    @Override
    public void close() {
        presigner.close();
        client.close();
    }

    private static AwsCredentialsProvider credentials(StorageProperties properties) {
        if (blankToNull(properties.accessKey()) == null) {
            return DefaultCredentialsProvider.builder().build();
        }
        return StaticCredentialsProvider.create(
                AwsBasicCredentials.create(properties.accessKey(), properties.secretKey()));
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    @Configuration(proxyBeanMethods = false)
    @EnableConfigurationProperties(StorageProperties.class)
    static class StorageConfiguration {

        @Bean
        S3ObjectStorage objectStorage(StorageProperties properties) {
            return new S3ObjectStorage(properties);
        }
    }
}
