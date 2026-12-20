ALTER TABLE chat_messages DROP CONSTRAINT chat_messages_responder_check,
  ADD CONSTRAINT chat_messages_responder_check CHECK (responder IN ('janovel', 'preview', 'codex'));

CREATE TABLE device_connections (
  authorization_id varchar(100) PRIMARY KEY REFERENCES oauth2_authorization (id) ON DELETE CASCADE,
  user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  agent varchar(20) NOT NULL CHECK (agent IN ('codex')),
  connected_at timestamptz NOT NULL DEFAULT now(),
  last_polled_at timestamptz,
  UNIQUE (user_id, agent)
);

CREATE TABLE device_requests (
  id uuid PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  agent varchar(20) NOT NULL CHECK (agent IN ('codex')),
  payload text NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'answered', 'failed')),
  claimed_by varchar(100) REFERENCES oauth2_authorization (id) ON DELETE CASCADE,
  answer text,
  expires_at timestamptz NOT NULL,
  UNIQUE (user_id, agent)
);
CREATE INDEX device_requests_expiry_idx ON device_requests (expires_at);
CREATE UNIQUE INDEX device_user_code_idx ON oauth2_authorization(user_code_value) WHERE user_code_value IS NOT NULL;
