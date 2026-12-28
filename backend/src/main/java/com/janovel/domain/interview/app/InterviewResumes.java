package com.janovel.domain.interview.app;

import static com.janovel.domain.interview.exception.InterviewErrorCode.*;

import com.janovel.domain.interview.dto.InterviewResume;
import com.janovel.global.exception.CustomException;
import com.janovel.global.storage.FilePurpose;
import jakarta.validation.Validator;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

@Service
public class InterviewResumes {
    private final InterviewPreparations preparations;
    private final JdbcClient jdbc;
    private final SubmissionPdfs pdfs;
    private final Validator validator;

    public InterviewResumes(InterviewPreparations preparations, JdbcClient jdbc, SubmissionPdfs pdfs, Validator validator) {
        this.preparations = preparations;
        this.jdbc = jdbc;
        this.pdfs = pdfs;
        this.validator = validator;
    }

    private record Document(String body, long version, UUID fileId, String fileName) {}

    private Document read(long user, Long app, boolean lock) {
        if (app != null) preparations.requireOwned(user, app);
        String source = app == null ? "default_resumes WHERE user_id=?" : "interview_resumes WHERE application_id=?";
        return jdbc.sql("SELECT body,version,file_id,file_name FROM " + source + (lock ? " FOR SHARE" : ""))
                .param(app == null ? user : app).query(Document.class).optional().orElse(new Document("", 0, null, null));
    }

    public InterviewResume get(long user, Long app) {
        var doc = read(user, app, false);
        return new InterviewResume(doc.body(), doc.version(), doc.fileName(), pdfs.link(user, doc.fileId()));
    }

    @Transactional
    public InterviewResume save(long user, Long app, long version, InterviewResume.Write request, MultipartFile file) {
        if (!validator.validate(request).isEmpty()) throw new CustomException(INVALID_RESUME);
        if (read(user, app, false).version() != version) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
        Document doc;
        if (request.defaultVersion() != null) {
            if (app == null) throw new CustomException(INVALID_RESUME);
            doc = read(user, null, true);
            if (doc.version() != request.defaultVersion() || doc.body().isBlank()) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
        } else {
            String body = request.body().strip();
            if (file == null) doc = new Document(body, 0, null, null);
            else {
                if (body.isBlank()) throw new CustomException(INVALID_RESUME);
                var pdf = pdfs.upload(user, file, FilePurpose.RESUME);
                doc = new Document(body, 0, pdf.id(), pdf.name());
            }
        }
        String table = app == null ? "default_resumes" : "interview_resumes";
        String key = app == null ? "user_id" : "application_id";
        String sql = version == 0
                ? "INSERT INTO " + table + " (" + key + ", body, version, file_id, file_name) VALUES (:id,:body,1,:file,:name) ON CONFLICT DO NOTHING"
                : "UPDATE " + table + " SET body=:body,version=version+1,file_id=:file,file_name=:name WHERE " + key + "=:id AND version=:version";
        var statement = jdbc.sql(sql).param("id", app == null ? user : app).param("body", doc.body())
                .param("file", doc.fileId()).param("name", doc.fileName());
        if (version != 0) statement.param("version", version);
        if (statement.update() == 0) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
        return get(user, app);
    }
}
