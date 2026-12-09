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
import java.util.Map;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.stereotype.Component;

@Component
public class ScheduleTools {
    private final McpToolGuard guard;
    private final ScheduleItems items;

    ScheduleTools(McpToolGuard guard, ScheduleItems items) {
        this.guard = guard;
        this.items = items;
    }

    @McpTool(name = "list_schedules", description = "시작일과 종료일을 포함해 최대 93일 동안의 내 일정을 조회합니다.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public CallToolResult listSchedules(@McpToolParam(description = "시작일 YYYY-MM-DD") String from,
            @McpToolParam(description = "종료일 YYYY-MM-DD") String to) {
        return guard.run("list_schedules", user -> {
            LocalDate first = date(from, "from");
            LocalDate last = date(to, "to");
            if (last.isBefore(first) || ChronoUnit.DAYS.between(first, last) >= 93) {
                throw new McpToolGuard.ToolError("to: 시작일부터 최대 93일을 지정해 주세요.");
            }
            return items.list(user).stream().filter(item -> occurs(item, first, last)).toList();
        }, McpScopes.SCHEDULE_ADD);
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
    public CallToolResult addSchedule(@McpToolParam(required = false) Long applicationId, String kind,
            @McpToolParam(required = false) String type, String title,
            @McpToolParam(required = false) LocalDate startDate, @McpToolParam(required = false) LocalDate endDate,
            @McpToolParam(required = false) LocalTime startTime, @McpToolParam(required = false) LocalTime endTime,
            @McpToolParam(required = false) String note) {
        return guard.run("add_schedule", user -> {
            var write = new ScheduleItemWrite(applicationId, kind, type, title, startDate, endDate, startTime,
                    endTime, null, note, null, null, null, null);
            guard.validate(write);
            String id = "mcp-" + McpRequestKeys.sha256(write).substring(0, 32);
            return Map.of("clientId", items.createIfAbsent(user, id, write).clientId());
        }, McpScopes.SCHEDULE_ADD);
    }
}
