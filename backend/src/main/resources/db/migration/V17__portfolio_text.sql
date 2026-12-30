ALTER TABLE application_portfolios
    ADD COLUMN body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 40000),
    ADD CONSTRAINT portfolio_body_requires_file CHECK (file_id IS NOT NULL OR body = '');
