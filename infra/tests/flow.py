"""격리 환경에서 동일 브라우저의 승인·쓰기·녹음이 다른 프로세스로 이어지는지 검사한다."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from urllib.parse import urlsplit, parse_qs

if not os.environ["COMPOSE_PROJECT_NAME"].startswith("janovelverify"):
    sys.exit("격리 시험 환경이 필요합니다.")
CURL = "curlimages/curl:8.17.0"
ORIGIN = "https://janovel.o-r.kr"


def command(*argv):
    return subprocess.check_output(argv).decode().strip()


def sql(query):
    return command("docker", "compose", "exec", "-T", "postgres", "psql", "-v", "ON_ERROR_STOP=1",
                   "-U", "postgres", "-d", "janovel", "-Atqc", query)


def api(path, expected, *args):
    proxy = command("docker", "compose", "ps", "-q", "proxy")
    data = command("docker", "run", "--rm", "--network", "container:" + proxy,
                   CURL, "-sS", "--max-time", "10", "-H", "Host: api.janovel.o-r.kr",
                   "-H", "Origin: " + ORIGIN, "-D", "-", "-w", "\n%{http_code}",
                   "http://127.0.0.1:8080" + path, *args)
    text, code = data.rsplit("\n", 1)
    if int(code) not in expected:
        sys.exit(f"{path.partition('?')[0]} 응답 {code}")
    headers, _, body = text.replace("\r", "").partition("\n\n")
    values = {k.lower(): v.strip() for k, _, v in (line.partition(":") for line in headers.splitlines())}
    return values, json.loads(body) if body.startswith(("{", "[")) else {}


if sys.argv[1] == "start":
    key = secrets.token_urlsafe(32)
    hashed = hashlib.sha256(key.encode()).hexdigest()
    sql(f"""WITH member AS (INSERT INTO users(name,email) VALUES ('fixture','tester@example.org') RETURNING id)
            INSERT INTO refresh_tokens(user_id,token_hash,expires_at)
            SELECT id,'{hashed}',now()+interval '10 minutes' FROM member""")
    _, session = api("/api/auth/refresh", [200], "-X", "POST", "-b", "janovel_refresh=" + key)
    token = session["accessToken"]
    _, app = api("/api/applications", [201], "-H", "Authorization: Bearer " + token, "-H",
                 "Content-Type: application/json", "-d", '{"company":"test","role":"dev"}')
    headers, _ = api("/oauth2/authorization/google", [302,303])
    cookie = headers["set-cookie"].split(";", 1)[0]
    assert cookie.startswith("__Host-janovel_login=")
    params = parse_qs(urlsplit(headers["location"]).query)
    assert params["redirect_uri"] == ["https://api.janovel.o-r.kr/login/oauth2/code/google"]
    assert sql("SELECT count(*) FROM janovel_oauth_pending") == "1"
    Path("fixture.json").write_text(json.dumps([app["id"], token, cookie, params["state"][0]]))
elif sys.argv[1] == "finish":
    app, token, cookie, state = json.loads(Path("fixture.json").read_text())
    from urllib.parse import urlencode
    api("/login/oauth2/code/google?" + urlencode(dict(state=state, error="access_denied")), [302,303], "-b", cookie)
    assert sql("SELECT count(*) FROM janovel_oauth_pending") == "0"
    auth = ["-H", "Authorization: Bearer " + token]
    url = f"/api/applications/{app}/interview"
    body = '{"source":"","questions":[{"id":"q-1","prompt":"test"}],"records":[]}'
    headers, _ = api(url, [200], *auth, "-X", "PUT", "-H", "If-Match: 0", "-H",
                     "Content-Type: application/json", "-d", body)
    assert headers.get("etag") and headers.get("access-control-allow-origin") == ORIGIN
    assert "etag" in headers.get("access-control-expose-headers", "").lower()
    record = url + "/questions/q-1/recording"
    api(record, [204], *auth, "-X", "PUT", "-F", "audio=synthetic;filename=a.webm;type=audio/webm")
    _, link = api(record, [200], *auth)
    assert urlsplit(link["url"]).hostname == "storage.test"
    assert command("docker", "run", "--rm", "--network", os.environ["COMPOSE_PROJECT_NAME"] + "_app",
                   "-v", str(Path("certs/public.crt").resolve()) + ":/cert.pem:ro",
                   CURL, "-fsS", "--cacert", "/cert.pem", link["url"]) == "synthetic"
    print("슬롯 전환 뒤 Google 취소 콜백 1회 소비, 기존 JWT 저장과 버전 헤더, 녹음 서명 조회 통과")
