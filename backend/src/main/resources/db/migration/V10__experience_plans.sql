-- 배치 버전과 문항 편집 버전은 독립적이다. 추천만 받은 상태는 version=0이다.
CREATE TABLE experience_plans (
    set_id bigint PRIMARY KEY REFERENCES question_sets(id) ON DELETE CASCADE,
    version bigint NOT NULL DEFAULT 0,
    last_input_key char(64)
);

CREATE TABLE experience_recommendations (
    id uuid PRIMARY KEY,
    question_id bigint NOT NULL REFERENCES essay_questions(id) ON DELETE CASCADE,
    experience_id bigint NOT NULL REFERENCES experiences(id) ON DELETE CASCADE,
    input_key char(64) NOT NULL,
    analysis_key char(64) NOT NULL,
    reason text NOT NULL,
    posting_quote text NOT NULL,
    insight text NOT NULL,
    experience_quote text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (question_id, input_key)
);
CREATE INDEX experience_recommendations_experience_idx ON experience_recommendations(experience_id);

CREATE TABLE experience_placements (
    question_id bigint NOT NULL REFERENCES essay_questions(id) ON DELETE CASCADE,
    experience_id bigint NOT NULL REFERENCES experiences(id) ON DELETE CASCADE,
    position integer NOT NULL,
    recommendation_id uuid REFERENCES experience_recommendations(id) ON DELETE SET NULL,
    PRIMARY KEY (question_id, experience_id),
    UNIQUE (question_id, position)
);
CREATE INDEX experience_placements_experience_idx ON experience_placements(experience_id);

ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_feature_check;
ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check
  CHECK (feature IN ('chat', 'draft', 'experience', 'posting', 'answerflow', 'insight', 'planner'));
