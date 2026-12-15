"""격리 환경에서 동일 브라우저의 승인·쓰기·녹음이 다른 프로세스로 이어지는지 검사한다."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from urllib.parse import urlsplit, parse_qs, urlencode

if not os.environ["COMPOSE_PROJECT_NAME"].startswith("janovelverify"):
    sys.exit("격리 시험 환경이 필요합니다.")
CURL = "curlimages/curl:8.17.0"
ORIGIN = "https://janovel.o-r.kr"


def command(*argv):
    return subprocess.check_output(argv).decode().strip()


def sql(query):
    return command("docker", "compose", "exec", "-T", "postgres", "psql", "-v", "ON_ERROR_STOP=1",
                   "-U", "postgres", "-d", "janovel", "-Atqc", query)


def api(path, expected, *args, browser=True):
    proxy = command("docker", "compose", "ps", "-q", "proxy")
    origin = ["-H", "Origin: " + ORIGIN] if browser else []
    data = command("docker", "run", "--rm", "--network", "container:" + proxy,
                   CURL, "-sS", "--max-time", "10", "-H", "Host: api.janovel.o-r.kr",
                   *origin, "-D", "-", "-w", "\n%{http_code}",
                   "http://127.0.0.1:8080" + path, *args)
    text, code = data.rsplit("\n", 1)
    if int(code) not in expected:
        sys.exit(f"{path.partition('?')[0]} 응답 {code}")
    headers, _, body = text.replace("\r", "").partition("\n\n")
    values = {k.lower(): v.strip() for k, _, v in (line.partition(":") for line in headers.splitlines())}
    return values, json.loads(body) if body.startswith(("{", "[")) else {}


def check_mcp(auth):
    issuer = "https://api.janovel.o-r.kr"
    metadata = "/.well-known/oauth-protected-resource/mcp"
    headers, _ = api("/mcp", [401], "-X", "POST", browser=False)
    assert headers["www-authenticate"] == f'Bearer resource_metadata="{issuer}{metadata}"'
    headers, resource = api(metadata, [200])
    assert headers.get("access-control-allow-origin") == ORIGIN
    assert resource["resource"] == issuer + "/mcp" and resource["authorization_servers"] == [issuer]
    _, server = api("/.well-known/oauth-authorization-server", [200], browser=False)
    assert server["issuer"] == issuer
    assert server["authorization_response_iss_parameter_supported"] is True
    for name, route in (("registration", "register"), ("authorization", "authorize"), ("token", "token")):
        assert server[name + "_endpoint"] == issuer + "/oauth2/" + route

    callback = "https://chatgpt.com/connector_platform_oauth_redirect"
    payload = ["-H", "Content-Type: application/json", "-d"]
    _, registration = api("/oauth2/register", [201], *payload, json.dumps(dict(
        redirect_uris=[callback], token_endpoint_auth_method="none",
        grant_types=["authorization_code", "refresh_token"])), browser=False)
    client = registration["client_id"]
    api("/api/mcp/clients/" + client, [200], *auth)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = secrets.token_urlsafe()
    request = dict(client_id=client, redirect_uri=callback, response_type="code", resource=resource["resource"],
        state=state, code_challenge=challenge, code_challenge_method="S256", scope="postings.add offline_access")
    headers, _ = api("/oauth2/authorize?" + urlencode(dict(request, scope="other")), [302, 303], browser=False)
    assert headers["location"].startswith(callback + "?")
    error = parse_qs(urlsplit(headers["location"]).query)
    assert error["error"] == ["invalid_scope"] and error["iss"] == [issuer] and error["state"] == [state]
    path = "/oauth2/authorize?" + urlencode(request)
    headers, _ = api(path, [302, 303], browser=False)
    assert headers["location"].startswith(ORIGIN + "/connect?continue=")
    assert parse_qs(urlsplit(headers["location"]).query)["continue"] == [issuer + path]
    headers, approval = api("/api/mcp/approvals", [200], *auth, *payload, json.dumps(dict(
        authorizeUrl=issuer + path, scopes=["postings.add"])))
    cookie = headers["set-cookie"].split(";", 1)[0]
    assert cookie.startswith("__Host-janovel_mcp=")
    assert approval["authorizeUrl"].startswith(issuer + "/oauth2/authorize?")
    headers, _ = api(approval["authorizeUrl"][len(issuer):], [302, 303], "-b", cookie, browser=False)
    assert headers["location"].startswith(callback + "?")
    params = parse_qs(urlsplit(headers["location"]).query)
    assert params["state"] == [state] and params["iss"] == [issuer]
    _, tokens = api("/oauth2/token", [200], "-d", urlencode(dict(grant_type="authorization_code",
        code=params["code"][0], client_id=client, redirect_uri=callback, code_verifier=verifier,
        resource=resource["resource"])), browser=False)
    _, tokens = api("/oauth2/token", [200], "-d", urlencode(dict(grant_type="refresh_token",
        client_id=client, refresh_token=tokens["refresh_token"])), browser=False)
    tools = ["-H", "Authorization: Bearer " + tokens["access_token"], "-H", "Accept: application/json, text/event-stream",
             *payload, '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}']
    _, reply = api("/mcp", [200], *tools, browser=False)
    assert reply.get("jsonrpc") == "2.0" and reply.get("id") == 1, "tools/list 응답 식별자 불일치"
    assert "error" not in reply, "tools/list JSON-RPC 오류"
    assert any(tool["name"] == "add_posting" for tool in reply["result"]["tools"]), "공고 등록 도구 누락"
    api("/api/mcp/connections", [401])
    _, connections = api("/api/mcp/connections", [200], *auth)
    assert any(c["clientId"] == client and c["scopes"] == ["postings.add"] for c in connections)
    api("/api/mcp/connections/" + client, [204], *auth, "-X", "DELETE")
    api("/mcp", [401], *tools, browser=False)
    print("MCP 설정 조회, ChatGPT 콜백 등록, 승인, 토큰 갱신, 도구 목록 요청과 연결 해제 통과")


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
    headers, _ = api(record, [204], *auth, "-X", "PUT", "-H", "If-Match: 0",
                     "-F", "audio=synthetic;filename=a.webm;type=audio/webm")
    _, link = api(record, [200], *auth)
    assert headers.get("etag") == f'"{link["version"]}"'
    assert urlsplit(link["url"]).hostname == "storage.test"
    assert command("docker", "run", "--rm", "--network", os.environ["COMPOSE_PROJECT_NAME"] + "_app",
                   "-v", str(Path("certs/public.crt").resolve()) + ":/cert.pem:ro",
                   CURL, "-fsS", "--cacert", "/cert.pem", link["url"]) == "synthetic"
    print("슬롯 전환 뒤 Google 취소 콜백 1회 소비, 기존 JWT 저장과 버전 헤더, 녹음 서명 조회 통과")
    check_mcp(auth)
