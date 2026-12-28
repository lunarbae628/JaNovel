package com.janovel.domain.interview.app;

import static com.janovel.domain.interview.exception.InterviewErrorCode.*;

import com.janovel.domain.interview.dto.Portfolio;
import com.janovel.global.exception.CustomException;
import com.janovel.global.storage.FilePurpose;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

@Service
public class Portfolios {
    private final InterviewPreparations preparations;
    private final SubmissionPdfs pdfs;
    private final JdbcClient jdbc;

    public Portfolios(InterviewPreparations preparations, SubmissionPdfs pdfs, JdbcClient jdbc) {
        this.preparations = preparations;
        this.pdfs = pdfs;
        this.jdbc = jdbc;
    }

    private record Row(long version, UUID fileId, String fileName, String body) {}

    private Row read(long user, long app) {
        preparations.requireOwned(user, app);
        return jdbc.sql("SELECT version,file_id,file_name,body FROM application_portfolios WHERE application_id=?")
                .param(app).query(Row.class).optional().orElse(new Row(0, null, null, ""));
    }

    public Portfolio get(long user, long app) {
        var row = read(user, app);
        return new Portfolio(row.version(), row.fileName(), pdfs.link(user, row.fileId()), row.body());
    }

    @Transactional
    public Portfolio save(long user, long app, long version, MultipartFile file, String body) {
        if (read(user, app).version() != version) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
        if (body.length() > 40000 || !body.matches("[^\\u0000\\uD800-\\uDFFF]*")) {
            throw new CustomException(INVALID_PORTFOLIO);
        }
        var pdf = pdfs.upload(user, file, FilePurpose.PORTFOLIO);
        int changes = version == 0 ? jdbc.sql("""
                INSERT INTO application_portfolios (application_id, version, file_id, file_name, body)
                VALUES (?,1,?,?,?) ON CONFLICT DO NOTHING
                """).params(app, pdf.id(), pdf.name(), body).update() : jdbc.sql("""
                UPDATE application_portfolios SET version=version+1, file_id=?, file_name=?, body=?
                WHERE application_id=? AND version=?
                """).params(pdf.id(), pdf.name(), body, app, version).update();
        if (changes == 0) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
        return get(user, app);
    }

    @Transactional
    public Portfolio delete(long user, long app, long version) {
        preparations.requireOwned(user, app);
        int changes = jdbc.sql("""
                UPDATE application_portfolios SET version=version+1, file_id=NULL, file_name=NULL, body=''
                WHERE application_id=? AND version=? AND file_id IS NOT NULL
                """).params(app, version).update();
        if (changes == 0) throw new CustomException(INTERVIEW_MATERIAL_CHANGED);
        return new Portfolio(version + 1, null, null, "");
    }
}
