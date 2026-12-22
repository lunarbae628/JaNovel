-- 새 조사에 연결할 예약과 마지막 전략의 출처를 구분한다.
ALTER TABLE application_strategies
    ADD COLUMN result_insight_id bigint REFERENCES posting_insights(id) ON DELETE SET NULL,
    ADD COLUMN wait_for_survey boolean NOT NULL DEFAULT false;

UPDATE application_strategies SET result_insight_id = insight_id WHERE payload IS NOT NULL;
UPDATE application_strategies s SET wait_for_survey = true
FROM posting_insights i WHERE s.insight_id = i.id AND s.state = 'queued' AND i.job_state <> 'idle';
CREATE INDEX application_strategies_result_idx ON application_strategies (result_insight_id);
