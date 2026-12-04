package com.janovel.domain.writing.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

@Schema(description = "내 공통 자소서 문항 묶음")
public record EssayTemplate(
        @Schema(description = "저장 순서대로 나열한 문항. 최대 30개") List<Question> questions,
        @Schema(description = "마지막으로 연 문항 번호", nullable = true) Long lastQuestionId,
        @Schema(description = "묶음 버전. 처음에는 0이며 문항 목록을 바꿀 때 If-Match로 보낸다.") long version) {

    @Schema(name = "EssayTemplateQuestion", description = "공통 자소서 문항과 현재 작성 중인 글")
    public record Question(long id, String prompt,
                           @Schema(description = "글자 수 제한. 모르면 null", nullable = true) Integer limit,
                           @Schema(description = "마지막으로 연 버전의 작성 중인 글. 연 버전이 없으면 첫 버전의 글") String draftBody) {
    }
}
