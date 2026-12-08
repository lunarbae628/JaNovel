package com.janovel.domain.mcp.server;

import com.janovel.domain.mcp.auth.McpScopes;
import com.janovel.domain.schedule.app.ScheduleItems;
import com.janovel.domain.schedule.dto.ScheduleItemView;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.time.format.DateTimeParseException;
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
}
