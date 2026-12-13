package com.janovel;

import java.util.Map;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.testcontainers.containers.MinIOContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

@TestConfiguration(proxyBeanMethods = false)
public class TestcontainersConfiguration {

    @Bean
    @ServiceConnection
    PostgreSQLContainer postgresContainer() {
        return new PostgreSQLContainer(DockerImageName.parse("postgres:latest"));
    }

    @Bean
    MinIOContainer minioContainer() {
        var image = DockerImageName.parse(
                "chainguard/minio@sha256:8f5871e8b468f4495c6c25abd7823e8b41dd8e74eb3c6befc0447a22bcb24ad5")
                .asCompatibleSubstituteFor("minio/minio");
        return new MinIOContainer(image).withTmpFs(Map.of("/data", "rw,uid=65532,gid=65532,size=512m"));
    }

    @Bean
    DynamicPropertyRegistrar storageProperties(MinIOContainer minio) {
        return registry -> {
            registry.add("janovel.storage.endpoint", minio::getS3URL);
            registry.add("janovel.storage.public-endpoint", minio::getS3URL);
            registry.add("janovel.storage.access-key", minio::getUserName);
            registry.add("janovel.storage.secret-key", minio::getPassword);
        };
    }
}
