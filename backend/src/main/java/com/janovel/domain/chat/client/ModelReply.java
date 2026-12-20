package com.janovel.domain.chat.client;

import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.dto.WritingFeedback;
import java.util.List;

/** partial이면 본문에 적용할 수 없는 제안을 버리고 설명 글만 남긴 답이라 사용 횟수를 차감하지 않는다. */
public record ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates, String model,
                         WritingFeedback feedback, boolean partial, boolean refused) {

    public ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates, String model,
                      WritingFeedback feedback, boolean partial) {
        this(reply, candidate, candidates, model, feedback, partial, false);
    }

    public ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates, String model, WritingFeedback feedback) {
        this(reply, candidate, candidates, model, feedback, false);
    }

    public ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates, String model) {
        this(reply, candidate, candidates, model, null);
    }

    public ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates) {
        this(reply, candidate, candidates, null);
    }
}
