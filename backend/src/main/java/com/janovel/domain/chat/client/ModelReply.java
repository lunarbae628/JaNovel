package com.janovel.domain.chat.client;

import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.dto.WritingFeedback;
import java.util.List;

public record ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates, String model, WritingFeedback feedback) {
    public ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates, String model) {
        this(reply, candidate, candidates, model, null);
    }

    public ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates) {
        this(reply, candidate, candidates, null);
    }
}
