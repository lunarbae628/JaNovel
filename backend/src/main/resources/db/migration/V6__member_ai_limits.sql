-- 기존 지정은 요금제를 그대로 따른다. 개인 설정의 NULL은 상속, -1은 무제한이다.
ALTER TABLE user_ai_plans
    ADD COLUMN monthly_limit integer CHECK (monthly_limit >= -1),
    ADD COLUMN monthly_draft_limit integer CHECK (monthly_draft_limit >= -1),
    ADD COLUMN daily_limit integer CHECK (daily_limit >= -1),
    ADD COLUMN daily_draft_limit integer CHECK (daily_draft_limit >= -1),
    ADD COLUMN daily_chat_limit integer CHECK (daily_chat_limit >= -1),
    ADD COLUMN daily_experience_limit integer CHECK (daily_experience_limit >= -1),
    ADD COLUMN changed_by bigint REFERENCES users(id) ON DELETE SET NULL;
