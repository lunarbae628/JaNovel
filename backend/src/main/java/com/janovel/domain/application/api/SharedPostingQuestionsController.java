package com.janovel.domain.application.api;

import com.janovel.domain.application.app.SharedPostingQuestions;
import com.janovel.domain.application.app.QuestionConsensus.Confirmed;
import com.janovel.domain.application.dto.ImportedPosting.Question;
import com.janovel.global.security.LoginUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "공고 문항 자동 채움", description = "같은 공고·직무에 사용자들이 입력한 문항 세트를 계정마다 한 표로 모은다. 서로 다른 계정 3명이 같은 세트를 넣으면 다른 사용자에게 채워 주고, 서로 다른 계정 3명이 다름을 표시한 세트는 채우지 않는다. 문구는 공백·따옴표·끝 마침표·가운뎃점 차이를 무시하고 비교하며, 제한을 비운 표는 문구가 같은 세트의 표로 센다. 문항은 최대 30개이고 본문은 최대 2,000자, 확인된 글자 수 제한은 1~100,000자이며 모르면 `limit`은 `null`이다. 공고는 상세 URL을, 직무는 최대 150자의 이름을 쓴다. 알려진 추적 값만 제거하고 사람인은 공고 번호만으로 같은 공고를 판별한다.")
@RestController
@RequestMapping("/api/postings/shared-questions")
public class SharedPostingQuestionsController {

    private final SharedPostingQuestions shared;

    public SharedPostingQuestionsController(SharedPostingQuestions shared) {
        this.shared = shared;
    }

    @Operation(summary = "확인된 문항 조회", description = "같은 공고와 직무에서 서로 다른 계정 3명이 확인한 문항 세트를 찾는다. 응답의 `id`는 세트를 가리키며 제보할 때 보낸다.")
    @ApiResponse(responseCode = "200", description = "확인된 문항 세트")
    @ApiResponse(responseCode = "204", description = "확인된 문항이 없다.", content = @io.swagger.v3.oas.annotations.media.Content)
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 필수 값 누락이나 범위 오류. `INVALID_POSTING_URL`: 상세 공고 주소로 쓸 수 없는 URL")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @PostMapping("/lookup")
    public ResponseEntity<QuestionSet> lookup(@Valid @RequestBody Scope request) {
        var result = shared.find(request.url(), request.role());
        if (result.isEmpty()) {
            return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
        }
        Confirmed confirmed = result.get();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new QuestionSet(confirmed.setId(), confirmed.questions()));
    }

    @Operation(summary = "문항 표 저장", description = "내 계정의 표를 저장한다. 같은 공고·직무에 다시 보내면 표가 새 세트로 옮겨 간다.")
    @ApiResponse(responseCode = "204", description = "표를 저장했다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 필수 값 누락이나 범위 오류. `INVALID_POSTING_URL`: 상세 공고 주소로 쓸 수 없는 URL")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @PostMapping
    public ResponseEntity<Void> vote(@LoginUser long userId, @Valid @RequestBody Registration request) {
        shared.vote(userId, request.url(), request.role(), toQuestions(request.questions()));
        return ResponseEntity.noContent().build();
    }

    @Operation(summary = "실제 문항과 다를 때 제보", description = "고친 세트로 내 표를 옮기고, 보여 준 세트에 내 다름 표시를 한 번 남긴다.")
    @ApiResponse(responseCode = "204", description = "제보를 저장했다.")
    @ApiResponse(responseCode = "400", description = "`INVALID_REQUEST`: 세트 ID 형식, 문항 본문·제한·개수 범위 오류. `INVALID_POSTING_URL`: 상세 공고 주소로 쓸 수 없는 URL")
    @ApiResponse(responseCode = "401", description = "`AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료")
    @PostMapping("/reports")
    public ResponseEntity<Void> report(@LoginUser long userId, @Valid @RequestBody Report request) {
        shared.report(userId, request.url(), request.role(), request.setId(), toQuestions(request.questions()));
        return ResponseEntity.noContent().build();
    }

    private List<Question> toQuestions(List<QuestionInput> questions) {
        return questions.stream().map(input -> new Question(input.prompt().strip(), input.limit())).toList();
    }

    @Schema(name = "SharedQuestionSet", description = "확인된 문항 세트")
    public record QuestionSet(@Schema(description = "세트 ID. 제보할 때 보낸다.") String id, List<Question> questions) {
    }

    @Schema(name = "SharedQuestionsScope", description = "공고와 직무")
    public record Scope(@NotBlank @Size(max = 2048) String url, @NotBlank @Size(max = 150) String role) {
    }

    @Schema(name = "SharedQuestionsRegistration", description = "내가 입력한 문항 세트")
    public record Registration(@NotBlank @Size(max = 2048) String url, @NotBlank @Size(max = 150) String role,
                               @NotNull @Size(min = 1, max = 30) List<@NotNull @Valid QuestionInput> questions) {
    }

    @Schema(name = "SharedQuestionsReport", description = "보여 준 세트와 고친 문항")
    public record Report(@NotBlank @Size(max = 2048) String url, @NotBlank @Size(max = 150) String role,
                         @NotNull @Pattern(regexp = "[0-9a-f]{64}") String setId,
                         @NotNull @Size(min = 1, max = 30) List<@NotNull @Valid QuestionInput> questions) {
    }

    @Schema(name = "SharedQuestionInput", description = "문항")
    public record QuestionInput(@NotBlank @Size(max = 2000) String prompt, @Min(1) @Max(100000) Integer limit) {
    }
}
