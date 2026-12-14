package com.janovel.domain.chat.client;

import com.janovel.domain.chat.dto.ExperienceCandidate;
import java.util.List;

public record ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates, String model) {
    public ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates) {
        this(reply, candidate, candidates, null);
    }
}
