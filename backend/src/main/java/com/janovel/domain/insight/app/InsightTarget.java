package com.janovel.domain.insight.app;

import java.time.LocalDate;

/**
 * 지원 건이 가리키는 인사이트. 공유면 `applicationId`가 null이고, 전용이면 `postingKey`와 `roleKey`가 null이다.
 */
public record InsightTarget(boolean shared, String postingKey, String roleKey, Long applicationId, String companyKey,
                            LocalDate deadline, String inputHash, InsightInput input) {
}
