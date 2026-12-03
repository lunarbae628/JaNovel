package com.janovel.domain.application.app;

import com.janovel.domain.application.dto.ImportedPosting;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

/** 링크 공고의 추출 결과를 공고 키별 한 행으로 저장한다. */
@Service
public class PostingCache {

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public PostingCache(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public Optional<Cached> find(String key) {
        return jdbc.sql("""
                SELECT payload, input_hash, extractor_version, refresh_after FROM postings
                WHERE posting_key = :key
                """)
                .param("key", key)
                .query((row, index) -> new Cached(json.readValue(row.getString("payload"), ImportedPosting.class),
                        row.getString("input_hash"), row.getString("extractor_version"),
                        row.getTimestamp("refresh_after").toInstant()))
                .optional();
    }

    public void save(String key, String url, ImportedPosting payload, String inputHash, String extractorVersion,
                     Instant checkedAt, Instant refreshAfter) {
        jdbc.sql("""
                INSERT INTO postings (posting_key, posting_url, payload, input_hash, extractor_version, checked_at, refresh_after)
                VALUES (:key, :url, CAST(:payload AS jsonb), :inputHash, :version, :checkedAt, :refreshAfter)
                ON CONFLICT (posting_key) DO UPDATE SET posting_url = EXCLUDED.posting_url, payload = EXCLUDED.payload,
                    input_hash = EXCLUDED.input_hash, extractor_version = EXCLUDED.extractor_version,
                    checked_at = EXCLUDED.checked_at, refresh_after = EXCLUDED.refresh_after
                """)
                .param("key", key)
                .param("url", url)
                .param("payload", json.writeValueAsString(payload))
                .param("inputHash", inputHash)
                .param("version", extractorVersion)
                .param("checkedAt", Timestamp.from(checkedAt))
                .param("refreshAfter", Timestamp.from(refreshAfter))
                .update();
    }

    /** 다시 읽은 입력이 같을 때 확인 시각만 늘린다. */
    public void touch(String key, Instant checkedAt, Instant refreshAfter) {
        jdbc.sql("UPDATE postings SET checked_at = :checkedAt, refresh_after = :refreshAfter WHERE posting_key = :key")
                .param("key", key)
                .param("checkedAt", Timestamp.from(checkedAt))
                .param("refreshAfter", Timestamp.from(refreshAfter))
                .update();
    }

    public record Cached(ImportedPosting payload, String inputHash, String extractorVersion, Instant refreshAfter) {
    }
}
