package com.janovel.domain.interview.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.function.Function;

@Schema(description = "면접 준비 저장 요청. 보낸 질문·기록으로 통째로 바꾼다. 빠진 질문은 지우고 그 녹음 파일은 삭제를 요청한다.")
public record InterviewPreparationWrite(
        @Schema(description = "질문을 만든 근거(공고 주소 등). 최대 200자") @Size(max = 200) @Pattern(regexp = "[^\\x00]*") String source,
        @Schema(description = "질문과 답변. 최대 200개") @Size(max = 200) List<@NotNull @Valid Question> questions,
        @Schema(description = "연습 기록. 최대 1,000개") @Size(max = 1000) List<@NotNull @Valid Record> records) {

    public InterviewPreparationWrite {
        source = source == null ? "" : source;
        questions = questions == null ? List.of() : questions;
        records = records == null ? List.of() : records;
    }

    @JsonIgnore
    @Schema(hidden = true)
    @AssertTrue
    public boolean isIdsUnique() {
        return unique(questions, Question::id) && unique(records, Record::id);
    }

    private static <T> boolean unique(List<T> items, Function<T, String> id) {
        var seen = new HashSet<String>();
        return items.stream().allMatch(item -> seen.add(id.apply(item)));
    }

    @Schema(name = "InterviewQuestionWrite", description = "면접 질문과 내 답변")
    public record Question(
            @Schema(description = "화면이 정한 질문 식별자. 영문·숫자·`_`·`-` 1~100자") @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String id,
            @Schema(description = "질문. 1~1,000자") @NotBlank @Size(max = 1000) @Pattern(regexp = "[^\\x00]*") String prompt,
            @Schema(description = "내 답변. 최대 12,000자") @Size(max = 12000) @Pattern(regexp = "[^\\x00]*") String answer,
            @Schema(description = "말할 순서대로 적은 키워드. 최대 10개, 각각 1~40자. 생략하면 유지하고 빈 배열이면 지운다.")
            @Size(max = 10) List<@NotNull @Size(max = 40) @Pattern(regexp = Question.KEYWORD) String> answerFlow,
            @Schema(description = "같은 지원 건의 면접 일정 clientId. 생략하면 기존 회차를 유지한다.")
            @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String roundId) {

        // 공백만 있는 값, 제어 문자, 짝이 없는 서로게이트와 유니코드 줄·문단 구분자를 제외한다.
        public static final String KEYWORD = "(?U)(?=.*\\S)[^\\p{Cc}\\p{Cs}\\p{Zl}\\p{Zp}]+";

        public Question(String id, String prompt, String answer) {
            this(id, prompt, answer, null, null);
        }

        public Question(String id, String prompt, String answer, List<String> answerFlow) {
            this(id, prompt, answer, answerFlow, null);
        }

        public Question {
            answer = answer == null ? "" : answer;
        }
    }

    @Schema(description = "연습 기록")
    public record Record(
            @Schema(description = "화면이 정한 기록 식별자. 영문·숫자·`_`·`-` 1~100자") @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String id,
            @Schema(description = "연습한 시각") @NotNull Instant createdAt,
            @Schema(description = "연습 시간(초). 0 이상") @Min(0) int duration,
            @Schema(description = "`expected` 또는 `materials`. 생략할 수 있다.") @Pattern(regexp = "expected|materials") String mode,
            @Schema(description = "메모. 최대 12,000자") @Size(max = 12000) @Pattern(regexp = "[^\\x00]*") String note,
            @Schema(description = "연습한 질문. 1~200개") @NotNull @Size(min = 1, max = 200) List<@NotNull @Valid RecordQuestion> questions) {

        public Record {
            note = note == null ? "" : note;
        }
    }

    @Schema(description = "연습 때 받은 질문")
    public record RecordQuestion(
            @Schema(description = "질문 식별자") @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String id,
            @Schema(description = "연습 당시 질문 문구. 1~1,000자") @NotBlank @Size(max = 1000) @Pattern(regexp = "[^\\x00]*") String prompt) {
    }
}
