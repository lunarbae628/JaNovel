package com.janovel.domain.mcp.server;

import com.janovel.domain.mcp.auth.McpScopes;
import com.janovel.domain.schedule.app.ScheduleItems;
import com.janovel.domain.schedule.dto.ScheduleItemView;
import com.janovel.domain.schedule.dto.ScheduleItemWrite;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class ScheduleTools {
    private final McpToolGuard guard;
    private final ScheduleItems items;
    private final JdbcClient jdbc;

    ScheduleTools(McpToolGuard guard, ScheduleItems items, JdbcClient jdbc) {
        this.guard = guard;
        this.items = items;
        this.jdbc = jdbc;
    }

    @McpTool(name = "list_schedules", description = "시작일과 종료일을 포함해 최대 93일 동안 내 일정과 날짜가 정해진 지원 마감을 조회합니다.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public CallToolResult listSchedules(@McpToolParam(description = "시작일 YYYY-MM-DD") String from,
            @McpToolParam(description = "종료일 YYYY-MM-DD") String to) {
        return guard.run("list_schedules", user -> {
            LocalDate first = date(from, "from");
            LocalDate last = date(to, "to");
            if (last.isBefore(first) || ChronoUnit.DAYS.between(first, last) >= 93) {
                throw new McpToolGuard.ToolError("to: 시작일부터 최대 93일을 지정해 주세요.");
            }
            var result = new ArrayList<ScheduleItemView>();
            items.list(user).stream().filter(item -> occurs(item, first, last)).forEach(result::add);
            result.addAll(deadlines(user, first, last));
            return result;
        }, McpScopes.SCHEDULE_ADD);
    }

    private List<ScheduleItemView> deadlines(long user, LocalDate first, LocalDate last) {
        return jdbc.sql("""
                SELECT id, version, deadline_date, deadline_time, deadline_color, deadline_note,
                       COALESCE(NULLIF(btrim(deadline_title), ''), '지원 마감') AS title
                FROM applications
                WHERE user_id = ? AND deadline_kind = 'fixed' AND deadline_date BETWEEN ? AND ?
                ORDER BY deadline_date, deadline_time, id
                """).params(user, first, last).query((row, index) -> {
            long id = row.getLong("id");
            var date = row.getObject("deadline_date", LocalDate.class);
            return new ScheduleItemView("deadline-" + id, row.getLong("version"), id, "event", "마감",
                    row.getString("title"), date, date, row.getObject("deadline_time", LocalTime.class), null,
                    row.getString("deadline_color"), row.getString("deadline_note"), "none", null, List.of(), List.of(), null);
        }).list();
    }

    private static LocalDate date(String value, String field) {
        try {
            if (value != null) return LocalDate.parse(value);
        } catch (DateTimeParseException ignored) { }
        throw new McpToolGuard.ToolError(field + ": YYYY-MM-DD 날짜를 입력해 주세요.");
    }

    private static boolean occurs(ScheduleItemView item, LocalDate from, LocalDate to) {
        if (item.startDate() == null || item.startDate().isAfter(to)) return false;
        if ("none".equals(item.repeat())) return !item.endDate().isBefore(from);
        LocalDate first = from.isAfter(item.startDate()) ? from : item.startDate();
        LocalDate last = item.repeatUntil() != null && item.repeatUntil().isBefore(to) ? item.repeatUntil() : to;
        for (LocalDate day = first; !day.isAfter(last); day = day.plusDays(1)) {
            if (("daily".equals(item.repeat()) || day.getDayOfWeek() == item.startDate().getDayOfWeek())
                    && !item.skippedDates().contains(day)) return true;
        }
        return false;
    }

    @McpTool(name = "add_schedule", description = "개인 일정이나 내 지원 건에 연결할 일정을 추가합니다.",
            annotations = @McpTool.McpAnnotations(destructiveHint = false, idempotentHint = true))
    public CallToolResult addSchedule(@McpToolParam(required = false) Long applicationId,
            @McpToolParam(description = "지원 건은 event만 가능. 개인 일정은 event 또는 task.") String kind,
            @McpToolParam(required = false, description = "면접, 과제, 코딩테스트, 기타 중 하나. 지원 건에서 생략하면 기타. 지원 마감은 공고에 설정합니다.") String type, String title,
            @McpToolParam(required = false) LocalDate startDate, @McpToolParam(required = false) LocalDate endDate,
            @McpToolParam(required = false) LocalTime startTime, @McpToolParam(required = false) LocalTime endTime,
            @McpToolParam(required = false) String note) {
        return guard.run("add_schedule", user -> {
            var write = new ScheduleItemWrite(applicationId, kind, type, title, startDate, endDate, startTime,
                    endTime, null, note, null, null, null, null, null);
            guard.validate(write);
            String id = "mcp-" + McpRequestKeys.sha256(write).substring(0, 32);
            return Map.of("clientId", items.createIfAbsent(user, id, write).clientId());
        }, McpScopes.SCHEDULE_ADD);
    }
}
