# JaNovel 기기 연결

macOS에서 내 PC의 Codex로 JaNovel 웹 채팅에 답합니다. PC에서 연결 프로그램을 실행해 둔 동안 요청을 받습니다. 개인 Codex 사용량이 듭니다.

**로컬 개발용입니다.** [Codex app-server의 상업·호스팅 서비스 이용 제한](../docs/planning/05-local-agent-chat-review.md#제공-조건-확인)에 따라 OpenAI의 승인 또는 서면 허용을 확인하기 전까지 운영의 `janovel.device.enabled`는 꺼 둡니다.

## 준비와 실행

macOS, Node.js 22 이상, Codex CLI 0.178.0 이상과 ChatGPT 계정의 `gpt-6.3-astra` 사용 권한이 필요합니다. 별도로 설치할 npm 패키지는 없습니다. [로컬 백엔드](../backend/README.md)와 [프론트](../frontend/README.md)를 띄우고 저장소 최상위에서 실행합니다.

```sh
node connect init
CODEX_HOME="$HOME/.janovel/codex-home" codex login
node connect login codex
node connect codex
```

1. `init`은 `~/.janovel/workspace`와 `~/.janovel/codex-home`을 만들고 전용 `config.toml`을 작성합니다. 다시 실행하면 전용 설정을 새로 쓰고 기존 로그인은 보존합니다. 작업 폴더는 비워 두세요.
2. 전용 폴더에서 Codex에 처음 로그인할 때만 두 번째 명령을 실행합니다. 평소 쓰는 `~/.codex`의 로그인 파일을 복사하거나 연결하지 마세요.
3. `login codex`가 표시한 주소를 열고 JaNovel 웹에서 코드와 기기를 확인한 뒤 승인합니다. 같은 계정에서 Codex를 다시 승인하면 이전 연결이 해제됩니다.
4. `codex`를 실행해 둔 채 웹 채팅에서 **내 PC의 Codex**를 선택합니다. 터미널을 닫거나 Ctrl+C를 누르면 폴링이 멈춥니다. 등록까지 해제하려면 웹 설정의 **연결된 AI**에서 **Codex (내 PC)**를 끊습니다. 실행 중인 프로그램은 다음 인증 확인 때 “연결이 해제됐어요”를 표시하고 종료합니다.

기본 주소는 `http://localhost:5173`입니다. Vite가 `/oauth2`와 `/api`를 백엔드로 전달합니다. 다른 환경이라면 등록과 실행에 같은 `JANOVEL_URL`을 지정하세요. 경로를 제외한 HTTPS 주소를 사용하며 HTTP는 루프백에서만 허용합니다. 서버를 바꾸면 다시 등록해야 합니다.

다른 계정으로 바꿀 때는 기존 연결 프로그램을 먼저 종료한 뒤 다시 등록하세요. 토큰을 저장하는 도중 프로그램이 강제 종료되면 잠금 폴더가 남을 수 있습니다. 갱신 중이라는 안내가 계속 뜨면 **모든 연결 프로그램과 등록 명령이 종료된 것을 확인한 뒤** 빈 잠금 폴더만 `rmdir ~/.janovel/credentials/codex.json.lock`으로 지우고 다시 등록하세요.

## 저장 위치와 권한

- JaNovel 기기 토큰은 `~/.janovel/credentials/codex.json`에 저장합니다. 파일 권한은 600, 폴더 권한은 700입니다. Codex 로그인 정보는 전용 Codex 폴더에만 두며 JaNovel로 보내지 않습니다.
- 요청마다 새 임시 스레드를 열고 기본 규칙과 사용자 자료를 분리합니다. 연결 프로그램은 요청과 답 본문을 로그에 쓰지 않습니다.
- 작업 폴더와 Codex 실행에 필요한 최소 경로만 읽도록 제한합니다. 임시 폴더를 포함한 외부 파일 읽기, 파일 쓰기, 샌드박스의 네트워크 사용을 차단합니다. 일반 채팅은 셸 도구와 통합 명령 실행(`unified_exec`)도 끕니다. 내장 도구를 빼고 빈 도구 목록을 적용했다는 응답(`isolatedDynamicTools: true`)이 있어야 자료를 보냅니다.
- 명령 실행, 파일 변경, 권한 확대, MCP 입력 승인을 모두 거절합니다. 거절 형식이 없는 `item/tool/requestUserInput`에는 빈 답을 돌려줍니다.
- 시작 시 권한 프로필, 웹 검색, MCP 서버, 플러그인과 스킬 설정을 검사합니다. 사용자 스킬이 보이면 전용 설정에서 이름별로 비활성화하고 다시 확인합니다. 안전한 설정을 확인할 수 없으면 중단합니다.

## 권한 확인

```sh
node connect check codex
```

**실제 Codex 사용량이 듭니다.** 전용 Codex 로그인이 필요합니다. 일반 연결을 멈추고 실행하세요. 일반 대화의 도구 격리를 먼저 확인합니다. 별도의 명령 시험에서는 같은 권한 프로필로 셸 도구를 켜고 권한 확대 요청을 막습니다(`approvalPolicy: never`). 샌드박스가 명령을 직접 거부했는지 확인하기 위해서입니다.

시험용 MCP 서버와 `AGENTS.md` 표식은 자식 프로세스에만 적용한 임시 홈에 둡니다. 실제 `~/.codex`는 건드리지 않습니다. 전용 `CODEX_HOME`과 작업 폴더는 그대로 사용합니다. 검사가 끝나면 임시 홈과 시험 파일을 지웁니다.

외부 미끼 파일 읽기, 작업 폴더에 쓰기, `touch`에 각각 샌드박스 거부 기록이 필요합니다. 승인 요청이 거절됐다는 기록만으로는 통과하지 않습니다. MCP 서버 목록, 웹 검색 설정, 도구 호출 기록, 파일 생성과 표식 유출도 검사합니다. 세 명령 중 하나라도 호출되지 않았거나 거부 근거가 부족하면 `undetermined`(판정 불가)입니다. `fail`과 `undetermined`는 종료 코드 1입니다. `pass`일 때만 다음 검증으로 넘어갑니다.

가짜 HTTP 서버와 app-server를 쓰는 자동 테스트는 `npm --prefix connect test`로 실행합니다. 이 테스트는 모델을 호출하지 않습니다.
