#!/bin/sh
set -eu
# 공식 postgres 진입점에서 최초 빈 데이터 디렉터리에 한 번만 실행한다.
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
\getenv owner_password MIGRATION_PASSWORD
\getenv api_password APP_PASSWORD
\getenv backup_password BACKUP_PASSWORD
CREATE ROLE janovel_migration LOGIN PASSWORD :'owner_password';
CREATE ROLE janovel_api LOGIN PASSWORD :'api_password';
CREATE ROLE janovel_backup LOGIN PASSWORD :'backup_password';
REVOKE ALL ON DATABASE janovel FROM PUBLIC;
GRANT CONNECT ON DATABASE janovel TO janovel_migration, janovel_api, janovel_backup;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO janovel_backup;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO janovel_migration;
GRANT USAGE ON SCHEMA public TO janovel_api, janovel_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE janovel_migration IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO janovel_api;
ALTER DEFAULT PRIVILEGES FOR ROLE janovel_migration IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO janovel_api;
ALTER DEFAULT PRIVILEGES FOR ROLE janovel_migration IN SCHEMA public
    GRANT SELECT ON TABLES TO janovel_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE janovel_migration IN SCHEMA public
    GRANT SELECT ON SEQUENCES TO janovel_backup;
SQL
