package com.janovel.domain.chat.client;

import com.janovel.domain.chat.dto.ExperienceCandidate;
import java.util.List;

public record ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates) {}
