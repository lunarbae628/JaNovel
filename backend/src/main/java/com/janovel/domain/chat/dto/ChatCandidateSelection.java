package com.janovel.domain.chat.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;

@Schema(description = "저장할 경험 후보 선택")
public record ChatCandidateSelection(
        @Schema(description = "고른 후보의 키 목록. 빈 목록을 보내면 후보를 닫는다")
        @NotNull @Size(max = 20) List<@NotBlank String> keys) {

    @JsonIgnore
    @AssertTrue
    public boolean isKeyListUnique() {
        return keys == null || keys.stream().distinct().count() == keys.size();
    }

    @Schema(description = "경험 후보 처리 결과")
    public record Result(
            @Schema(description = "후보 처리 상태", allowableValues = {"saved", "dismissed"}) String status,
            @Schema(description = "새로 저장한 경험 수") int created,
            @Schema(description = "같은 식별자가 있어 건너뛴 경험 수") int skipped) {
    }
}
