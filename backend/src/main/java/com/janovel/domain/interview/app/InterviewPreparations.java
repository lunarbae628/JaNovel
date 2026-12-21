package com.janovel.domain.interview.app;

import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.interview.dto.InterviewPreparationView;
import com.janovel.domain.interview.dto.InterviewPreparationView.QuestionView;
import com.janovel.domain.interview.dto.InterviewPreparationWrite;
import com.janovel.domain.interview.dto.InterviewPreparationWrite.Record;
import com.janovel.domain.interview.dto.InterviewPreparationWrite.RecordQuestion;
import com.janovel.domain.interview.exception.InterviewErrorCode;
import com.janovel.global.exception.CustomException;
import com.janovel.global.storage.StoredFiles;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import com.janovel.domain.interview.dto.InterviewSummary;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Service
public class InterviewPreparations {

    private static final TypeReference<List<RecordQuestion>> RECORD_QUESTIONS = new TypeReference<>() {
    };

    private final JdbcClient jdbc;
    private final JsonMapper json;
    private final StoredFiles storedFiles;

    public InterviewPreparations(JdbcClient jdbc, JsonMapper json, StoredFiles storedFiles) {
        this.storedFiles = storedFiles;
        this.jdbc = jdbc;
        this.json = json;
    }

    @Transactional(readOnly = true)
    public List<InterviewSummary> list(long userId) {
        var summaries = new LinkedHashMap<Long, InterviewSummary>();
        jdbc.sql("""
                SELECT a.id, count(q.client_id) AS question_count FROM applications a
                LEFT JOIN interview_questions q ON q.application_id = a.id
                WHERE a.user_id = :userId GROUP BY a.id ORDER BY a.id
                """).param("userId", userId).query((row, index) ->
                new InterviewSummary(row.getLong("id"), row.getLong("question_count"), new ArrayList<>()))
                .list().forEach(summary -> summaries.put(summary.applicationId(), summary));
        jdbc.sql("""
                SELECT r.application_id, r.client_id, r.created_at, r.duration_seconds, r.mode
                FROM interview_practice_records r JOIN applications a ON a.id = r.application_id
                WHERE a.user_id = :userId ORDER BY r.created_at DESC, r.position
                """).param("userId", userId).query((row, index) -> {
                    var summary = summaries.get(row.getLong("application_id"));
                    if (summary != null) summary.records().add(new InterviewSummary.PracticeRecord(
                            row.getString("client_id"), row.getObject("created_at", OffsetDateTime.class).toInstant(),
                            row.getInt("duration_seconds"), row.getString("mode")));
                    return row.getLong("application_id");
                }).list();
        return List.copyOf(summaries.values());
    }

    @Transactional(readOnly = true)
    public InterviewPreparationView get(long userId, long applicationId) {
        requireOwned(userId, applicationId);
        return load(applicationId);
    }

    public record AddedQuestions(int count, String roundId) {}

    /** 웹 저장과 같은 행을 잠그고 질문만 추가한다. 재전송은 원래 식별자와 현재 문구 모두로 거른다. */
    @Transactional
    public AddedQuestions appendQuestions(long userId, long applicationId, List<InterviewPreparationWrite.Question> questions,
                                          String requestedRound) {
        requireOwned(userId, applicationId);
        jdbc.sql("INSERT INTO interview_preparations(application_id) VALUES (?) ON CONFLICT DO NOTHING")
                .param(applicationId).update();
        jdbc.sql("SELECT version FROM interview_preparations WHERE application_id=? FOR UPDATE")
                .param(applicationId).query(Long.class).single();
        String roundId = targetRound(userId, applicationId, requestedRound);
        var ids = new HashSet<String>();
        var prompts = new HashSet<String>();
        jdbc.sql("SELECT client_id, prompt FROM interview_questions WHERE application_id=?").param(applicationId)
                .query(row -> {
                    ids.add(row.getString("client_id"));
                    prompts.add(row.getString("prompt").strip());
                });
        int start = ids.size();
        var additions = questions.stream().filter(q -> !ids.contains(q.id()) && prompts.add(q.prompt())).toList();
        if (start + additions.size() > 200) throw new CustomException(InterviewErrorCode.QUESTION_LIMIT_EXCEEDED);
        if (additions.isEmpty()) return new AddedQuestions(0, roundId);
        for (var question : additions) {
            jdbc.sql("INSERT INTO interview_questions(application_id, client_id, position, prompt, round_id) VALUES (?,?,?,?,?)")
                    .params(applicationId, question.id(), start++, question.prompt(), roundId).update();
        }
        jdbc.sql("UPDATE interview_preparations SET version=version+1, updated_at=now() WHERE application_id=?")
                .param(applicationId).update();
        return new AddedQuestions(additions.size(), roundId);
    }

    // 웹의 plannedInterviews와 같은 순서로 다가오는 면접, 날짜 미정, 지난 면접 중 하나를 고른다.
    private String targetRound(long userId, long applicationId, String requested) {
        var round = jdbc.sql("""
                SELECT client_id FROM schedule_items
                WHERE user_id=:user AND application_id=:app AND type='면접'
                  AND (CAST(:requested AS varchar) IS NULL OR client_id=:requested)
                ORDER BY CASE WHEN end_date >= :today THEN 0 WHEN start_date IS NULL THEN 1 ELSE 2 END,
                         CASE WHEN end_date >= :today THEN start_date END,
                         CASE WHEN end_date >= :today THEN start_time END NULLS FIRST,
                         CASE WHEN end_date >= :today THEN id END,
                         start_date DESC, start_time DESC NULLS LAST, id DESC
                LIMIT 1
                """).param("user", userId).param("app", applicationId).param("requested", requested)
                .param("today", LocalDate.now(ZoneId.of("Asia/Seoul")))
                .query(String.class).optional();
        if (requested != null && round.isEmpty()) throw new CustomException(InterviewErrorCode.INVALID_INTERVIEW_ROUND);
        return round.orElse(null);
    }

    /** 면접 일정보다 먼저 만든 질문도 일정 삭제 뒤에 같은 회차에 남긴다. */
    @Transactional
    public void attachUnassignedQuestions(long userId, long applicationId) {
        if (jdbc.sql("SELECT version FROM interview_preparations WHERE application_id=? FOR UPDATE")
                .param(applicationId).query(Long.class).optional().isEmpty()) return;
        if (assignFirstRound(userId, applicationId) > 0) {
            jdbc.sql("UPDATE interview_preparations SET version=version+1, updated_at=now() WHERE application_id=?")
                    .param(applicationId).update();
        }
    }

    private int assignFirstRound(long userId, long applicationId) {
        return jdbc.sql("""
                UPDATE interview_questions SET round_id=first_round.client_id
                FROM (SELECT client_id FROM schedule_items WHERE user_id=? AND application_id=? AND type='면접'
                      ORDER BY id LIMIT 1) first_round
                WHERE application_id=? AND round_id IS NULL
                """).params(userId, applicationId, applicationId).update();
    }

    @Transactional
    public long editQuestion(long userId, long applicationId, long version, String id, String prompt, String answer) {
        requireOwned(userId, applicationId);
        if (jdbc.sql("UPDATE interview_preparations SET version=version+1, updated_at=now() WHERE application_id=? AND version=?")
                .params(applicationId, version).update() == 0) {
            throw new CustomException(InterviewErrorCode.INTERVIEW_CONFLICT);
        }
        if (jdbc.sql("""
                UPDATE interview_questions SET prompt=coalesce(:prompt,prompt), answer=coalesce(:answer,answer)
                WHERE application_id=:app AND client_id=:id
                """).param("app", applicationId).param("id", id).param("prompt", prompt).param("answer", answer)
                .update() == 0) {
            throw new CustomException(InterviewErrorCode.INTERVIEW_QUESTION_NOT_FOUND);
        }
        return version + 1;
    }

    private void validateRounds(long userId, long applicationId, Long expected, InterviewPreparationWrite write) {
        var assigned = write.questions().stream().filter(q -> q.roundId() != null).toList();
        if (assigned.isEmpty()) return;
        var rounds = new HashSet<>(jdbc.sql("""
                SELECT client_id FROM schedule_items WHERE user_id=? AND application_id=? AND type='면접'
                """).params(userId, applicationId).query(String.class).list());
        if (assigned.stream().allMatch(q -> rounds.contains(q.roundId()))) return;

        // 다른 탭에서 질문까지 삭제했다면 회차를 다시 고르기 전에 변경 내용을 비교한다.
        if (expected != null && !expected.equals(jdbc.sql("SELECT version FROM interview_preparations WHERE application_id=? FOR UPDATE")
                .param(applicationId).query(Long.class).optional().orElse(0L))) {
            throw new CustomException(InterviewErrorCode.INTERVIEW_CONFLICT);
        }

        // 일정을 지운 뒤에도 이미 그 회차에 속한 질문과 녹음은 보존한다.
        var previous = new LinkedHashMap<String, String>();
        jdbc.sql("SELECT client_id, round_id FROM interview_questions WHERE application_id=? AND round_id IS NOT NULL")
                .param(applicationId).query(row -> { previous.put(row.getString(1), row.getString(2)); });
        for (var question : assigned) {
            if (!rounds.contains(question.roundId()) && !question.roundId().equals(previous.get(question.id()))) {
                throw new CustomException(InterviewErrorCode.INVALID_INTERVIEW_ROUND);
            }
        }
    }

    /** 면접 준비를 통째로 저장한다. 행이 없으면 만들고(버전 1), 있으면 {@code expected} 버전과 맞을 때만 고친다. */
    @Transactional
    public InterviewPreparationView save(long userId, long applicationId, Long expected,
                                         InterviewPreparationWrite write) {
        requireOwned(userId, applicationId);
        validateRounds(userId, applicationId, expected, write);
        boolean saved = jdbc.sql("""
                UPDATE interview_preparations SET source = :source, version = version + 1, updated_at = now()
                WHERE application_id = :id
                    AND (CAST(:expected AS bigint) IS NULL OR version = CAST(:expected AS bigint))
                """).param("id", applicationId).param("source", write.source()).param("expected", expected)
                .update() == 1
                || (expected == null || expected == 0) && jdbc.sql("""
                INSERT INTO interview_preparations (application_id, source, version) VALUES (:id, :source, 1)
                ON CONFLICT (application_id) DO NOTHING
                """).param("id", applicationId).param("source", write.source()).update() == 1;
        if (!saved) {
            throw new CustomException(InterviewErrorCode.INTERVIEW_CONFLICT);
        }
        var keptIds = "{" + write.questions().stream().map(InterviewPreparationWrite.Question::id)
                .collect(Collectors.joining(",")) + "}";
        // 지우는 질문 행을 잠그며 연결된 파일 id를 받는다. 동시에 올라오는 녹음은 이 삭제 뒤 404로 끝나거나 먼저 커밋된 새 id를 여기서 본다.
        var removedFiles = jdbc.sql("""
                DELETE FROM interview_questions WHERE application_id = :id AND client_id <> ALL (CAST(:kept AS text[]))
                RETURNING recording_file_id
                """).param("id", applicationId).param("kept", keptIds)
                .query((row, index) -> row.getObject("recording_file_id", UUID.class)).list().stream()
                .filter(Objects::nonNull).toList();
        storedFiles.requestDelete(removedFiles);
        int position = 0;
        for (var question : write.questions()) {
            jdbc.sql("""
                    INSERT INTO interview_questions (application_id, client_id, position, prompt, answer, answer_flow, round_id)
                    VALUES (:id, :clientId, :position, :prompt, :answer, coalesce(CAST(:flow AS jsonb), '[]'::jsonb), :roundId)
                    ON CONFLICT (application_id, client_id) DO UPDATE SET position = EXCLUDED.position,
                        prompt = EXCLUDED.prompt, answer = EXCLUDED.answer,
                        answer_flow = coalesce(CAST(:flow AS jsonb), interview_questions.answer_flow),
                        round_id = coalesce(EXCLUDED.round_id, interview_questions.round_id)
                    """).param("id", applicationId).param("clientId", question.id()).param("position", position++)
                    .param("flow", question.answerFlow() == null ? null : json.writeValueAsString(question.answerFlow()))
                    .param("roundId", question.roundId())
                    .param("prompt", question.prompt())
                    .param("answer", question.answer()).update();
        }
        if (write.questions().stream().anyMatch(q -> q.roundId() == null)) assignFirstRound(userId, applicationId);
        jdbc.sql("DELETE FROM interview_practice_records WHERE application_id = :id")
                .param("id", applicationId).update();
        int recordPosition = 0;
        for (var record : write.records()) {
            jdbc.sql("""
                    INSERT INTO interview_practice_records
                        (application_id, client_id, position, created_at, duration_seconds, mode, note, questions)
                    VALUES (:id, :clientId, :position, :createdAt, :duration, :mode, :note, CAST(:questions AS jsonb))
                    """).param("id", applicationId).param("clientId", record.id())
                    .param("position", recordPosition++).param("createdAt", record.createdAt().atOffset(ZoneOffset.UTC)).param("duration", record.duration())
                    .param("mode", record.mode()).param("note", record.note())
                    .param("questions", json.writeValueAsString(record.questions())).update();
        }
        return load(applicationId);
    }

    /** 지원 건을 지우기 전에 이 지원 건 질문에 붙은 녹음 파일에 삭제를 요청한다. */
    @Transactional
    public void requestRecordingDeletes(long applicationId) {
        var files = jdbc.sql("""
                SELECT recording_file_id FROM interview_questions
                WHERE application_id = :id FOR UPDATE
                """).param("id", applicationId)
                .query((row, index) -> row.getObject("recording_file_id", UUID.class)).list().stream()
                .filter(Objects::nonNull).toList(); // 값 조건은 잠금 대기 뒤 다시 평가되지 않으므로 걸지 않는다
        storedFiles.requestDelete(files);
    }

    private InterviewPreparationView load(long applicationId) {
        var head = jdbc.sql("SELECT source, version FROM interview_preparations WHERE application_id = :id")
                .param("id", applicationId)
                .query((row, index) -> new InterviewPreparationView(row.getString("source"), List.of(), List.of(),
                        row.getLong("version"))).optional();
        if (head.isEmpty()) {
            return new InterviewPreparationView("", List.of(), List.of(), 0);
        }
        var questions = jdbc.sql("""
                SELECT client_id, prompt, answer, answer_flow, recording_file_id IS NOT NULL AS has_recording, round_id
                FROM interview_questions WHERE application_id = :id ORDER BY position
                """).param("id", applicationId)
                .query((row, index) -> new QuestionView(row.getString("client_id"), row.getString("prompt"),
                        row.getString("answer"), json.readValue(row.getString("answer_flow"), new TypeReference<List<String>>() {}),
                        row.getBoolean("has_recording"), row.getString("round_id"))).list();
        var records = jdbc.sql("""
                SELECT client_id, created_at, duration_seconds, mode, note, questions
                FROM interview_practice_records WHERE application_id = :id ORDER BY position
                """).param("id", applicationId)
                .query((row, index) -> new Record(row.getString("client_id"),
                        row.getObject("created_at", OffsetDateTime.class).toInstant(), row.getInt("duration_seconds"),
                        row.getString("mode"), row.getString("note"),
                        json.readValue(row.getString("questions"), RECORD_QUESTIONS))).list();
        return new InterviewPreparationView(head.get().source(), questions, records, head.get().version());
    }

    void requireOwned(long userId, long applicationId) {
        long count = jdbc.sql("SELECT count(*) FROM applications WHERE id = :id AND user_id = :userId")
                .param("id", applicationId).param("userId", userId).query(Long.class).single();
        if (count == 0) {
            throw new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND);
        }
    }
}
