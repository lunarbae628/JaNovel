package com.janovel.domain.interview.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.net.URI;

@Schema(description = "지원 건에 보관한 포트폴리오 PDF")
public record Portfolio(@Schema(description = "저장 버전") long version,
                        @Schema(description = "PDF 이름") String fileName,
                        @Schema(description = "5분간 유효한 원본 주소") URI fileUrl,
                        @Schema(description = "질문 생성에 선택할 수 있는 본문. 원본만 보관하면 빈 문자열") String body) {}
