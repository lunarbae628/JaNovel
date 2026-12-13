"""최초 1회, 맥 터미널에서 운영 비밀값을 입력해 전용 디렉터리에 직접 설치한다."""
import argparse
import base64
import getpass
import json
import re
import secrets
import subprocess
import sys
from pathlib import Path


def validate(values, endpoint, bucket):
    for key, value in values.items():
        if not value or not value.isascii() or not value.isprintable() or any(c in value for c in " $'\"\\"):
            raise ValueError(f"{key} 값을 확인하세요")
    if not re.fullmatch(r"https://[a-f0-9]{32}(?:\.(?:eu|fedramp|us))?\.r2\.cloudflarestorage\.com", endpoint):
        raise ValueError("계정 단위 R2 S3 주소를 확인하세요")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", bucket):
        raise ValueError("버킷 이름을 확인하세요")


def backup_settings(*, reader, reader_secret, writer, writer_secret, target, bucket, password):
    validate(locals(), target, bucket)
    if reader == writer or len(password) < 32:
        raise ValueError("서로 다른 키와 32자리 이상 별도 복구 암호가 필요합니다.")
    return (f"SOURCE_ACCESS_KEY={reader}\nSOURCE_SECRET_KEY={reader_secret}\n"
            f"RESTIC_REPOSITORY=s3:{target}/{bucket}/janovel\nRESTIC_PASSWORD={password}\n"
            f"AWS_ACCESS_KEY_ID={writer}\nAWS_SECRET_ACCESS_KEY={writer_secret}\nAWS_DEFAULT_REGION=auto\n")


def build_secrets(*, email, google_id, google_secret, access, secret, endpoint, bucket):
    validate(locals(), endpoint, bucket)
    if not re.fullmatch(r"[^@,]+@[^@,]+", email):
        raise ValueError("이메일 형식을 확인하세요")
    private = subprocess.check_output(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt",
                                       "rsa_keygen_bits:3072"], stderr=subprocess.DEVNULL)
    key = base64.b64encode(subprocess.check_output(["openssl", "pkcs8", "-topk8", "-nocrypt",
                                                     "-outform", "DER"], input=private)).decode()
    admin, owner, user, reader = (secrets.token_hex(32) for _ in range(4))
    def env(**values):
        return "".join(f"{k}={v}\n" for k, v in values.items())
    return {
        "api.env": env(SPRING_DATASOURCE_USERNAME="janovel_api", SPRING_DATASOURCE_PASSWORD=user,
                       JANOVEL_ALLOWED_EMAIL=email, GOOGLE_CLIENT_ID=google_id,
                       GOOGLE_CLIENT_SECRET=google_secret, JANOVEL_AUTH_SIGNING_KEY=key,
                       JANOVEL_STORAGE_ENDPOINT=endpoint, JANOVEL_STORAGE_BUCKET=bucket,
                       JANOVEL_STORAGE_ACCESS_KEY=access, JANOVEL_STORAGE_SECRET_KEY=secret),
        "db.env": env(POSTGRES_PASSWORD=admin, MIGRATION_PASSWORD=owner, APP_PASSWORD=user,
                      BACKUP_PASSWORD=reader),
        "migration.env": env(SPRING_DATASOURCE_USERNAME="janovel_migration", SPRING_DATASOURCE_PASSWORD=owner),
        "reader.env": env(PGHOST="postgres", PGDATABASE="janovel", PGUSER="janovel_backup", PGPASSWORD=reader)
    }


# 비밀값을 원격 명령행이나 로그에 남기지 않고 기존 설정은 절대로 덮어쓰지 않는다.
INSTALL = r"""
import os, sys, json
from pathlib import Path
os.umask(0o077)
root = Path("/srv/janovel")
root.mkdir(exist_ok=True)
if root.is_symlink() or root.stat().st_uid != os.getuid():
    sys.exit("설치 경로 소유자를 확인하세요.")
target = root / "secrets"
data = json.load(sys.stdin)
if list(data) == ["backup.env"]:
    if target.is_symlink() or not (target / "api.env").is_file():
        sys.exit("운영 키를 먼저 설치하세요.")
    api = dict(line.split("=", 1) for line in (target / "api.env").read_text().splitlines())
    backup = dict(line.split("=", 1) for line in data["backup.env"].splitlines())
    endpoint = api["JANOVEL_STORAGE_ENDPOINT"]
    account = endpoint.split("//")[1].split(".")[0]
    if account in backup["RESTIC_REPOSITORY"] or api["JANOVEL_STORAGE_ACCESS_KEY"] in (
            backup["SOURCE_ACCESS_KEY"], backup["AWS_ACCESS_KEY_ID"]):
        sys.exit("운영과 다른 계정에 백업하고 세 키를 분리하세요.")
    with (target / "backup.env").open("x") as out:
        out.write("SOURCE_ENDPOINT=" + endpoint + "\nSOURCE_BUCKET=" + api["JANOVEL_STORAGE_BUCKET"] + "\n")
        out.write(data["backup.env"])
    sys.exit(0)
if sorted(data) != ["api.env", "db.env", "migration.env", "reader.env"]:
    sys.exit("잘못된 파일 목록")
target.mkdir()
for name, value in data.items():
    with (target / name).open("x") as out:
        out.write(value)
"""


def main():
    import shlex
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host", choices=("homeserver", "homeserver_from_cafe"))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--reuse-google", action="store_true", help="backend/.env의 Google 키 두 개만 재사용")
    mode.add_argument("--backup", action="store_true", help="별도 계정 R2 백업 설정만 설치")
    args = parser.parse_args()
    if not sys.stdin.isatty():
        sys.exit("본인 터미널에서 실행하세요.")
    google = {}
    if args.reuse_google:
        for line in (Path(__file__).resolve().parents[1] / "backend/.env").read_text().splitlines():
            name, _, value = line.partition("=")
            if name in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"):
                google[name] = value.strip().strip("\"'")
    def ask(name):
        return getpass.getpass(name + " (입력 숨김): ").strip()
    if args.backup:
        files = {"backup.env": backup_settings(
            reader=ask("운영 버킷 읽기 전용 키 ID"), reader_secret=ask("운영 버킷 읽기 전용 시크릿"),
            target=ask("별도 계정 R2 S3 Endpoint").rstrip("/"), bucket=ask("백업 버킷 이름"),
            writer=ask("백업 버킷 쓰기 키 ID"), writer_secret=ask("백업 버킷 쓰기 시크릿"),
            password=ask("호스트 밖에 보관한 복구용 난수 암호(영문·숫자 32자리 이상)"))}
    else:
        files = build_secrets(
            email=ask("로그인을 허용할 Google 이메일"),
            google_id=google.get("GOOGLE_CLIENT_ID") or ask("Google Client ID"),
            google_secret=google.get("GOOGLE_CLIENT_SECRET") or ask("Google Client Secret"),
            access=ask("R2 Access Key ID"), secret=ask("R2 Secret Access Key"),
            endpoint=ask("R2 S3 Endpoint (https:// 포함, 버킷 이름 제외)").rstrip("/"),
            bucket="janovel-prod")
    subprocess.run(["ssh", "-o", "StrictHostKeyChecking=yes", "-o", "ClearAllForwardings=yes",
                    args.host, "python3 -c " + shlex.quote(INSTALL)], input=json.dumps(files).encode(), check=True)
    print("서버 전용 설정 저장 완료.")


if __name__ == "__main__":
    main()
