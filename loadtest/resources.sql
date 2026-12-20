SELECT count(*) FILTER (WHERE state <> 'idle'), count(*) FILTER (WHERE state = 'idle')
FROM pg_stat_activity WHERE backend_type = 'client backend' AND application_name <> 'psql';

-- OperationLeases.claim과 같은 키로 중복 요청 방지용 실행권과 모델 자리를 구분한다.
SELECT count(*) AS leases, count(*) FILTER (WHERE lease_key IN (
    SELECT encode(sha256(convert_to(s || ':model:chat', 'UTF8')), 'hex')
    FROM generate_series(0, :'chat_slots'::int - 1) AS s
)) AS ai_slots
FROM operation_leases WHERE expires_at > now();
