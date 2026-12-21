-- 회차를 지정하지 않은 기존 질문은 등록 순서상 첫 면접에 한 번만 연결한다.
WITH first_round AS (
    SELECT DISTINCT ON (s.application_id) s.application_id, s.client_id
    FROM schedule_items s
    JOIN applications a ON a.id = s.application_id AND a.user_id = s.user_id
    WHERE s.type = '면접'
    ORDER BY s.application_id, s.id
), assigned AS (
    UPDATE interview_questions q SET round_id = r.client_id
    FROM first_round r
    WHERE q.application_id = r.application_id AND q.round_id IS NULL
    RETURNING q.application_id
)
UPDATE interview_preparations SET version = version + 1, updated_at = now()
WHERE application_id IN (SELECT application_id FROM assigned);
