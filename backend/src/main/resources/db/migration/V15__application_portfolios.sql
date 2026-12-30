CREATE TABLE application_portfolios (
    application_id bigint PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
    version bigint NOT NULL CHECK (version > 0),
    url varchar(2048),
    file_id uuid REFERENCES stored_files(id),
    file_name varchar(255),
    CHECK ((file_id IS NULL) = (file_name IS NULL)),
    CHECK (url IS NULL OR file_id IS NULL)
);
CREATE INDEX application_portfolios_file ON application_portfolios(file_id) WHERE file_id IS NOT NULL;
