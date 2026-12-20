package com.janovel.domain.chat.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "AI 전체 및 기능별 월·일 횟수")
public record AiLimits(
        @Schema(types = {"integer", "null"}, description = "월 전체") Integer monthly,
        @Schema(types = {"integer", "null"}, description = "월 초안") Integer monthlyDrafts,
        @Schema(types = {"integer", "null"}, description = "하루 전체") Integer daily,
        @Schema(types = {"integer", "null"}, description = "하루 초안") Integer dailyDrafts,
        @Schema(types = {"integer", "null"}, description = "하루 문항 대화") Integer dailyChats,
        @Schema(types = {"integer", "null"}, description = "하루 경험 정리") Integer dailyExperiences) {

    public AiLimits mergeEvent(AiLimits event) {
        return new AiLimits(max(monthly, event.monthly), max(monthlyDrafts, event.monthlyDrafts),
                max(daily, event.daily), max(dailyDrafts, event.dailyDrafts),
                max(dailyChats, event.dailyChats), max(dailyExperiences, event.dailyExperiences));
    }

    private static Integer max(Integer a, Integer b) {
        return a == null || b == null ? null : Math.max(a, b);
    }
}
