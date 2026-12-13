# 개인 환경의 백업과 재해 복구

운영 데이터를 넣기 전에 `infra/backup/test.sh`로 연습한다. 임시 내부 네트워크에서 PostgreSQL 17, 원본과 백업용 MinIO, 실제 restic을 실행한다. V1과 가상 Flyway 이력을 사용한다. 운영 R2 권한과 비용은 별도로 검증한다.

## 준비

백업 관리자만 Compose 명령을 실행한다. 앱과 배포 계정에는 백업 디렉터리, Docker 소켓, DB 백업 역할과 외부 저장소 권한을 주지 않는다. 호스트 관리자 권한이 탈취되면 온라인 사본도 잃을 수 있다. 공개 전에는 호스트 자격으로 삭제할 수 없는 독립 보존 사본과 복구를 확인한다. 객체 잠금은 독립 사본에만 적용한다.

- `infra/secrets/reader.env`에 읽기 전용 PostgreSQL 연결값을 둔다. `infra/backup-status`는 컨테이너 UID 1000이 쓸 수 있게 만든다. `state/release` 한 줄에 활성 이미지 참조를 두고 읽기 전용으로 연결한다.
- 백업 관리자만 읽는 `infra/secrets/backup.env`에 아래 값을 저장한다. 운영 키와 겹치지 않게 한다. 각 값은 따옴표 없이 한 줄로 쓴다.
- `SOURCE_ENDPOINT`, `SOURCE_BUCKET`, `SOURCE_ACCESS_KEY`, `SOURCE_SECRET_KEY`에는 운영 R2 HTTPS 주소, 비공개 버킷, 해당 버킷 읽기 전용 키 쌍을 쓴다.
- `RESTIC_REPOSITORY=s3:https://별도계정주소/백업버킷/janovel`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`에는 별도 계정의 전용 비공개 백업 저장소와 해당 키 쌍, 리전을 쓴다. `RESTIC_PASSWORD`는 긴 난수로 만들고 암호와 복구 계정, MFA 복구 수단을 호스트 밖에 보관한다.
- `BACKUP_MONITOR_URL`에 외부 HTTPS 알림 수신 주소를 설정한다. 미설정 시 로컬 로그만 남는다. 수신기는 JSON의 `status=failed`를 즉시 알리고, 가장 최근에 받은 정상본의 `source_epoch`에서 지난 시간을 독립적으로 계산한다. 48분부터 경고하고 60분을 넘기거나 최초 신호가 없으면 장애로 처리한다. 호스트 전원을 꺼도 누락을 감지하는지 확인한다.

## 실행과 보존

`infra/`에서 운영 DB를 준비한 뒤 실행한다. 초기화는 처음 한 번만 수행한다.

```sh
backup_compose() { docker compose -f compose.yaml -f backup/compose.yaml "$@"; }
backup_compose build backup
backup_compose run --rm --no-deps backup init
backup_compose run --rm --no-deps backup once
backup_compose run --rm --no-deps backup list
backup_compose up -d --no-deps backup
backup_compose run --rm --no-deps backup retention
```

첫 실행부터 원본 버킷과 객체 읽기 권한을 확인한다. 정상 사본의 원본 시각, DB 클러스터와 데이터베이스 식별자, 버킷, 저장소 주소 해시와 이미지 참조를 기록한다. 30분마다 시작하고 실패하면 5분 뒤 다시 시도한다. 매번 외부에서 전부 복원해 대조하므로 통신 비용과 메모리를 확인한다. 2GiB 임시 메모리에는 원본과 검증 사본이 모두 들어가야 한다. 호스트 스왑도 암호화한다. 캐시가 손상되면 작업을 멈추고 전용 `backup_cache`만 비운 뒤 재시도한다. 재구성할 때 원본을 이전 정상본과 대조한다. 검증 완료 후에만 `backup-status/backup.ok`에 원본 기준 Unix 초를 기록한다.

`retention`은 최근 48시간 전부와 일별 30개를 보존할 때의 삭제 예정 목록만 출력한다. 정상본의 실제 복원과 목록을 확인한 뒤 별도 관리 세션에서 같은 저장소에 `restic forget --tag verified --group-by host --keep-within 48h --keep-daily 30`을 실행하고 `restic prune`을 수행한다. 실패 중에는 삭제하지 않는다. `candidate` 잔여본은 개별 확인 후 해당 ID만 정리한다. 운영 버킷에는 이 정책을 적용하지 않는다.

매주 별도 장치에 암호화 저장소를 만들고 `restic copy`로 검증된 ID를 복사한다. 별도 암호로 열어 복원 확인 후 분리한다. 네 주를 순환하고 분기마다 장치만으로 리허설한다. 온라인 사본을 모두 잃으면 최대 7일치가 유실될 수 있다. 비용은 외부 저장량, 요청 수, 검증 다운로드, 대체 VM을 각각 계산한다.

## 격리 복구

1. 앱 장애는 직전 릴리스 복귀부터 검토한다. 특정 계정 문제는 별도 환경에서 선별한다. 전체 장애는 쓰기와 예약 삭제를 중지하고 증거를 보존한다.
2. 원본 DB와 운영 버킷에 접근할 수 없고 외부 AI 요청이 차단된 환경에 같은 메이저 버전의 빈 PostgreSQL과 새 비공개 버킷을 준비한다. 백업 이미지와 전용 네트워크를 준비한다.
3. 복구 전용 파일에는 restic 및 AWS 백업 설정, 새 DB의 `PGHOST`, `PGUSER`(스키마 소유자), `PGDATABASE`, `PGPASSWORD`와 새 버킷의 `TARGET_ENDPOINT`, `TARGET_BUCKET`, `TARGET_ACCESS_KEY`, `TARGET_SECRET_KEY`만 둔다. `SOURCE_` 값은 넣지 않는다. 외장 사본은 별도 장치를 마운트하고 저장소 경로와 암호를 해당 사본에 맞춘다.
4. 아래 명령에서 네트워크, 파일, 이미지와 `list`가 출력한 전체 ID를 지정한다. 도중 실패하면 그 환경을 격리하고 새 대상에서 다시 시작한다.

```sh
drill_backup() {
  docker run --rm --read-only --tmpfs /tmp:size=2g --network "$DRILL_NETWORK" \
    --env-file "$RECOVERY_ENV" "$BACKUP_IMAGE" "$@"
}
drill_backup list
drill_backup restore "$SNAPSHOT_ID"
```

5. DB 복원 시 제약조건을 적용하고 이력, 시퀀스, 참조, 소유자, 객체 해시를 확인한다. 출력된 미완료 업로드와 삭제 대기를 점검한다. 재해 복구는 웹 갱신 토큰과 MCP 인가를 폐기한다. 세션과 대기 승인, 공고 추출 작업, 요청 제한과 작업 잠금 테이블이 있으면 비운다. JWT 서명 키를 새로 발급하고 재로그인과 MCP 재연결을 안내한다. 정상 배포와 무손실 이전에는 이 절차를 사용하지 않는다.
6. 복구 대상 밖에 별도로 남긴 계정과 파일 등 삭제 기록을 다시 적용하고 확인 전에는 서비스를 열지 않는다. 자동 삭제 기록 수집과 재적용은 별도 제품 작업이다. 보존 기간을 사용자에게 미리 알린다. 매월과 방식 변경 때 격리 환경에서 다른 계정의 접근 차단, 새 저장, 녹음 재생까지 확인한다. 손실 구간과 소요 시간, 누락 수를 기록한다.

7. 검증을 마친 복원 작업은 새 DB의 `janovel_verified_restore`에 복구 지점과 대상 버킷, 원래 이미지 참조를 남긴다. 삭제 기록 반영과 키 교체를 확인한 뒤 새 호스트의 `secrets/api.env`에 새 버킷을 설정하고 `./deploy.sh "$RESTORED_IMAGE" "$SNAPSHOT_ID"`로 기동한다. 빈 DB용 일반 명령은 사용자 데이터가 있는 환경에서 거부된다. 첫 기동은 점검 상태에서 멈춘다. 새 외부 백업을 검증한 뒤 같은 이미지와 복구 지점으로 다시 실행한다. 이전 복구 확인 표는 덤프에 포함하지 않는다.
