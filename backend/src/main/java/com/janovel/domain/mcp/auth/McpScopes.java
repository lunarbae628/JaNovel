package com.janovel.domain.mcp.auth;

import java.util.Set;

public final class McpScopes {
    public static final String EXPERIENCES_IMPORT = "experiences.import";
    public static final String POSTINGS_ADD = "postings.add";
    public static final String SCHEDULE_ADD = "schedule.add";
    public static final String SUBMISSIONS_READ = "submissions.read";
    public static final String INTERVIEW_QUESTIONS = "interview.questions";
    public static final String WRITING_MANAGE = "writing.manage";
    public static final String SUBMISSIONS_CHANGE = "submissions.change";
    public static final String INSIGHTS_WRITE = "insights.write";
    public static final String OFFLINE_ACCESS = "offline_access";
    public static final Set<String> WORK = Set.of(EXPERIENCES_IMPORT, POSTINGS_ADD, SCHEDULE_ADD,
            SUBMISSIONS_READ, INTERVIEW_QUESTIONS, WRITING_MANAGE, SUBMISSIONS_CHANGE, INSIGHTS_WRITE);
    static final Set<String> ALL = Set.of(EXPERIENCES_IMPORT, POSTINGS_ADD, SCHEDULE_ADD,
            SUBMISSIONS_READ, INTERVIEW_QUESTIONS, WRITING_MANAGE, SUBMISSIONS_CHANGE, INSIGHTS_WRITE, OFFLINE_ACCESS);

    private McpScopes() {}
}
