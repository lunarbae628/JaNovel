package com.janovel.domain.schedule.app;

import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.interview.app.InterviewPreparations;
import com.janovel.domain.schedule.dto.ScheduleItemView;
import com.janovel.domain.schedule.dto.ScheduleItemWrite;
import com.janovel.domain.schedule.dto.ScheduleOccurrenceView;
import com.janovel.domain.schedule.dto.ScheduleOccurrenceWrite;
import com.janovel.domain.schedule.exception.ScheduleErrorCode;
import com.janovel.global.exception.CustomException;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ScheduleItems {

    private static final String COLUMNS = """
            client_id, version, application_id, kind, type, title, start_date, end_date, start_time, end_time,
            color, note, repeat, repeat_until, completed_dates, skipped_dates, interview_type
            """;

    private final JdbcClient jdbc;
    private final InterviewPreparations interviews;

    public ScheduleItems(JdbcClient jdbc, InterviewPreparations interviews) {
        this.jdbc = jdbc;
        this.interviews = interviews;
    }

    @Transactional(readOnly = true)
    public List<ScheduleItemView> list(long userId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM schedule_items WHERE user_id = :userId ORDER BY id")
                .param("userId", userId).query((row, index) -> view(row)).list();
    }

    /** 일정을 통째로 저장한다. 없으면 만들고(버전 1), 있으면 {@code expected} 버전과 맞을 때만 고친다. */
    @Transactional
    public ScheduleItemView save(long userId, String clientId, Long expected, ScheduleItemWrite write) {
        return save(userId, clientId, expected, write, false);
    }

    @Transactional
    public ScheduleOccurrenceView replaceOccurrence(long userId, String clientId, long expected, LocalDate date,
                                                    ScheduleOccurrenceWrite request) {
        var original = jdbc.sql("""
                UPDATE schedule_items
                SET skipped_dates = array_append(skipped_dates, :date), version = version + 1, updated_at = now()
                WHERE user_id = :userId AND client_id = :clientId AND version = :expected
                    AND :date >= start_date AND (repeat_until IS NULL OR :date <= repeat_until)
                    AND (repeat = 'daily' OR (repeat = 'weekly' AND (:date - start_date) % 7 = 0))
                    AND :date <> ALL(skipped_dates)
                RETURNING
                """ + COLUMNS)
                .param("userId", userId).param("clientId", clientId).param("expected", expected).param("date", date)
                .query((row, index) -> view(row)).optional()
                .orElseThrow(() -> new CustomException(ScheduleErrorCode.SCHEDULE_CONFLICT));
        if (original.skippedDates().size() > 1000) {
            throw new CustomException(ScheduleErrorCode.SCHEDULE_SKIP_LIMIT);
        }
        var replacement = save(userId, request.replacementId(), 0L, request.replacement());
        return new ScheduleOccurrenceView(original, replacement);
    }

    @Transactional
    public ScheduleItemView createIfAbsent(long userId, String clientId, ScheduleItemWrite write) {
        return save(userId, clientId, 0L, write, true);
    }

    private ScheduleItemView save(long userId, String clientId, Long expected, ScheduleItemWrite write, boolean returnExisting) {
        if (write.applicationId() != null && !ownsApplication(userId, write.applicationId())) {
            throw new CustomException(ApplicationErrorCode.APPLICATION_NOT_FOUND);
        }
        if ("마감".equals(write.type())) {
            // 과거 마감 일정의 수정과 같은 MCP 요청의 재전송만 허용한다.
            var existing = jdbc.sql("SELECT " + COLUMNS + " FROM schedule_items WHERE user_id = ? AND client_id = ? FOR UPDATE")
                    .params(userId, clientId).query((row, index) -> view(row)).optional().orElse(null);
            if (returnExisting && existing != null) {
                return existing;
            }
            if (expected != null && expected > 0 && (existing == null || existing.version() != expected)) {
                throw new CustomException(ScheduleErrorCode.SCHEDULE_CONFLICT);
            }
            if (expected == null || expected == 0 || existing == null || !"마감".equals(existing.type())) {
                throw new CustomException(ScheduleErrorCode.SCHEDULE_DEADLINE_RESERVED);
            }
        }
        var update = """
                UPDATE schedule_items SET type = :type, kind = :kind, title = :title,
                    interview_type = CASE WHEN :type = '면접' THEN coalesce(:interviewType, interview_type) END,
                    start_date = :startDate, end_date = :endDate, start_time = :startTime, end_time = :endTime,
                    color = :color, note = :note, repeat = :repeat, repeat_until = :repeatUntil,
                    completed_dates = CAST(:completed AS date[]), skipped_dates = CAST(:skipped AS date[]),
                    version = version + 1, updated_at = now()
                WHERE user_id = :userId AND client_id = :clientId AND version = :expected
                    AND application_id IS NOT DISTINCT FROM CAST(:applicationId AS bigint)
                RETURNING
                """;
        var saved = jdbc.sql((expected != null && expected > 0 ? update : """
                INSERT INTO schedule_items (user_id, client_id, application_id, kind, type, interview_type, title, start_date, end_date,
                    start_time, end_time, color, note, repeat, repeat_until, completed_dates, skipped_dates, version)
                VALUES (:userId, :clientId, :applicationId, :kind, :type, :interviewType, :title, :startDate, :endDate,
                    :startTime, :endTime, :color, :note, :repeat, :repeatUntil,
                    CAST(:completed AS date[]), CAST(:skipped AS date[]), 1)
                ON CONFLICT (user_id, client_id) DO UPDATE SET type = EXCLUDED.type, kind = EXCLUDED.kind,
                    interview_type = CASE WHEN EXCLUDED.type = '면접' THEN coalesce(EXCLUDED.interview_type, schedule_items.interview_type) END,
                    title = EXCLUDED.title, start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date,
                    start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, color = EXCLUDED.color,
                    note = EXCLUDED.note, repeat = EXCLUDED.repeat, repeat_until = EXCLUDED.repeat_until,
                    completed_dates = EXCLUDED.completed_dates, skipped_dates = EXCLUDED.skipped_dates,
                    version = schedule_items.version + 1, updated_at = now()
                WHERE schedule_items.application_id IS NOT DISTINCT FROM EXCLUDED.application_id
                    AND CAST(:expected AS bigint) IS NULL
                RETURNING
                """) + COLUMNS)
                .param("userId", userId).param("clientId", clientId)
                .param("applicationId", write.applicationId()).param("kind", write.kind())
                .param("type", write.applicationId() != null && write.type() == null ? "기타" : write.type())
                .param("interviewType", write.interviewType())
                .param("title", write.title()).param("startDate", write.startDate()).param("endDate", write.endDate())
                .param("startTime", write.startTime()).param("endTime", write.endTime())
                .param("color", write.color()).param("note", write.note()).param("repeat", write.repeat())
                .param("repeatUntil", write.repeatUntil())
                .param("completed", arrayLiteral(write.completedDates()))
                .param("skipped", arrayLiteral(write.skippedDates()))
                .param("expected", expected)
                .query((row, index) -> view(row)).optional();
        if (saved.isPresent()) {
            if (write.applicationId() != null && "면접".equals(write.type())) {
                interviews.attachUnassignedQuestions(userId, write.applicationId());
            }
            return saved.get();
        }
        if (returnExisting) {
            return jdbc.sql("SELECT " + COLUMNS + " FROM schedule_items WHERE user_id = ? AND client_id = ?")
                    .params(userId, clientId).query((row, index) -> view(row)).single();
        }
        if (!Long.valueOf(0).equals(expected) && jdbc.sql("""
                SELECT count(*) FROM schedule_items WHERE user_id = :userId AND client_id = :clientId
                    AND application_id IS DISTINCT FROM CAST(:applicationId AS bigint)
                """).param("userId", userId).param("clientId", clientId).param("applicationId", write.applicationId())
                .query(Long.class).single() > 0) {
            throw new CustomException(ScheduleErrorCode.SCHEDULE_APPLICATION_FIXED);
        }
        throw new CustomException(ScheduleErrorCode.SCHEDULE_CONFLICT);
    }

    @Transactional
    public void delete(long userId, String clientId, Long expected) {
        int deleted = jdbc.sql("""
                DELETE FROM schedule_items WHERE user_id = :userId AND client_id = :clientId
                    AND (CAST(:expected AS bigint) IS NULL OR version = CAST(:expected AS bigint))
                """).param("userId", userId).param("clientId", clientId).param("expected", expected).update();
        if (expected != null && deleted == 0) {
            throw new CustomException(ScheduleErrorCode.SCHEDULE_CONFLICT);
        }
    }

    private boolean ownsApplication(long userId, long applicationId) {
        return jdbc.sql("SELECT count(*) FROM applications WHERE id = :id AND user_id = :userId")
                .param("id", applicationId).param("userId", userId).query(Long.class).single() > 0;
    }

    private static String arrayLiteral(List<LocalDate> dates) {
        return dates.stream().map(LocalDate::toString).collect(java.util.stream.Collectors.joining(",", "{", "}"));
    }

    private static ScheduleItemView view(java.sql.ResultSet row) throws SQLException {
        return new ScheduleItemView(row.getString("client_id"), row.getLong("version"),
                row.getObject("application_id", Long.class), row.getString("kind"), row.getString("type"),
                row.getString("title"), row.getObject("start_date", LocalDate.class),
                row.getObject("end_date", LocalDate.class), row.getObject("start_time", java.time.LocalTime.class),
                row.getObject("end_time", java.time.LocalTime.class), row.getString("color"), row.getString("note"),
                row.getString("repeat"), row.getObject("repeat_until", LocalDate.class),
                dates(row.getArray("completed_dates")), dates(row.getArray("skipped_dates")), row.getString("interview_type"));
    }

    private static List<LocalDate> dates(java.sql.Array array) throws SQLException {
        return Arrays.stream((Object[]) array.getArray()).map(value -> ((java.sql.Date) value).toLocalDate()).toList();
    }
}
