-- 일정 삭제 후에도 회차별 질문과 녹음을 열 수 있도록 일정의 client_id를 보존한다.
ALTER TABLE interview_questions ADD COLUMN round_id varchar(100);
