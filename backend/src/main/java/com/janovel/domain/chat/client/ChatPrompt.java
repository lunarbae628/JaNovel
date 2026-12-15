package com.janovel.domain.chat.client;

import java.util.List;

public record ChatPrompt(long userId, String kind, String materials, String request, List<Turn> history,
                         String model, String action) {
    public ChatPrompt(long userId, String kind, String materials, String request, List<Turn> history, String model) {
        this(userId, kind, materials, request, history, model, null);
    }

    public ChatPrompt(long userId, String kind, String materials, String request, List<Turn> history) {
        this(userId, kind, materials, request, history, null);
    }
}
