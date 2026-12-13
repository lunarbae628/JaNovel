#!/bin/sh
set -eu
cd "$(dirname "$0")"
name="janovel-drill-$$"
release=$(mktemp)
echo janovel:trial > "$release"
chmod 444 "$release"
cleanup() {
    rm -f "$release"
    docker rm -f -v "$name-db" "$name-source" "$name-repo" >/dev/null 2>&1 || :
    docker network rm "$name" >/dev/null 2>&1 || :
    docker image rm "$name" >/dev/null 2>&1 || :
}
docker network create --internal "$name" >/dev/null
trap cleanup EXIT
docker build -q -t "$name" .
docker run -d --name "$name-db" --network "$name" --network-alias postgres \
    -e POSTGRES_DB=janovel -e POSTGRES_PASSWORD=synthetic -e MIGRATION_PASSWORD=owner \
    -e APP_PASSWORD=api -e BACKUP_PASSWORD=reader \
    -v "$PWD/../db/10-roles.sh:/docker-entrypoint-initdb.d/10-roles.sh:ro" \
    postgres:17-bookworm >/dev/null
for server in source repo; do
    docker run -d --name "$name-$server" --network "$name" --network-alias "$server" \
        -e MINIO_ROOT_USER="$server" -e MINIO_ROOT_PASSWORD=synthetic \
        --tmpfs /data:rw,uid=65532,gid=65532,size=512m chainguard/minio@sha256:8f5871e8b468f4495c6c25abd7823e8b41dd8e74eb3c6befc0447a22bcb24ad5 server /data >/dev/null
done
docker run --rm --network "$name" --read-only --tmpfs /tmp:size=64m --tmpfs /status:uid=1000 --tmpfs /cache:uid=1000 \
    -v "$release:/state/release:ro" \
    -v "$PWD/test_backup.py:/tmp/test_backup.py:ro" \
    -v "$PWD/../../backend/src/main/resources/db/migration/V1__initial_schema.sql:/schema.sql:ro" \
    -e PGHOST=postgres -e PGUSER=janovel_backup -e PGDATABASE=janovel -e PGPASSWORD=reader \
    -e SOURCE_ENDPOINT=http://source:9000 -e SOURCE_BUCKET=live -e SOURCE_ACCESS_KEY=source -e SOURCE_SECRET_KEY=synthetic \
    -e RESTIC_REPOSITORY=s3:http://repo:9000/snapshots -e RESTIC_PASSWORD=only-for-this-drill \
    -e AWS_ACCESS_KEY_ID=repo -e AWS_SECRET_ACCESS_KEY=synthetic -e AWS_DEFAULT_REGION=us-east-1 \
    -e PYTHONPATH=/app --entrypoint python3 "$name" -u /tmp/test_backup.py
