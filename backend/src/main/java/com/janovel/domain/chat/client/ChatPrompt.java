package com.janovel.domain.chat.client;

import java.util.List;

public record ChatPrompt(String kind, String materials, String request, List<Turn> history) {}
