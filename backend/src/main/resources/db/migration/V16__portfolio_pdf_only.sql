-- 링크를 저장한 환경에서는 자료를 잃지 않도록 중단한다.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM application_portfolios WHERE url IS NOT NULL) THEN
        RAISE EXCEPTION 'Existing portfolio links must be preserved before removing the URL column';
    END IF;
END $$;

ALTER TABLE application_portfolios DROP COLUMN url;
