package com.janovel.domain.chat.client;

public interface ChatModel {

    ModelReply reply(ChatPrompt prompt);

    default String responder() {
        return "janovel";
    }
}
