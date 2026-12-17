#!/usr/bin/env bash
# 배포 전용 SSH 키의 강제 명령. 클라이언트가 보낸 이미지 참조만 넘긴다.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
exec python3 -B auto_deploy.py "${SSH_ORIGINAL_COMMAND:-${1:-}}"
