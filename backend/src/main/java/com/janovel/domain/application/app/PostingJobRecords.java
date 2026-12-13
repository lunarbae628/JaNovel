package com.janovel.domain.application.app;

import static com.janovel.domain.application.dto.PostingImportJobStatus.Status.*;

import com.janovel.domain.application.dto.PostingImportJobStatus;
import com.janovel.domain.application.exception.PostingErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.global.exception.ErrorResponse;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

@Repository
class PostingJobRecords {
    private final JdbcClient jdbc;
    private final JsonMapper json;

    PostingJobRecords(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    void accept(UUID id, long userId) {
        jdbc.sql("INSERT INTO posting_import_jobs (id, user_id) VALUES (?, ?)").params(id, userId).update();
    }

    void cancel(UUID id) {
        jdbc.sql("DELETE FROM posting_import_jobs WHERE id = ?").param(id).update();
    }

    boolean start(UUID id) {
        return jdbc.sql("UPDATE posting_import_jobs SET processing = true WHERE id = ? AND deadline > now()")
                .param(id).update() == 1;
    }

    void finish(PostingImportJobStatus result) {
        jdbc.sql("""
                UPDATE posting_import_jobs SET result = ?, expires_at = now() + interval '2 minutes'
                WHERE id = ? AND deadline > now()
                """).params(json.writeValueAsString(result), result.jobId()).update();
    }

    PostingImportJobStatus find(UUID id, long userId) {
        return jdbc.sql("""
                SELECT result, processing, deadline <= now() AS timed_out
                FROM posting_import_jobs WHERE id = ? AND user_id = ? AND expires_at > now()
                """).params(id, userId).query((rs, row) -> {
                    String result = rs.getString("result");
                    if (result != null) return json.readValue(result, PostingImportJobStatus.class);
                    if (rs.getBoolean("timed_out")) {
                        return new PostingImportJobStatus(id, FAILED, null,
                                ErrorResponse.from(PostingErrorCode.POSTING_TIMEOUT));
                    }
                    return new PostingImportJobStatus(id, rs.getBoolean("processing") ? PROCESSING : QUEUED, null, null);
                }).optional().orElseThrow(() -> new CustomException(PostingErrorCode.POSTING_IMPORT_JOB_NOT_FOUND));
    }

    @Scheduled(fixedDelayString = "PT1M")
    void cleanup() {
        jdbc.sql("DELETE FROM posting_import_jobs WHERE expires_at <= now()").update();
    }
}
