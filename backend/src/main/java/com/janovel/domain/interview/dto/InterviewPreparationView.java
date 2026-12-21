package com.janovel.domain.interview.dto;

import com.janovel.domain.interview.dto.InterviewPreparationWrite.Record;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

@Schema(description = "저장한 면접 준비. 저장한 적이 없으면 빈 값과 버전 0이다.")
public record InterviewPreparationView(
        @Schema(description = "질문을 만든 근거") String source,
        @Schema(description = "질문과 답변") List<QuestionView> questions,
        @Schema(description = "연습 기록") List<Record> records,
        @Schema(description = "면접 준비 버전. 저장할 때마다 1씩 오른다.") long version) {

    @Schema(description = "질문과 녹음 여부")
    public record QuestionView(String id, String prompt, String answer,
                               @Schema(description = "말할 순서대로 저장한 키워드") List<String> answerFlow,
                               @Schema(description = "서버에 올린 녹음이 있는지") boolean hasRecording,
                               @Schema(description = "면접 일정의 clientId. 회차를 지정하지 않은 질문은 null") String roundId) {
    }
}
