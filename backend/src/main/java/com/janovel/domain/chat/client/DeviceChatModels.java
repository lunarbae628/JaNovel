package com.janovel.domain.chat.client;

import com.janovel.domain.device.relay.DeviceRelay;
import com.janovel.global.jobs.OperationLeases;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
@ConditionalOnProperty(name = "janovel.device.enabled", havingValue = "true")
public class DeviceChatModels {
    private final DeviceRelay relay;
    private final JsonMapper json;
    private final ChatReplyFormat format;

    public DeviceChatModels(DeviceRelay relay, JsonMapper json) {
        this.relay = relay;
        this.json = json;
        this.format = new ChatReplyFormat(json);
    }

    public OperationLeases.Lease acquireRequest(OperationLeases leases, String key) {
        return relay.acquireRequest(leases, key);
    }

    public ChatModel forAgent(String agent) {
        return new DeviceChatModel(agent, relay, json, format);
    }
}
