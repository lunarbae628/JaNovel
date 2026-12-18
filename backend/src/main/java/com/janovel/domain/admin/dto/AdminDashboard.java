package com.janovel.domain.admin.dto;

import com.janovel.domain.improvement.dto.ImprovementPage;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.LocalDate;
import java.util.List;

@Schema(description = "운영자 대시보드")
public record AdminDashboard(
        @Schema(description = "현재 회원 수") long members,
        @Schema(description = "이번 달 AI 호출 비용") Month month,
        @Schema(description = "한국 날짜 오름차순, 빈 날 포함") List<Day> daily,
        @Schema(description = "기간 내 기능별 호출 수") List<Feature> features,
        @Schema(description = "안 읽은 개선 요청 수") long unread,
        @Schema(description = "개선 요청 최신 5건") List<ImprovementPage.Item> recent) {

    @Schema(name = "DashboardMonth", description = "이번 달 누적")
    public record Month(
            @Schema(description = "전체 호출 수") long calls,
            @Schema(description = "비용 미산정 건수") long unpriced,
            @Schema(description = "예상 비용 합계(백만분의 1달러), 산정 내역이 없으면 null") Long costMicrousd) {}

    @Schema(name = "DashboardDay", description = "일별 가입과 AI 호출")
    public record Day(
            @Schema(description = "한국 날짜") LocalDate date,
            @Schema(description = "현재 회원 중 당일 가입자 수") long signups,
            @Schema(description = "AI를 호출한 회원 수, 탈퇴 회원 제외") long users,
            @Schema(description = "전체 호출 수") long calls,
            @Schema(description = "실패 수") long failed,
            @Schema(description = "시간 초과 수") long timeouts,
            @Schema(description = "비용 미산정 건수") long unpriced,
            @Schema(description = "예상 비용 합계(백만분의 1달러)") Long costMicrousd) {}

    @Schema(name = "DashboardFeature", description = "기능별 호출")
    public record Feature(@Schema(description = "기능 코드") String name,
                          @Schema(description = "호출 수") long calls) {}
}
