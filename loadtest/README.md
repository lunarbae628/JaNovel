# 부하 시험

Mac에서 운영과 비슷하게 제한한 백엔드를 띄우고, 자소서를 쓰는 활성 사용자를 k6로 흉내 낸다. 실서비스와 실제 OpenAI는 호출하지 않는다. 측정 결과는 [부하 시험 기록](../docs/planning/17-load-test.md)에 남긴다.

## 실행

Docker, Node, k6가 필요하다. 저장소 루트에서 실행한다.

```sh
(cd backend && ./gradlew bootJar)
bash loadtest/run.sh                       # 50→100→200→400명, 단계마다 3분
STEPS=50,100,200,300,400 bash loadtest/run.sh
STEPS=5,10 RAMP_SEC=10 HOLD_SEC=20 AI_EVERY_SEC=15 FAKE_MIN_MS=1000 FAKE_MAX_MS=2000 bash loadtest/run.sh  # 1분 연습
```

끝나면 컨테이너와 DB를 지우고 결과를 `_workspace/loadtest/<시각>/`에 남긴다.

| 파일 | 내용 |
| --- | --- |
| `k6.txt` | 단계별 저장·조회 p95, AI 성공률·p95, `AI_BUSY` 수 |
| `summary.json` | k6 전체 지표 |
| `resources.csv` | 5초마다 API·DB CPU와 메모리, 사용 중인 DB 연결, AI 자리, 가짜 모델 동시 처리 수 |
| `api.log` | 백엔드 로그 |

## 구성

- **백엔드**: 빌드한 JAR을 `eclipse-temurin:21-jre` 컨테이너에서 `local` 프로필로 띄운다. 메모리 2GB, 힙 50%, DB 연결 12개, 연결 대기 5초는 운영과 같다. CPU는 기본 2개로 제한한다. 홈서버(i7-8550U, 4코어 8스레드)와 Mac(M4 Pro)의 코어 성능 차이를 감안한 근사치라 `API_CPUS`로 조정한다. 공고 브라우저와 파일 저장소는 쓰지 않는다.
- **DB**: 운영과 같은 `postgres:17-bookworm`을 CPU 1개로 띄운다.
- **가짜 모델** (`fake-openai.mjs`): `FAKE_MIN_MS`~`FAKE_MAX_MS`(기본 5~15초) 동안 기다린 뒤 문항 대화 응답을 준다. 실측 응답 시간은 약 4~8초다.
- **시험 계정** (`seed.sql`): `USERS`(기본 가장 큰 단계)만큼 계정을 만들고 AI 개인 한도가 없는 `operator` 요금제를 준다. k6가 리프레시 토큰으로 액세스 토큰을 받고, 계정마다 문항 하나짜리 지원 건을 만든다.
- **사용자 행동** (`janovel.js`): 3~8초마다 작성 중인 글을 저장하고, 10% 확률로 지원 건 목록과 작성 이력을 다시 불러오고, 평균 `AI_EVERY_SEC`초(기본 180초, 0이면 보내지 않음)에 한 번 문항 대화를 보낸다.

## 해석할 때

- Mac의 Docker, 같은 기기의 k6, 가짜 모델이라 운영 수치와 같지 않다. 단계별 추세와 먼저 포화되는 자원을 본다.
- 실제 OpenAI의 분당 토큰 한도와 응답 시간 변동은 재현하지 않는다.
