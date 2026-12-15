-- 모델 응답을 기다리던 중 누군가 대화를 지웠는지 대화별로 확인한다.
ALTER TABLE users ADD COLUMN experience_chat_generation bigint NOT NULL DEFAULT 0;
ALTER TABLE essay_questions ADD COLUMN chat_generation bigint NOT NULL DEFAULT 0;
