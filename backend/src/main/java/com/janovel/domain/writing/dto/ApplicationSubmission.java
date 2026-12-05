package com.janovel.domain.writing.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;

@Schema(description = "지원 건에 지정한 문항별 제출본")
public record ApplicationSubmission(long questionId, int position, String prompt, String body, String label,
                                    Long sourceVersionId, Long sourceSnapshotId, Instant updatedAt) {
}
