# 면접 준비 화면 정리 구현 계획

> 실행자는 `superpowers:executing-plans` 또는 `superpowers:subagent-driven-development`로 작업별 체크박스를 진행한다.

> **이전 화면 제안의 기록.** 접힌 자료 띠와 모바일에서 답변을 대체하는 배치는 [승인된 앱 레이아웃](../../design/2026-12-06-app-layout-direction.md)으로 대체했다. 자료는 답변 옆 또는 아래에 표시한다. 아래 데이터 제거 계획은 별도 범위다.

**목표** — 면접 준비의 예상 질문 화면이 화면 폭을 모두 쓰고, 가운데 칸은 질문 제목과 답변만 보인다. 질문은 평소 제목으로 보이고 수정 버튼을 눌렀을 때만 고친다. 준비 자료는 답변 옆에 두고 휴대폰에서는 아래에 둔다. 예상 질문의 **참고 내용**은 화면과 데이터에서 없앤다.

**구조** — 화면 구성(왼쪽 질문 목록, 가운데 질문·답변, 오른쪽 자소서)과 저장 방식(면접 준비 `PUT`, 입력이 멈추면 저장)은 그대로다. 가운데 칸 위에 질문 제목과 도구 줄(답변 글자 수, 저장 상태, 녹음·수정·삭제 아이콘)을 둔다. 같은 자리에서 제출 자소서와 회사 자료를 전환한다.

**기술** — React·node:test, Spring Boot·JdbcClient·MockMvc. [설계 원문의 면접 준비 화면](../../planning/15-server-source-frontend.md#2-일정면접-준비녹음) · [일정·면접 준비·녹음 설계](../../planning/14-schedule-interview-sync.md)

## 사용자가 정한 것

- 면접 준비 화면은 가로 폭 제한 없이 화면 전체를 쓴다. 앱 전체도 같은 방향으로 바꾼다([앱 전체 화면 개편 계획](2026-12-06-app-layout-redesign.md)).
- 예상 질문의 **참고 내용** 칸을 없앤다.
- 탭 줄 오른쪽의 **자료** 텍스트 버튼을 없애고 자료 종류를 준비 자료 안에서 고른다.
- 가운데 칸에서 "질문"·"답변" 같은 칸 이름을 없앤다. 질문은 늘 고칠 수 있는 입력 칸으로 두지 않고 제목처럼 보인다. 제목 아래 도구 줄에 삭제 버튼을 둔다(참고 화면: 자소서 제목 아래 "1720자 / 2000자"와 아이콘 버튼이 있는 줄).

## 공통 기준

- 구현 전 해당 작업의 테스트를 먼저 실행해 기대한 이유로 실패하는지 확인하고, 구현 후 같은 명령을 다시 실행한다. JUnit에는 한국어 `@DisplayName`, node:test에는 사용자가 관찰할 수 있는 결과를 적는다.
- **참고 내용은 데이터까지 없앤다.** 보이지도 고치지도 못하는 값을 저장하지 않는다. V1의 `interview_questions.basis`를 지우므로 [DBML](../../planning/posting-reference-proposal.dbml)도 맞추고, **개발 DB 초기화는 사용자 동의를 받은 뒤에만 한다**(Task 3 시작 전에 묻는다). 지워질 데이터는 개발 DB의 모든 지원 건·작성 이력·일정·면접·녹음 파일 기록이다.
- 화면 문구는 꼭 필요한 정보와 동작만 둔다. 아이콘만 있는 버튼에는 `aria-label`과 `title`을 단다.
- AI 모의면접·기록 탭과 면접 목록 화면은 바꾸지 않는다. 다만 화면 폭 변경은 이 탭들에도 적용된다.
- 작업마다 의사결정 로그에 기록하고, 커밋 전에 staged diff와 검증 결과를 확인한다. 커밋 메시지에 공동 작성자 줄을 넣지 않는다.

## 리뷰에서 확인할 조건

| 조건 | 확인할 결과 | 작업 |
|---|---|---|
| 질문 수정 중에 답변 칸을 누르거나 다른 질문을 고른다 | 고친 질문이 저장되고 수정 상태가 끝난다. 비운 채 벗어나면 원래 질문으로 돌아간다 | 2 |
| **+ 질문**을 누르고 아무것도 쓰지 않은 채 다른 질문을 고른다 | 빈 질문이 생기지 않는다 | 2 |
| 390px에서 준비 자료로 이동한 뒤 답변으로 돌아온다 | 선택한 질문과 입력한 답변이 유지되고 자료는 답변 아래에 남는다 | 1 |
| 긴 질문(1,000자 가까이) | 제목이 줄바꿈되어 모두 보이고 도구 줄이 밀려나지 않는다 | 2 |
| 녹음이 있는 질문을 삭제 아이콘으로 지운다 | 지금처럼 확인 창 뒤에 질문과 녹음이 함께 지워진다 | 2 |

## Task 1. 준비 자료 배치 (앱 레이아웃 작업으로 완료)

[승인한 앱 레이아웃](../../design/2026-12-06-app-layout-direction.md)의 면접 준비 화면이 이 작업을 대신한다.

- [x] 데스크톱은 답변 옆, 휴대폰은 답변 아래에 준비 자료를 둔다. 제출 자소서와 회사 자료를 바꿔도 질문과 답변을 유지한다.
- [x] 휴대폰에서는 **답변 작성**·**자소서**·**회사정보** 버튼으로 문서 안에서 이동한다. 화면 폭·자료 전환 검증은 [앱 레이아웃 계획](2026-12-06-app-layout-redesign.md)의 Task 4에 포함한다.

## Task 2. 가운데 칸: 질문 제목과 도구 줄

**파일** — `frontend/src/pages/Interviews.jsx`, `frontend/src/interview.js`, `frontend/src/career.css`, `frontend/test/interview.test.js`.

**모양**
- 맨 위에 질문을 제목(`h2`, 굵게, 줄바꿈 허용)으로 보인다. "질문" 칸 이름은 없앤다.
- 제목 아래 도구 줄: 왼쪽에 답변 글자 수(`320자`)와 저장 상태(지금의 "저장 중"·"저장 실패"), 오른쪽에 아이콘 버튼 **녹음**(Mic), **질문 수정**(Pencil), **질문 삭제**(Trash2). 지금 아래쪽의 **질문 삭제** 텍스트 버튼과 "답변" 칸 이름, 녹음 텍스트 버튼은 없앤다.
- 그 아래 답변 입력 칸이 남은 높이를 모두 쓴다. 칸 이름 대신 빈 칸 안내 문구 "답변을 입력하세요"와 `aria-label="답변"`을 둔다.

**질문 수정**
- **질문 수정** 아이콘을 누르면 제목 자리가 같은 글자 크기의 입력 칸(여러 줄, 최대 1,000자)으로 바뀌고 포커스가 간다. Enter(조합 중이 아닐 때)나 칸을 벗어나면 저장하고 제목으로 돌아간다. Shift+Enter는 줄바꿈, Esc는 고치기 전 질문으로 돌아간다.
- 앞뒤 공백을 지운 질문이 비면 저장하지 않고 원래 질문으로 돌아간다.
- 지금처럼 입력 중에 바로 저장하지 않고 수정이 끝날 때 한 번 저장한다. 지금의 `promptInputs` 상태는 없앤다.

**질문 추가**
- **+ 질문**은 가운데 칸을 수정 상태의 빈 제목 입력 칸으로 연다(안내 문구 "질문을 입력하세요"). 도구 줄의 녹음·삭제는 비활성이다.
- 질문을 한 글자라도 쓰면 지금처럼 목록에 생겨 저장된다(`addQuestionFromDraft`). 비운 채로 벗어나거나 Esc를 누르면 추가를 취소한다.

**참고 내용 없애기(화면)** — **참고 내용** 입력 칸과 **자소서 보기** 버튼을 없앤다. 자료 배치는 완료된 Task 1을 따른다.

- [ ] `interview.js`에 수정 확정 규칙을 순수 함수로 둔다: `settlePrompt(input, previous) → string`(앞뒤 공백을 지운 값, 비면 `previous`). 테스트: 공백만 쓰면 원래 질문, 앞뒤 공백은 지워 저장한다. 실패를 확인하고 구현한다.
- [ ] 브라우저에서 확인한다: 위 "리뷰에서 확인할 조건"의 1·2·4·5행. 키보드만으로 질문 수정(아이콘 → 입력 → Enter)과 삭제(아이콘 → 확인 창)가 된다.
- [ ] `npm --prefix frontend test`와 `npm --prefix frontend run build` 통과 후 커밋한다.

## Task 3. 참고 내용 데이터 없애기

**시작 전에 사용자에게 개발 DB 초기화 동의를 받는다.**

**파일** — `backend/src/main/resources/db/migration/V1__initial_schema.sql`, `docs/planning/posting-reference-proposal.dbml`, `backend/src/main/java/com/janovel/domain/interview/dto/{InterviewPreparationView,InterviewPreparationWrite}.java`, `backend/src/main/java/com/janovel/domain/interview/app/InterviewPreparations.java`, `backend/src/main/resources/dev-seed/sample-workspace.json`, `frontend/src/{interview,interview-query}.js`. 테스트는 `backend/src/test/java/com/janovel/domain/interview/api/InterviewControllerTests.java`, 개발 예시 통합 테스트, `frontend/test/{interview,interview-query}.test.js`.

- `interview_questions.basis` 열을 V1과 DBML에서 지운다. 면접 준비 응답·요청에서 `basis`를 뺀다. 요청에 `basis`가 와도 무시한다(알 수 없는 필드를 거절하지 않는 지금 JSON 설정을 따른다. 설정이 거절하면 그대로 400으로 두고 테스트에 적는다).
- 프론트 `isInterview`, `addQuestionFromDraft`, 면접 준비 변환(`interview-query.js`)에서 `basis`를 뺀다.
- 개발 예시 JSON의 `basis`를 지운다.

- [ ] 테스트를 먼저 고쳐 실패를 확인한다: 면접 준비 응답에 `basis`가 없다. 저장한 질문을 다시 읽으면 질문·답변만 남는다. 프론트 변환 결과와 `isInterview`가 `basis` 없이 통과한다.
- [ ] 구현한다. `rg -n "basis" backend/src frontend/src`에는 작성 이력 비교 화면의 `basisKey`처럼 면접과 무관한 이름만 남아야 한다.
- [ ] 동의를 받아 개발 DB를 초기화하고 개발 예시가 다시 들어가는지 확인한다.
- [ ] `./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build` 통과 후 커밋한다.

## Task 4. 문서

- [ ] [제품 기획](../../planning/01-product-plan.md)의 면접 준비 설명("질문·참고 내용·답변")과 공유용 [index.html](../../planning/index.html), [설계 원문](../../planning/15-server-source-frontend.md#2-일정면접-준비녹음)의 면접 준비 화면 설명(가운데 칸, **자료** 버튼, "질문의 참고 내용을 누르면 이 칸이 열린다"), [일정·면접 준비·녹음 설계](../../planning/14-schedule-interview-sync.md)의 `interview_questions` 열 목록을 고친다. "참고 내용", "basis", "자료 버튼", "자소서 보기"로 검색해 남은 설명을 고친다.
- [ ] 브라우저 확인 결과를 의사결정 로그에 남기고 커밋한다.
