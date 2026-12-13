# ./gradlew clean bootJar 후 동일한 jar를 ARM 개발 환경과 amd64 홈서버에서 검증한다.
FROM eclipse-temurin:21-jdk-noble@sha256:43151467884a80872f6b3683c08969a8d07188ce3d0c357da52bb7e931c350c1 AS java
FROM mcr.microsoft.com/playwright/java:v1.65.1-noble@sha256:3cbef0eaf6c98292b2b209817bad5f2da150cdff7df8eea56c2001a4c716fcd9
COPY --from=java /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk HOME=/tmp PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /app
COPY build/libs/janovel-*.jar /app/janovel.jar
USER pwuser
ENTRYPOINT ["/opt/java/openjdk/bin/java", "-XX:MaxRAMPercentage=50", "-Djava.io.tmpdir=/tmp", "-jar", "/app/janovel.jar"]
