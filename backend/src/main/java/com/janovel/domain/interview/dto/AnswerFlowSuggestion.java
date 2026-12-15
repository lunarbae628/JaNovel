package com.janovel.domain.interview.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;

@Schema(description = "AI가 제안한 면접 답변 흐름")
public record AnswerFlowSuggestion(@Schema(description = "말할 순서대로 정리한 키워드") List<String> answerFlow) {
    @Schema(name = "AnswerFlowRequest", description = "답변 흐름 추출 요청")
    public record Request(@Schema(description = "현재 입력한 답변. 1~12,000자")
                          @NotBlank @Size(max = 12000) @Pattern(regexp = "[^\\u0000\\uD800-\\uDFFF]*") String answer) {}
}
