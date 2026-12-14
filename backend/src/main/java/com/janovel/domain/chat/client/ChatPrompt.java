package com.janovel.domain.chat.client;

import java.util.List;

public record ChatPrompt(long userId, String kind, String materials, String request, List<Turn> history) {}
