CREATE TABLE interview_resumes (
  application_id bigint PRIMARY KEY REFERENCES applications (id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) <= 40000),
  version bigint NOT NULL CHECK (version > 0)
);

ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_feature_check;
ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check
  CHECK (feature IN ('chat', 'draft', 'experience', 'posting', 'answerflow', 'insight', 'planner', 'interview'));
