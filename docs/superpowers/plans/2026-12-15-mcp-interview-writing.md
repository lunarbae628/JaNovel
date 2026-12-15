# JaNovel MCP 자소서 작성과 제출본 관리, 면접 준비 구현 계획

2026-12-15

> 실행 방식은 Superpowers executing-plans를 따른다. 단계별로 테스트 실패를 확인한 뒤 구현한다.

**목표** 외부 AI로 자소서 버전과 스냅샷을 관리하고 제출본을 바꾸거나 제출한 글을 근거로 면접 질문과 답변을 저장한다. 기존 연결은 허용한 작업만 유지한다.

**구조** Spring AI 도구는 McpToolGuard에서 권한을 확인한다. 제출본은 WritingHistory에서 읽고 면접 준비는 PostgreSQL의 기존 행을 잠가 추가한다. React에서 작업별 동의를 받는다.

**설계** [외부 AI에서 자소서 작성과 제출본 관리, 면접 준비하기](../specs/2026-12-15-mcp-interview-writing-design.md)

## 공통 제약과 확인할 위험

- 기존 연결의 권한 확대, 다른 계정의 자료 조회, 제출본 미지정 시 다른 글 노출, 동시 요청의 중복 등록, 연습 기록과 녹음 유실을 검증한다.
- 별도 작업 트리에서 Testcontainers를 쓴다. 운영 서버와 개발 DB에 쓰지 않는다.

### 1. 제출본과 면접 질문

- [x] backend/src/test/java/com/janovel/domain/mcp/ 아래 auth/McpFlowSupport.java에 요청 범위를 추가하고 server/McpInterviewTests.java에서 OAuth 코드 교환 후 tools/call을 검증한다. server/McpEndpointTests.java에는 도구 목록과 조회 표시를 검사한다.
- [x] backend에서 ./gradlew test --tests '*McpInterviewTests'로 미지원 범위 실패를 확인한다.
- [x] backend/src/main/java/com/janovel/domain/mcp/ 아래 auth/McpScopes.java, server/ApplicationTools.java, server/InterviewTools.java에서 submissions.read, interview.questions 권한을 분리한다. list_submissions(applicationId)는 지정한 제출본과 설정 링크를, add_interview_questions(applicationId, questions)는 추가·건너뜀 수를 반환한다. list_interview_questions, update_interview_question은 질문과 답변을 읽고 수정한다.
- [x] interview/app/InterviewPreparations.java에서 같은 질문의 동시 추가, 200개 초과, 수정된 질문 재시도와 웹 저장 충돌을 검증하고 위 테스트를 다시 실행한다.

### 2. 자소서와 제출본

- [x] server/McpWritingTests.java에서 문항 조회, 원문 보존, 스냅샷에서 새 버전 만들기, 다른 계정 차단과 제출본 경합을 검증한다. ./gradlew test --tests '*McpWritingTests'로 승인 실패를 확인한다.
- [x] server/WritingTools.java와 writing/app/WritingHistory.java에서 writing.manage를 확인해 list_essay_questions, list_writing_history, create_writing_version, update_writing_draft, create_snapshot, update_writing_version, update_snapshot을 제공한다. 제출본 정보는 분리한다.
- [x] submissions.change로 update_submission을 제공하고 이전 updatedAt과 버전 revision이 다르면 거절한다. 위 테스트와 기존 작성 이력 테스트를 확인한다.

### 3. 연결과 검증

- [x] frontend/test/mcp-connect.test.js와 experience-inbox.test.js에서 미선택 권한과 작업별 예시를 검증한다. 기존 권한만 있으면 새 요청을 보여 주지 않는다.
- [x] frontend/src/mcp-api.js, pages/McpConnect.jsx, mcp-guide.js와 components/ImportTutorial.jsx에서 새 작업을 직접 고르게 하고 요청 문구를 제공한다. components/SettingsDialog.jsx와 ImportGuide.jsx에서 기존 연결의 미승인 작업과 재연결 방법을 확인한다.
- [x] McpConnectionController와 테스트에서 같은 앱의 승인별 작업 조합을 구별하고 문항 삭제 후 웹과 같은 번호가 나오는지 검증한다. 제품 기획과 실행 가이드를 맞춘다. backend에서 ./gradlew test, 루트에서 npm --prefix frontend test와 npm --prefix frontend run build, git diff --check를 확인한다.
