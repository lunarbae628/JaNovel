# 부하 시험

Mac에서 운영과 비슷하게 제한한 백엔드를 띄우고 k6로 사용자를 흉내 낸다. 실서비스와 실제 OpenAI, 외부 채용 사이트는 호출하지 않는다. 측정 결과는 [부하 시험 기록](../docs/planning/17-load-test.md)에 남긴다.

## 실행

Docker, Node, k6가 필요하다. 저장소 루트에서 실행한다. 사용자 1000명처럼 연결이 많으면 먼저 `ulimit -n 10240`을 실행한다.

```sh
(cd backend && ./gradlew bootJar)

# 글 쓰기와 AI 채팅 (janovel.js)
bash loadtest/run.sh                       # 50→100→200→400명, 단계마다 3분
STEPS=200,400,600,800,1000 AI_EVERY_SEC=0 bash loadtest/run.sh   # AI 없이
STEPS=5,10 RAMP_SEC=10 HOLD_SEC=20 AI_EVERY_SEC=15 FAKE_MIN_MS=1000 FAKE_MAX_MS=2000 bash loadtest/run.sh  # 1분 연습 후 30초 동안 사용자 감소

# 공고 가져오기 (posting.js)
bash loadtest/run.sh posting               # 분당 10→20→30→40→60건, 단계마다 3분
BROWSER_WORKERS=2 bash loadtest/run.sh posting
MODEL_SLOTS=4 bash loadtest/run.sh posting      # 공고 모델 자리 수 비교
RATES=6,12 RAMP_SEC=10 HOLD_SEC=40 MIX=34,33,33 POSTING_TEXT_MIN_MS=1000 POSTING_TEXT_MAX_MS=2000 \
  POSTING_IMAGE_MIN_MS=1000 POSTING_IMAGE_MAX_MS=2000 bash loadtest/run.sh posting   # 2분 연습
```

가짜 모델이 지정한 포트에서 직접 응답하는지 확인하고 PostgreSQL이 준비될 때까지 최대 60회 확인한다. 둘 중 하나라도 준비되지 않으면 백엔드를 시작하지 않는다. k6 실행이나 임계값 검사에 실패하면 해당 종료 코드를 반환한다. 실행이 끝나면 컨테이너와 DB를 지우고 결과를 `_workspace/loadtest/<시각>-<시나리오>/`에 남긴다.

| 파일 | 내용 |
| --- | --- |
| `k6.txt` | 단계별 요약. 글 쓰기는 저장·조회 p95와 `AI_BUSY` 수, 공고는 경로별 성공률·p95와 `BUSY`·`TIMEOUT` 수 |
| `summary.json` | k6 전체 지표 |
| `resources.csv` | 5초마다 API CPU·메모리·프로세스 수, DB CPU, DB 연결, 전체 실행권(`leases`), 그중 채팅 모델이 사용 중인 자리(`ai_slots`, 최대 16개), 가짜 모델의 채팅·공고 동시 처리 수 |
| `fake-openai-stats.json` | 가짜 모델의 종류별 최대 동시 처리 수와 전체 호출 수 |
| `api.log` | 백엔드 로그 |

실행 순서와 통계 분류는 저장소 루트에서 `node --test loadtest/run.test.mjs`로 확인한다.

## 구성

- **백엔드**: 운영 [Dockerfile](../backend/Dockerfile)로 만든 Playwright 이미지를 `local` 프로필로 띄운다. 메모리 2GB, 힙 50%, DB 연결 12개, 연결 대기 5초, 읽기 전용 루트와 `/tmp` tmpfs 768MB, Chromium seccomp 프로필, 운영 브라우저 1개는 운영과 같다. CPU는 기본 2개로 제한한다. 홈서버(i7-8550U, 4코어 8스레드)와 Mac(M4 Pro)의 코어 성능 차이를 감안한 근사치라 `API_CPUS`로 조정한다. 파일 저장소는 쓰지 않는다.
- **DB**: 운영과 같은 `postgres:17-bookworm`을 CPU 1개로 띄운다.
- **가짜 모델** (`fake-openai.mjs`): 정해진 시간만큼 기다린 뒤 형식에 맞는 답을 준다. 문항 대화는 `FAKE_MIN_MS`~`FAKE_MAX_MS`(기본 5~15초, 실측 약 4~8초), 공고 글은 `POSTING_TEXT_*`(기본 5~10초, 실측 7.8초), 공고 이미지는 `POSTING_IMAGE_*`(기본 9~14초, 실측 11.89초)다.
- **가짜 채용 사이트** (`fake-posting-site.mjs`): 공고 주소 검사가 사설 IP와 기본 외 포트를 막으므로 `11.200.0.0/24` 내부 네트워크의 80번 포트에 띄우고 `jobs.loadtest.example`을 그 주소로 연결한다. `/text/{id}`는 HTML에 본문이 있고, `/spa/{id}`는 자바스크립트로 본문을 그려 브라우저가 필요하다.
- **시험 계정** (`seed.sql`): `USERS`만큼 계정을 만들고 AI 개인 한도가 없는 `operator` 요금제를 준다. k6가 리프레시 토큰으로 액세스 토큰을 받는다.
- **글 쓰기 사용자** (`janovel.js`): 계정마다 문항 하나짜리 지원 건을 만든다. 3~8초마다 작성 중인 글을 저장하고, 10% 확률로 지원 건 목록과 작성 이력을 다시 불러오고, 평균 `AI_EVERY_SEC`초(기본 180초, 0이면 보내지 않음)에 한 번 문항 대화를 보낸다.
- **공고 가져오기** (`posting.js`): 분당 `RATES`건을 `MIX` 비율(기본 본문 링크 60, 브라우저 링크 25, 이미지 15)로 보낸다. 요청마다 다른 주소를 써서 저장본 재사용 없이 매번 모델을 부른다. 이미지(`gen-image.mjs`가 만든 1000×2400 PNG)는 작업을 접수한 뒤 1.5초 간격으로 최대 30초 조회한다. 계정을 돌아가며 써서 사용자별 분당 10회 제한에는 걸리지 않는다.

## 해석할 때

- 단계별 통계는 사용자 수나 요청 빈도를 유지한 구간만 집계한다. 증가 구간(`ramp`)과 마지막 감소 구간(`down`)도 전체 통계에는 들어간다.
- HTTP 503은 전체 실패율에 포함한다. 채팅의 `AI_BUSY`는 별도로 세고 모델 연결 장애는 AI 기타 오류로 집계한다.
- Mac의 Docker, 같은 기기의 k6, 가짜 모델이라 운영 수치와 같지 않다. 단계별 추세와 먼저 포화되는 자원을 본다.
- 실제 OpenAI의 분당 토큰 한도와 응답 시간 변동, 실제 채용 사이트의 응답 시간은 재현하지 않는다.
