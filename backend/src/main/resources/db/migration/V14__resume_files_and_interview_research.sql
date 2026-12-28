CREATE TABLE default_resumes (
    user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    body text NOT NULL CHECK (char_length(body) <= 40000),
    version bigint NOT NULL CHECK (version > 0),
    file_id uuid REFERENCES stored_files(id),
    file_name varchar(255)
);
ALTER TABLE interview_resumes ADD COLUMN file_id uuid REFERENCES stored_files(id),
                               ADD COLUMN file_name varchar(255);

-- 지원 건은 기본 파일을 지정할 당시의 불변 객체와 본문을 참조한다.
CREATE INDEX interview_resumes_file ON interview_resumes(file_id) WHERE file_id IS NOT NULL;
CREATE INDEX default_resumes_file ON default_resumes(file_id) WHERE file_id IS NOT NULL;

CREATE TABLE interview_research (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    company text NOT NULL,
    role text NOT NULL,
    findings jsonb NOT NULL,
    researched_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, company, role)
);

-- 요청을 받은 서버와 취소를 받은 서버가 달라도 같은 요청을 식별한다.
CREATE TABLE interview_cancellations (
    application_id bigint NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (application_id, request_id)
);
