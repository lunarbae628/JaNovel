package com.janovel.domain.admin.dto;

import com.janovel.domain.admin.dto.MemberQuota.Member;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

@Schema(description = "운영자가 보는 회원 목록")
public record MemberPage(
        @Schema(description = "회원 번호 내림차순 최대 20명") List<Member> items,
        @Schema(description = "전체 회원 수") long total,
        @Schema(types = {"integer", "null"}, format = "int64", description = "다음 요청의 before 값. 마지막이면 null") Long nextBefore) {}
