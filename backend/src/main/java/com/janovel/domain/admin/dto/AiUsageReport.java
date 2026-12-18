package com.janovel.domain.admin.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.LocalDate;
import java.util.List;

@Schema(description = "기록된 AI 사용량")
public record AiUsageReport(
        @Schema(description = "시작일(한국 날짜)") LocalDate start,
        @Schema(description = "종료일(오늘 포함)") LocalDate end,
        @Schema(description = "기간 전체") Stats total,
        @Schema(description = "기능별 통계") List<Stats> features,
        @Schema(description = "모델별 통계") List<Stats> models,
        @Schema(description = "호출 수 또는 예상 비용 상위 각 10명, 탈퇴 회원 제외") List<Member> ranking) {

    @Schema(name = "AiUsageStats", description = "AI 호출 집계. 토큰 합계는 기록된 값만 포함한다.")
    public record Stats(
            @Schema(description = "기능 코드 또는 모델명, 전체는 null") String name,
            @Schema(description = "호출 수") long calls,
            @Schema(description = "실패 수") long failed,
            @Schema(description = "시간 초과 수") long timeouts,
            @Schema(description = "미완료 수") long incomplete,
            @Schema(description = "비용 미산정 건수") long unpriced,
            @Schema(description = "예상 비용 합계(백만분의 1달러), 산정 내역이 없으면 null") Long costMicrousd,
            @Schema(description = "평균 소요 시간(ms)") Long averageMs,
            @Schema(description = "소요 시간 95백분위(ms)") Long p95Ms,
            @Schema(description = "입력 토큰, 캐시 포함") Long inputTokens,
            @Schema(description = "출력 토큰") Long outputTokens,
            @Schema(description = "캐시 읽기 토큰") Long cachedTokens,
            @Schema(description = "캐시 쓰기 토큰") Long cacheWriteTokens) {}

    @Schema(name = "AiUsageMember", description = "회원별 사용량")
    public record Member(
            @Schema(description = "회원 번호") long userId,
            @Schema(description = "호출 수") long calls,
            @Schema(description = "비용 미산정 건수") long unpriced,
            @Schema(description = "예상 비용 합계(백만분의 1달러)") Long costMicrousd,
            @Schema(description = "호출 수 순위") long callRank,
            @Schema(description = "산정된 비용 순위, 전부 미산정이면 null") Long costRank) {}
}
