package com.janovel.domain.mcp.auth;

import java.util.Set;

public final class McpScopes {
    public static final String EXPERIENCES_IMPORT = "experiences.import";
    public static final String POSTINGS_ADD = "postings.add";
    public static final String SCHEDULE_ADD = "schedule.add";
    public static final String OFFLINE_ACCESS = "offline_access";
    public static final Set<String> WORK = Set.of(EXPERIENCES_IMPORT, POSTINGS_ADD, SCHEDULE_ADD);
    static final Set<String> ALL = Set.of(EXPERIENCES_IMPORT, POSTINGS_ADD, SCHEDULE_ADD, OFFLINE_ACCESS);

    private McpScopes() {}
}
