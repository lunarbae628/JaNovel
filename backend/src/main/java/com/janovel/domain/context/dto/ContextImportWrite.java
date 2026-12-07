package com.janovel.domain.context.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Objects;

@Schema(description = "미리보기에서 고른 항목과 그 출처")
public record ContextImportWrite(
        @NotNull @Pattern(regexp = "chatgpt|claude|other") String source,
        @NotNull @Size(min = 1, max = 100) List<@NotNull @Valid Item> items) {

    @JsonIgnore
    @AssertTrue
    public boolean isClientIdUnique() {
        return items == null || items.stream().filter(Objects::nonNull).map(Item::clientId).distinct().count() == items.size();
    }

    @Schema(name = "ContextImportItem", description = "가져올 맥락 한 건")
    public record Item(@NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,100}") String clientId,
                       @JsonUnwrapped @NotNull @Valid ContextItemFields fields) {
    }

    @Schema(name = "ContextImportResult", description = "새로 저장한 수와 건너뛴 수, 요청한 항목의 현재 값")
    public record Result(int created, int skipped, List<ContextItemView> items) {
    }
}
