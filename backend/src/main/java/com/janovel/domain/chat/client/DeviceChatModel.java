package com.janovel.domain.chat.client;

import com.janovel.domain.chat.exception.ChatErrorCode;
import com.janovel.domain.device.relay.DeviceRelay;
import com.janovel.global.exception.CustomException;
import java.util.List;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

record DeviceChatModel(String responder, DeviceRelay relay, JsonMapper json, ChatReplyFormat format) implements ChatModel {
    @Override
    public ModelReply reply(ChatPrompt prompt) {
        record Payload(String kind, String action, String rules, JsonNode schema,
                       JsonNode materials, List<Turn> history, String request) {}
        var payload = new Payload(prompt.kind(), prompt.action(), ChatTaskRules.deviceRules(prompt),
                format.schema(ChatReplyFormat.shape(prompt)), json.readTree(prompt.materials()), prompt.history(), prompt.request());
        var answer = relay.ask(prompt.userId(), responder, json.writeValueAsString(payload));
        if (answer.failed()) return new ModelReply(answer.body(), "", List.of(), null, null, false, true);
        try {
            return format.read(json.readTree(answer.body()), prompt, null);
        } catch (JacksonException exception) {
            throw new CustomException(ChatErrorCode.WRITING_CHAT_FAILED);
        }
    }
}
