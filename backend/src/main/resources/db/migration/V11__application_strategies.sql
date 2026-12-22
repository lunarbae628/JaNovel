-- 공개 조사와 분리한다. 같은 조사에 합류한 계정도 지원 건마다 독립적으로 처리한다.
CREATE TABLE application_strategies (
    application_id bigint PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    insight_id bigint NOT NULL REFERENCES posting_insights(id) ON DELETE CASCADE,
    state varchar(10) NOT NULL CHECK (state IN ('queued', 'running', 'done', 'failed')),
    lease_until timestamptz,
    insight_time timestamptz,
    experience_key text,
    payload jsonb,
    updated_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (application_id, user_id) REFERENCES applications (id, user_id)
);
CREATE INDEX application_strategies_pending_idx ON application_strategies (updated_at)
    WHERE state IN ('queued', 'running');
CREATE INDEX application_strategies_insight_idx ON application_strategies (insight_id);
