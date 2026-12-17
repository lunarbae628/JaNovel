#!/usr/bin/env bash
# root로 한 번 실행한다. 배포 전용 계정 janovel-deploy를 만들고, 그 계정이 할 수 있는 일을
# "/srv/janovel/auto-deploy.sh를 관리자 계정 권한으로 실행"하는 것 하나로 묶는다.
# 사용법: sudo bash deploy-user.sh <배포 공개키 파일> [관리자 계정]
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "sudo로 실행하세요." >&2; exit 1; }
pubkey=$(<"${1:?배포 공개키 파일을 지정하세요}")
owner=${2:-moonsung}
user=janovel-deploy
entry=/srv/janovel/auto-deploy.sh

[[ $pubkey =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9._-]+)?$ ]] || { echo "ed25519 공개키 한 줄이 아닙니다." >&2; exit 1; }
[[ -x $entry ]] || { echo "$entry가 없습니다." >&2; exit 1; }

# docker 그룹에 넣지 않는다. 비밀번호 로그인은 막고 키 로그인만 허용한다.
id "$user" >/dev/null 2>&1 || useradd --system --create-home --shell /bin/sh "$user"
usermod -p '*' "$user"
if id -nG "$user" | tr ' ' '\n' | grep -qx docker; then
  echo "$user가 docker 그룹에 있어 중단합니다." >&2; exit 1
fi

# 키 파일은 root 소유로 둬서 배포 계정이 스스로 바꿀 수 없게 한다.
home=$(getent passwd "$user" | cut -d: -f6)
install -d -m 755 -o root -g root "$home/.ssh"
printf 'command="sudo -n -u %s %s \\"$SSH_ORIGINAL_COMMAND\\"",restrict %s\n' "$owner" "$entry" "$pubkey" \
  > "$home/.ssh/authorized_keys.tmp"
chown root:root "$home/.ssh/authorized_keys.tmp"
chmod 644 "$home/.ssh/authorized_keys.tmp"
mv "$home/.ssh/authorized_keys.tmp" "$home/.ssh/authorized_keys"

rule=$(mktemp)
printf '%s ALL=(%s) NOPASSWD: %s\n' "$user" "$owner" "$entry" > "$rule"
visudo -cqf "$rule"
install -m 440 -o root -g root "$rule" /etc/sudoers.d/janovel-deploy
rm -f "$rule"
visudo -cq

echo "완료: $user → sudo -u $owner $entry"
