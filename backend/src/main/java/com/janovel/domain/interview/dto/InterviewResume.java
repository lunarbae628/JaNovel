package com.janovel.domain.interview.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.net.URI;

@Schema(description = "면접용 이력서. 기본 이력서를 바꿔도 제출한 자료는 유지된다.")
public record InterviewResume(@Schema(description = "사용자가 확인한 본문") String body,
                              @Schema(description = "이력서 버전") long version,
                              @Schema(description = "원본 PDF 이름") String fileName,
                              @Schema(description = "5분간 유효한 원본 주소") URI fileUrl) {
    @Schema(name = "InterviewResumeWrite", description = "본문 또는 기본 이력서 버전 중 하나를 지정")
    public record Write(@Schema(description = "최대 40,000자. 빈 문자열은 삭제")
                        @Size(max = 40000) @Pattern(regexp = "[^\\u0000\\uD800-\\uDFFF]*") String body,
                        @Schema(description = "이 지원 건에 복사할 기본 이력서 버전") @Positive Long defaultVersion) {
        @AssertTrue(message = "본문과 기본 이력서 중 하나를 선택해 주세요.")
        public boolean isSingleSource() { return (body != null) != (defaultVersion != null); }
    }
}
