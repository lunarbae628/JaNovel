-- 부하 시험 계정을 만든다. psql -v users=400 으로 계정 수를 정한다.
-- 실제 Google 로그인과 같은 users·oauth_accounts 행을 넣고, AI 개인 한도에 걸리지 않게 operator 요금제를 준다.
-- 리프레시 토큰 원문은 'loadtest-' + 34자리 번호(43자)이며, k6가 같은 규칙으로 만들어 액세스 토큰을 받는다.
\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE lt AS
SELECT i, 'loadtest-' || lpad(i::text, 34, '0') AS token
FROM generate_series(1, :users) AS i;

INSERT INTO users (name, email)
SELECT 'loadtest-' || i, 'loadtest-' || i || '@janovel.local' FROM lt
ON CONFLICT (email) DO NOTHING;

CREATE TEMP TABLE lt_user AS
SELECT lt.i, lt.token, u.id AS user_id
FROM lt JOIN users u ON u.email = 'loadtest-' || lt.i || '@janovel.local';

INSERT INTO oauth_accounts (user_id, provider, provider_user_id)
SELECT user_id, 'loadtest', 'lt-' || i FROM lt_user
ON CONFLICT DO NOTHING;

INSERT INTO user_ai_plans (user_id, plan)
SELECT user_id, 'operator' FROM lt_user
ON CONFLICT DO NOTHING;

INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
SELECT user_id, encode(sha256(convert_to(token, 'UTF8')), 'hex'), now() + interval '1 day'
FROM lt_user;

SELECT count(*) AS loadtest_users FROM lt_user;
COMMIT;
