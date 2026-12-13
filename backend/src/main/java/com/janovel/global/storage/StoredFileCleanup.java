package com.janovel.global.storage;

import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** 삭제 요청된 파일과 끝나지 않은 업로드를 저장소와 DB에서 지운다. */
@Component
public class StoredFileCleanup {

    static final Duration UPLOAD_TIMEOUT = Duration.ofHours(1);
    static final int BATCH_SIZE = 100;
    // infra/backup/backup.py와 공유한다.
    private static final long CLEANUP_LOCK = 7261543952L;

    private static final Logger log = LoggerFactory.getLogger(StoredFileCleanup.class);

    private final StoredFiles files;
    private final ObjectStorage storage;
    private final DataSource dataSource;

    public StoredFileCleanup(StoredFiles files, ObjectStorage storage, DataSource dataSource) {
        this.files = files;
        this.storage = storage;
        this.dataSource = dataSource;
    }

    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    public void scheduled() {
        run(Instant.now());
    }

    /** 백업이 파일을 확보하는 동안에는 기다리지 않고 이번 회차만 건너뛴다. */
    public void run(Instant now) {
        try (var session = dataSource.getConnection()) {
            try (var sql = session.createStatement();
                    var lock = sql.executeQuery("SELECT pg_try_advisory_lock(" + CLEANUP_LOCK + ")")) {
                if (lock.next() && lock.getBoolean(1)) {
                    try {
                        removeFiles(now);
                    } finally {
                        sql.execute("SELECT pg_advisory_unlock(" + CLEANUP_LOCK + ")");
                    }
                }
            } catch (SQLException exception) {
                // 포기한 연결의 잠금이 풀에 남지 않게 한다.
                session.abort(Runnable::run);
                throw exception;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("파일 정리 잠금을 처리하지 못했습니다.", exception);
        }
    }

    /** 객체를 먼저 지우고 행을 지운다. 실패한 파일은 행이 남아 다음 회차에 다시 지운다. */
    private void removeFiles(Instant now) {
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
