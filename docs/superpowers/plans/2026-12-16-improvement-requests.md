# 개선 요청 접수와 열람 구현 계획

> **For agentic workers:** Use superpowers:executing-plans. 사용자 요청 없이 커밋하지 않는다.

**목표** 로그인 후 종이비행기를 눌러 보낸 글을 권한이 있는 운영자만 확인한다.

**구조** Spring MVC와 PostgreSQL에서 접수와 운영자 조회 권한을 관리한다. React의 계정별 앱에서 입력 상태를 관리하며 화면마다 같은 버튼과 모달을 쓴다.

**기술** Java 21, Spring, Flyway, React, TanStack Query, node:test, MockMvc

**설계** [종이비행기로 의견 보내기](../specs/2026-12-16-improvement-requests-design.md)

## 공통 제약과 검토 항목

본문 1~1,000자, 60초당 10건, 최신순 30건. 작성자 정보와 지원 자료를 의견에 추가하지 않는다. 운영자 권한은 AI 요금제와 독립이다. 응답 유실, 권한 회수, 계정 교체, 안 읽음 목록 변동, 좁은 화면에서 키보드 접근을 검증한다.

## 1. API와 권한

- [x] `backend/src/test/java/com/janovel/domain/improvement/api/ImprovementRequestControllerTests.java`에서 로그인, 입력 경계, 재전송, 권한 회수, 읽음과 페이지 이동을 검증한다. `./gradlew test --tests '*ImprovementRequestControllerTests'`로 경로 누락을 확인한다.
- [x] `domain/improvement`의 컨트롤러와 DTO, 서비스에 `POST /api/improvement-requests`와 운영자용 `GET /api/admin/improvement-requests`, `PUT /api/admin/improvement-requests/{id}/read`를 구현한다. V4와 DBML, AuthSession과 AuthSessions, RequestRateLimitFilter와 RequestRateLimiter를 맞춘다.
- [x] 같은 테스트를 다시 돌리고 미로그인 401, 권한 없는 계정 403, 중복 접수 한 건과 최초 열람 시각 유지를 확인한다.

## 2. 사용자와 운영자 화면

- [x] `frontend/test/improvement-requests.test.js`와 `auth.test.js`에서 동일 내용 재시도 번호, 요청 본문과 권한 갱신을 확인하고 `node --test`로 실패를 확인한다.
- [x] `frontend/src/improvement-requests.js`, `auth.js`, `main.jsx`, `components/ImprovementRequest.jsx`, `pages/ImprovementInbox.jsx`에서 접수 및 읽음 처리를 연결한다. CareerLayout, Editor, Merge, InterviewPractice에 A안 버튼을 넣는다.
- [x] 단위 테스트와 빌드 후 브라우저에서 전송 실패·재시도, 화면 전환과 계정 교체, 접힌 패널, 모바일, 읽은 항목과 권한 회수를 확인한다.

## 3. 통합 확인

- [x] 제품 기획, 공유 HTML, 실행 가이드와 결정 로그를 맞춘다. 격리한 서버에서 Swagger UI를 확인하고 `./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build`와 변경 범위를 검토한다.

## 4. 운영자 역할과 Spring Security 인가

- [x] `ImprovementRequestControllerTests`에서 관리자 경로 전체의 인가와 세션 역할을, `frontend/test/auth.test.js`에서 역할 변경 통지를 먼저 실패로 확인한다.
- [x] V4와 `AuthSession`에 기본 USER와 ADMIN을 정의한다. `SecurityConfig`에서 `/api/admin/**`마다 DB 역할을 검사하고 기존 서비스 검사와 화면의 열람 플래그를 역할 기반으로 교체한다. 같은 토큰의 승격·회수, 다른 계정과 AI 요금제 분리를 확인한다.
- [x] 실행 가이드, 인증 기획, 제품 기획과 DBML을 맞춘다. 전체 테스트, 빌드, 운영자 메뉴, Swagger와 인가 오류를 검증한다.
- [ ] 권한은 대상 환경과 계정이 식별된 경우에만 부여하고 다른 계정에 영향이 없는지 확인한다.
