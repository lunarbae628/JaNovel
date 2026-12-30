package com.janovel.domain.interview.app;

import static com.janovel.domain.interview.exception.InterviewErrorCode.*;

import com.janovel.global.exception.CustomException;
import com.janovel.global.storage.FilePurpose;
import com.janovel.global.storage.ObjectStorage;
import com.janovel.global.storage.StoredFiles;
import java.io.BufferedInputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
class SubmissionPdfs {
    private final StoredFiles files;
    private final ObjectStorage storage;
    private final JdbcClient jdbc;

    SubmissionPdfs(StoredFiles files, ObjectStorage storage, JdbcClient jdbc) {
        this.files = files;
        this.storage = storage;
        this.jdbc = jdbc;
    }

    URI link(long user, UUID fileId) {
        var key = fileId == null ? null : jdbc.sql("""
                SELECT object_key FROM stored_files WHERE id=? AND user_id=? AND status='ready'
                """).params(fileId, user).query(String.class).optional().orElse(null);
        return key == null ? null : storage.presignGet(key, Duration.ofMinutes(5));
    }

    record Pdf(UUID id, String name) {}

    Pdf upload(long user, MultipartFile file, FilePurpose purpose) {
        var invalid = purpose == FilePurpose.RESUME ? INVALID_RESUME : INVALID_PORTFOLIO;
        String name = file.getOriginalFilename();
        if (name == null || name.length() > 255 || !name.matches("(?i)[^/\\\\\\p{Cntrl}]+[.]pdf")
                || file.getSize() > 10 * 1024 * 1024) throw new CustomException(invalid);
        try (var stream = new BufferedInputStream(file.getInputStream())) {
            stream.mark(5);
            if (!"%PDF-".equals(new String(stream.readNBytes(5), StandardCharsets.US_ASCII))) throw new CustomException(invalid);
            stream.reset();
            var stored = files.reserve(user, purpose, "application/pdf", file.getSize());
            try {
                storage.put(stored.objectKey(), stored.contentType(), stored.sizeBytes(), stream);
            } catch (RuntimeException e) {
                throw new CustomException(purpose == FilePurpose.RESUME ? RESUME_STORAGE_UNAVAILABLE : PORTFOLIO_STORAGE_UNAVAILABLE, e);
            }
            files.markReady(stored.id());
            return new Pdf(stored.id(), name);
        } catch (IOException e) {
            throw new CustomException(invalid, e);
        }
    }
}
