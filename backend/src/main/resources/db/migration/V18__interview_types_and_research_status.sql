ALTER TABLE schedule_items ADD COLUMN interview_type varchar(10)
    CHECK (interview_type IS NULL OR (application_id IS NOT NULL AND type IS NOT DISTINCT FROM '면접'
        AND interview_type IN ('직무', '인성', '임원', '직무·인성')));

ALTER TABLE interview_research ADD COLUMN status varchar(10) NOT NULL DEFAULT 'ready'
    CHECK (status IN ('running', 'ready', 'failed'));
