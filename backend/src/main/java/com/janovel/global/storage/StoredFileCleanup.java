package com.janovel.global.storage;

import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** 삭제 요청된 파일과 끝나지 않은 업로드를 저장소와 DB에서 지운다. */
@Component
public class StoredFileCleanup {

    static final Duration UPLOAD_TIMEOUT = Duration.ofHours(1);
    static final int BATCH_SIZE = 100;

    private static final Logger log = LoggerFactory.getLogger(StoredFileCleanup.class);

    private final StoredFiles files;
    private final ObjectStorage storage;

    public StoredFileCleanup(StoredFiles files, ObjectStorage storage) {
        this.files = files;
        this.storage = storage;
    }

    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    public void scheduled() {
        run(Instant.now());
    }

    /** 객체를 먼저 지우고 행을 지운다. 실패한 파일은 행이 남아 다음 회차에 다시 지운다. */
    public void run(Instant now) {
        for (var file : files.dueForCleanup(now.minus(UPLOAD_TIMEOUT), BATCH_SIZE)) {
            try {
                storage.delete(file.objectKey());
                files.remove(file.id());
            } catch (RuntimeException exception) {
                log.warn("파일 {}을 지우지 못해 다음 회차에 다시 시도합니다: {}", file.id(), exception.toString());
            }
        }
    }
}
