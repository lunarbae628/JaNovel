# 내 경험 개편과 JaNovel AI 채팅 구현 계획

> 당시 구현 계획의 기록이다. 웹 화면 주소는 [프론트 가이드](../../../frontend/README.md#화면-주소)를 따른다.

수정일 2026-12-14

> 실행자는 `superpowers:executing-plans` 또는 `superpowers:subagent-driven-development`로 작업별 체크박스를 진행한다. **새 화면 배치(Task 7~9)는 Task 6의 레퍼런스 조사를 사용자에게 보고하고 확인받은 뒤에 시작한다.** 확인 전에는 그 화면의 프론트 코드를 쓰지 않는다. Task 1의 프론트 수정은 API 이름·칸을 맞추는 데까지만 한다.

**목표** — "내 맥락"을 **내 경험**으로 바꾸고, 경험·프로젝트를 STAR(상황·역할/과제·행동·결과)로 나눈다. 희망 직무와 문체 선호는 **개인 설정**으로 옮긴다. 작성 화면의 AI 채팅을 로그인한 사용자 누구나 쓰는 기능으로 열고, 대화를 서버에 남긴다. 서버가 고른 경험과 개인 설정을 모아 모델에 보낸다. AI는 빈 STAR 칸을 되묻고, 대화에서 나온 새 경험을 **후보**로 내놓는다. 사용자가 고른 후보만 내 경험에 저장한다. 내 경험 화면에는 문항 없이 경험을 정리하는 **AI와 정리하기**를 둔다.

**구조** — 테이블은 세 개다. `experiences`(지금의 `context_items`를 바꾼다), `user_settings`(계정별 희망 직무·문체 선호), `chat_messages`(문항 대화와 내 경험 정리 대화)다. 보내기는 모델 응답이 성공한 뒤 사용자 메시지와 AI 답을 한 트랜잭션으로 저장한다. 같은 `clientId`로 다시 보내면 저장한 답을 돌려준다. 모델은 인터페이스 하나 뒤에 OpenAI 구현과 예시 응답 구현을 둔다. 예시 응답도 서버에서 만들어 저장한다. 그래서 프론트의 예시 모드(`VITE_WRITING_AI`, `writing-chat-preview.js`)는 없앤다.

**기술** — Spring Boot·JdbcClient·PostgreSQL·MockMvc, OpenAI Responses API(구조화 출력), React·TanStack Query 5·node:test. [AI 방향과 연결 — 개인 맥락](../../planning/05-local-agent-chat-review.md#개인-맥락) · [제품 기획 — AI 피드백과 개인 맥락](../../planning/01-product-plan.md#ai-피드백과-개인-맥락) · [요청 제한](../../planning/13-request-limits.md) · [이전 계획: 개인 맥락](2026-12-08-personal-context.md)

## 이미 정한 것 (기획 문서·사용자 결정, 2026-12-08)

- **내 경험·개인 설정·맥락을 나눈다.** 내 경험과 개인 설정은 사용자가 보고 고친다. 맥락은 AI가 쓰면서 쌓아 요청에만 붙인다. 이번 계획의 맥락은 **이미 저장된 지원 기록을 요청할 때 붙이는 것까지**다. AI가 요약해 두는 맥락과 설정의 'AI가 기억하는 것'은 A3 뒤에 한다.
- **내 경험의 칸.** 경험·프로젝트는 기관, 기간, 상황, 역할·과제, 행동, 결과다. 학력·자격증·수상·기술은 기관, 기간, 내용이다. 제목 말고는 비워도 된다. 배운 점 칸은 두지 않는다.
- **희망 직무·문체 선호는 개인 설정이다.** 계정 메뉴에 **설정**을 두고 서버에 계정별로 저장한다. 가져오기는 경험만 받는다.
- **출처(`source`)는 기록하지 않는다.** 이 열과 가져오기의 "쓰던 AI" 선택칸을 없앤다.
- **대화는 서버에 저장한다.**
  - 문항별·계정별로 둔다. 문항이나 계정을 지우면 함께 지우고, 사용자가 대화를 지울 수 있다. 보관 기간은 따로 두지 않는다.
  - 응답자가 JaNovel AI든 나중의 기기 연결이든 같은 기록에 쌓는다. 이번에는 JaNovel AI 응답만 만든다.
- **되물으며 경험 정리는 작성 채팅과 내 경험 화면 두 곳에서 한다.**
- **요청 자료는 서버가 모은다.** 공고·문항·지금 본문, 고른 경험, 개인 설정, 이 대화의 최근 메시지 8개를 보낸다. 경험은 식별자만 보낸다. 문항 번호와 함께 편집 중인 본문 및 버전·스냅샷 식별자를 전달한다.
- **고르는 경험 수는 제한하지 않는다.** 고른 경험의 글자 수 합이 100,000자를 넘을 때만 "고른 경험이 너무 길어 한 번에 보낼 수 없어요."를 보이고, 선택은 그대로 둔다.
- **요청 제한은 사용자별 1분 10회다.** 하루 횟수는 세지 않는다.
- **A2는 A3 준비에 합친다.** 실제 경험을 붙여넣기로 가져오는 일이 곧 A2 확인이다.
- 음성 입력, MCP, 기기 연결, 역량·경험 유형 태그, 무료 한도·요금, 결과의 근거 출처 표시는 이번 범위가 아니다.

## 이 계획에서 정한 것 (리뷰 때 확인)

- **이름.**
  - 화면: "내 경험", 경로 `#/experiences`. 옛 `#/context`는 새 경로로 넘긴다.
  - API `/api/experiences`, 패키지 `com.janovel.domain.experience`.
  - 오류 코드: `EXPERIENCE_CONFLICT`·`EXPERIENCE_NOT_FOUND`·`EXPERIENCE_LIMIT_EXCEEDED`.
  - 계정별 500개 한도와 `clientId`·`If-Match` 방식은 그대로다.
- **칸 규칙은 서버가 지킨다.** 경험·프로젝트에 `content`가 오거나 학력·자격증·수상·기술에 STAR 칸이 오면 400이다. 화면에서 분류를 바꿀 때, 새 분류에 없는 칸에 값이 있으면 "바꾸면 ○○ 칸 내용이 지워져요"라고 묻는다.
- **칸 길이.** 제목 200, 기관 200, 기간 100, 상황 1,000, 역할·과제 1,000, 행동 3,000, 결과 1,000, 내용 4,000자.
- **개인 설정.** `GET /api/me/settings`와 `PUT /api/me/settings`(`If-Match`)다. 칸은 희망 직무(1,000자)와 문체 선호(2,000자)다. 처음 읽으면 둘 다 빈 값이고 버전은 0이다.
- **가져오기 프롬프트.** 경험 분류 6개와 위 칸으로 답하게 바꾼다. 붙여 넣은 답이 옛 형식이어서 경험에 `role`·`content`만 있으면, `role`은 역할·과제로, `content`는 행동으로 읽는다.
- **모델 응답 형식.** `{reply, candidate, experienceCandidates[]}`. 후보의 칸은 내 경험과 같다.
  - 서버가 칸 규칙과 길이로 거른다. 어긋난 항목은 빼거나 자른다.
  - 한 답의 후보는 20개까지다. 후보가 잘못돼도 답 전체를 실패로 만들지 않는다.
  - 내 경험 정리 대화에서는 `candidate`(자소서 본문)를 항상 비운다.
- **되묻기 지시.** 모델 지시에 다음을 더한다.
  - 사용자가 말한 경험에 빈 STAR 칸이나 기간·수치가 있으면, 한 번에 한두 가지만 묻는다.
  - 사용자가 이번 대화에서 직접 말한 사실만 후보로 낸다. 확실하지 않은 기간·수치는 비운다.
  - 이미 저장된 제목과 같은 항목은 후보로 내지 않는다.
  - 건강·가족·연애·종교·정치·금융·연락처는 후보에 넣지 않는다.
- **후보 저장.**
  - 사용자가 후보를 고르면 서버가 **저장해 둔 후보**에서 골라 내 경험에 넣는다. 브라우저는 후보 내용을 다시 보내지 않는다.
  - 후보로 만든 경험의 `clientId`는 `chat-{메시지 id}-{후보 번호}`다. 저장을 다시 눌러도 가져오기의 중복 건너뛰기 덕분에 한 번만 생긴다.
  - 저장하거나 **넣지 않기**를 누르면 그 메시지의 후보 상태가 `saved`·`dismissed`가 된다. 새로고침해도 카드가 다시 뜨지 않는다.
- **예시 응답은 서버로 옮긴다.**
  - `OPENAI_API_KEY`가 있으면 OpenAI를 부른다.
  - 키가 없고 `local` 프로필이면 예시 응답을 `responder = 'preview'`로 저장하고, 화면에 "예시"를 단다. `local`이 아닌데 키가 없으면 503이다.
  - 예시 응답은 지금 `writing-chat-preview.js`의 규칙을 옮긴다. 정리 대화에서는 숫자가 없는 말에 결과를 되묻고, 숫자가 있으면 그 문장을 결과로 삼은 후보 하나를 낸다.
- **경험 고르기를 정식으로 연다.** 작성 화면의 `DraftStarter`·`ExperienceDraftDialog`에 걸린 `import.meta.env.DEV` 조건을 없앤다.

## 공통 기준

- 구현 전 해당 작업의 테스트를 먼저 실행해, 기대한 이유로 실패하는지 확인한다. 구현 후 같은 명령을 다시 실행한다. JUnit에는 한국어 `@DisplayName`을 달고, node:test 이름에는 사용자가 볼 수 있는 결과를 적는다.
- 스키마는 V1에 직접 넣고 [DBML](../../planning/posting-reference-proposal.dbml)도 맞춘다. **스키마 변경은 모두 Task 1에 모아 개발 DB를 한 번만 초기화한다. 로컬 개발 PostgreSQL만 초기화하고 MinIO 볼륨은 보존한다.** 이때 개발 DB의 지원 건·작성 이력·일정·면접·녹음 파일 기록·내 맥락이 모두 지워진다.
- 대화와 경험 내용은 로그에 남기지 않는다. 모델 요청·응답 본문도 로그로 찍지 않는다.
- **실제 OpenAI 호출은 비용이 든다.** 테스트는 가짜 모델 빈으로 한다. 이 작업에서 실제 키로 보내는 요청은 재시도를 포함해 총 10회까지 승인되었다. 추가 호출 전에 사용자에게 묻는다.
- 화면 문구는 꼭 필요한 정보와 동작만 둔다. 아이콘만 있는 버튼에는 `aria-label`과 `title`을 단다.
- API는 [API 개발 순서](../../../AGENTS.md#api-개발-순서)를 따른다.
- 의사결정 로그는 `AGENTS.md`의 의사결정 기록 규칙을 따른다. 완료 보고에는 실행한 검증과 아직 확인이 남은 항목을 적는다. 커밋 전에 staged diff와 검증 결과를 확인하고, 커밋 메시지에 공동 작성자 줄을 넣지 않는다.

## 리뷰에서 확인할 조건

| 조건 | 기대 결과 | 작업 |
|---|---|---|
| 응답을 받기 전에 네트워크가 끊겨 같은 메시지를 다시 보낸다 | 이미 저장됐으면 모델을 다시 부르지 않고 저장한 답을 돌려준다. 대화가 두 번 쌓이지 않는다 | 4, 8 |
| 다른 계정의 문항 id·메시지 id·경험 `clientId`를 쓴다 | 문항·메시지는 없는 것과 같은 404다. 남의 경험이나 없는 경험을 고르면 400이며 내용은 드러나지 않는다 | 3, 4, 5 |
| 모델이 후보에 빈 제목, 모르는 분류(`취미`), STAR 칸이 있는 학력, 3,000자를 넘는 행동을 준다 | 빈 제목·모르는 분류는 빼고, 맞지 않는 칸은 비우고, 긴 값은 자른다. 답과 나머지 후보는 그대로 저장된다 | 4 |
| 후보 저장을 누른 뒤 끊겨 다시 누른다, 또는 다른 탭에서 이미 저장했다 | 경험은 한 번만 생기고 카드는 저장됨으로 보인다 | 5, 8 |
| AI 답을 기다리는 동안 다른 문항으로 옮긴다 | 답은 요청한 문항의 대화에 저장되고, 그 문항으로 돌아가면 보인다. 지금 연 문항의 본문에는 들어가지 않는다 | 4, 8 |

---

## Task 1. 스키마 개편: 내 경험, 개인 설정, 대화

**파일**
- 수정: `backend/src/main/resources/db/migration/V1__initial_schema.sql`, `docs/planning/posting-reference-proposal.dbml`, `backend/src/main/resources/dev-seed/sample-workspace.json`, `backend/src/main/java/com/janovel/global/devseed/DevSeed.java`
- 이름 바꿈: `backend/src/main/java/com/janovel/domain/context/**` → `backend/src/main/java/com/janovel/domain/experience/**`(`ExperienceController`, `Experiences`, `ExperienceView`, `ExperienceWrite`, `ExperienceFields`, `ExperienceImportWrite`, `ExperienceErrorCode`). 테스트도 같이 옮긴다.
- 프론트(이름과 칸을 맞추는 데까지만):
  - `frontend/src/context-items.js` → `frontend/src/experiences.js`
  - `frontend/src/use-context-items.js` → `frontend/src/use-experiences.js`
  - `frontend/src/context-import.js` → `frontend/src/experience-import.js`
  - `frontend/src/pages/Context.jsx` → `frontend/src/pages/Experiences.jsx`
  - `frontend/src/components/ContextImport.jsx`: 쓰던 AI 선택칸을 없앤다.
  - `frontend/src/components/CareerLayout.jsx`: 사이드바 이름을 "내 경험"으로 바꾼다.
  - `frontend/src/main.jsx`: 경로를 바꾼다.
  - 관련 테스트.
- 테스트: `backend/src/test/java/com/janovel/InitialSchemaTests.java`, `backend/src/test/java/com/janovel/domain/experience/api/ExperienceControllerTests.java`, `backend/src/test/java/com/janovel/global/devseed/DevSeedTests.java`

**스키마**

```sql
CREATE TABLE experiences (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  client_id varchar(100) NOT NULL,
  category varchar(20) NOT NULL CHECK (category IN
    ('experience', 'project', 'education', 'certificate', 'award', 'skill')),
  title text NOT NULL CHECK (btrim(title) <> ''),
  organization text NOT NULL DEFAULT '',
  period text NOT NULL DEFAULT '',
  situation text NOT NULL DEFAULT '',
  task text NOT NULL DEFAULT '',
  action text NOT NULL DEFAULT '',
  result text NOT NULL DEFAULT '',
  content text NOT NULL DEFAULT '',
  version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id),
  CHECK (CASE WHEN category IN ('experience', 'project') THEN content = ''
              ELSE situation = '' AND task = '' AND action = '' AND result = '' END)
);

CREATE TABLE user_settings (
  user_id bigint PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  target_role text NOT NULL DEFAULT '',
  writing_style text NOT NULL DEFAULT '',
  version bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chat_messages (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  question_id bigint REFERENCES essay_questions (id) ON DELETE CASCADE, -- 비어 있으면 내 경험 정리 대화
  client_id varchar(110) NOT NULL,
  role varchar(10) NOT NULL CHECK (role IN ('user', 'assistant')),
  kind varchar(10) NOT NULL CHECK (kind IN ('chat', 'draft', 'experience')),
  responder varchar(20) CHECK (responder IN ('janovel', 'preview')), -- AI 답만. 기기 연결은 나중에 값을 더한다
  text text NOT NULL,
  candidate text NOT NULL DEFAULT '',
  base_text text,
  source varchar(100),
  used_experiences jsonb NOT NULL DEFAULT '[]',
  experience_candidates jsonb NOT NULL DEFAULT '[]',
  candidates_status varchar(10) NOT NULL DEFAULT 'none'
    CHECK (candidates_status IN ('none', 'pending', 'saved', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id),
  CHECK ((role = 'assistant') = (responder IS NOT NULL))
);
CREATE INDEX chat_messages_thread ON chat_messages (user_id, question_id, id);
```

`context_items`는 지운다. `chat_messages.source`는 사용자가 메시지를 보낼 때 보고 있던 버전·스냅샷이다(지금의 `record.kind:record.id`). 경험의 출처가 아니다.

**개발 예시** — 32건을 새 칸으로 옮긴다. 경험·프로젝트의 내용은 상황·역할/과제·행동·결과로 나누고, 어느 칸인지 판단할 근거가 없는 문장은 행동에 둔다. 개발 계정의 설정에는 희망 직무 "Java/Spring 백엔드", 문체 선호 "짧은 문장, 수치를 앞에"를 넣는다.

- [x] **실패하는 테스트를 먼저 쓴다.**
  - `InitialSchemaTests`:
    - `experiences`의 분류 6개와 칸 규칙 CHECK. 학력에 `action`을 넣으면 실패한다.
    - `user_settings`는 계정당 한 행이다.
    - `chat_messages`의 `(user_id, client_id)` 유일성과 `role`·`responder` 조건.
  - `ExperienceControllerTests`(옛 `ContextItemControllerTests`를 옮겨 고친다):
    - 경험에 상황·역할/과제·행동·결과를 저장하고 다시 읽는다.
    - 경험에 `content`를 보내거나 학력에 `action`을 보내면 400이다.
    - 요청에 `source`가 와도 무시한다(알 수 없는 필드).
    - 기존의 409·404·500개 한도·가져오기 중복 건너뛰기 테스트는 경로와 이름만 바꿔 유지한다.
  - `DevSeedTests`: 개발 계정에 경험 32건과 설정 한 행이 들어간다.
- [x] 실패를 확인하고 구현한다.
  - 프론트는 API 경로·칸·이름만 맞춘다. 입력 칸은 지금처럼 칸 목록(`experienceFields`)을 따라 그려지게 둔다. 분류가 경험·프로젝트면 STAR 칸을, 아니면 내용 칸을 보인다.
  - 가져오기 프롬프트와 읽기 규칙(옛 형식 포함)을 위 "가져오기 프롬프트"대로 바꾼다.
- [x] `cd backend && ./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build`를 실행한다.
- [x] 개발 DB를 초기화하고 백엔드를 다시 켠다. Swagger UI에서 경로와 오류 응답을 확인한다. 브라우저에서 내 경험 화면이 열리고, 경험을 추가·수정·삭제할 수 있는지 본다.
- [x] 커밋: `feat: 내 경험을 STAR 칸으로 바꾸고 출처 칸 제거`

## Task 2. 개인 설정 API

**파일** — 생성 `backend/src/main/java/com/janovel/domain/settings/{api/SettingsController, app/UserSettings, dto/SettingsView, dto/SettingsWrite, exception/SettingsErrorCode}.java`. 테스트는 `backend/src/test/java/com/janovel/domain/settings/api/SettingsControllerTests.java`.

**API**
- `GET /api/me/settings`는 `SettingsView(String targetRole, String writingStyle, long version)`을 준다. 행이 없으면 빈 값과 버전 0이다.
- `PUT /api/me/settings`는 `If-Match`를 받는다.
  - 0이면 만든다. 맞는 버전이면 고친다. 다르면 `SETTINGS_CONFLICT` 409다.
  - 응답의 `ETag`에 새 버전을 싣는다.

- [x] **실패하는 테스트를 먼저 쓴다.**
  - 처음 읽으면 빈 값과 0이 온다. 저장하고 다시 읽으면 그 값이 온다.
  - 같은 버전으로 두 번 저장하면 두 번째는 409다.
  - 희망 직무가 1,000자를 넘으면 400이다.
  - 다른 계정의 설정은 보이지 않는다.
- [x] 실패를 확인하고 구현한 뒤 `./gradlew test` 전체를 돌리고 Swagger UI를 확인한다.
- [x] 커밋: `feat: 희망 직무와 문체 선호 개인 설정 API`

## Task 3. 대화 조회·삭제 API

**파일** — 생성 `backend/src/main/java/com/janovel/domain/chat/{api/ChatController, app/ChatMessages, dto/ChatMessageView, exception/ChatErrorCode}.java`. 테스트는 `backend/src/test/java/com/janovel/domain/chat/api/ChatControllerTests.java`.

**API**
- `GET /api/questions/{questionId}/chat`, `GET /api/experience-chat` → `ChatMessageView[]`. 오래된 순으로 최근 200개를 준다.
- `DELETE /api/questions/{questionId}/chat`, `DELETE /api/experience-chat` → 204. 대화를 지워도 저장한 경험은 남는다.
- `ChatMessageView(long id, String clientId, String role, String kind, String responder, String text, String candidate, String baseText, String source, List<UsedExperience> usedExperiences, List<ExperienceCandidate> experienceCandidates, String candidatesStatus, Instant createdAt)`
  - `UsedExperience(String id, String title)`
  - `ExperienceCandidate(String key, String category, String title, String organization, String period, String situation, String task, String action, String result, String content)`
- 오류: `CHAT_NOT_FOUND` 404(없거나 내 것이 아닌 문항·메시지).

- [x] **실패하는 테스트를 먼저 쓴다.**
  - 대화가 없는 문항은 빈 목록을 준다.
  - 다른 계정의 문항 대화를 읽거나 지우면 404다.
  - 문항을 지우면 그 문항의 대화도 지워진다.
  - 계정을 지우면 내 경험 정리 대화도 지워진다(SQL로 확인).
- [x] 실패를 확인하고 구현한 뒤 `./gradlew test`를 실행한다.
- [x] 커밋: `feat: AI 채팅 대화 조회와 삭제 API`

## Task 4. 대화 보내기 API: 서버가 자료를 모으고 되묻기·후보를 받는다

**파일**
- 생성: `backend/src/main/java/com/janovel/domain/chat/{app/ChatSender, app/ChatMaterials, client/ChatModel, client/OpenAiChatModel, client/PreviewChatModel, dto/ChatSend, dto/ChatExchange}.java`
- 삭제: `backend/src/main/java/com/janovel/domain/writing/{api/WritingChatController, client/WritingChatModelClient, dto/WritingChatRequest, dto/WritingChatResponse}.java`. 오류 코드 `WRITING_CHAT_*`는 `ChatErrorCode`로 옮기고, 코드 문자열은 그대로 둔다.
- 수정: `backend/src/main/java/com/janovel/domain/application/app/PostingImportRateLimiter.java`, `backend/src/main/java/com/janovel/global/security/PostingImportRateLimitFilter.java`. 제한 대상에 `CHAT`을 더한다. 이름이 맞지 않게 되면 `RequestRateLimiter`로 바꾼다.
- 테스트: `backend/src/test/java/com/janovel/domain/chat/api/ChatSendTests.java`, `backend/src/test/java/com/janovel/domain/chat/client/{OpenAiChatModelTests, PreviewChatModelTests}.java`. 기존 `backend/src/test/java/com/janovel/domain/writing/api/WritingChatControllerTests.java`의 모델 응답 읽기·오류 테스트는 새 파일로 옮기고 원래 파일은 지운다.

**API**
- `POST /api/questions/{questionId}/chat`: 본문은 `ChatSend(String clientId, String kind, String text, String baseText, String source, List<String> experienceIds)`.
  - `clientId`는 `[A-Za-z0-9_-]{1,100}`이다.
  - `kind`는 `chat` 또는 `draft`다.
  - `text`는 1~4,000자, `baseText`는 0~100,000자, `source`는 100자까지다.
  - `experienceIds`: `draft`이면 1개 이상이고 중복이 없다. `chat`이면 비어 있다.
- `POST /api/experience-chat`: 같은 DTO에서 `clientId`·`text`만 쓴다. `kind`는 `experience`로 저장한다.
- 응답: `ChatExchange(ChatMessageView user, ChatMessageView assistant)`.
- 오류:
  - `INVALID_REQUEST` 400: 형식 오류, 남의 경험·없는 경험.
  - `CHAT_EXPERIENCE_TOO_LONG` 400: 고른 경험이 100,000자 초과.
  - `CHAT_NOT_FOUND` 404.
  - `TOO_MANY_REQUESTS` 429(`Retry-After`).
  - `WRITING_CHAT_FAILED` 502, `WRITING_CHAT_UNAVAILABLE` 503, `WRITING_CHAT_TIMEOUT` 504.
- `@Profile("local")`을 붙이지 않는다.

**자료(`ChatMaterials`)**
- **문항 대화**: 회사·직무·공고 항목(합쳐 20,000자까지 자름), 문항과 글자 수 제한, `baseText`, 개인 설정, 최근 메시지 8개.
  - 초안 요청이면 고른 경험의 모든 칸을 더한다.
  - 일반 채팅이면 이 문항에서 가장 최근 초안에 쓴 경험을 더한다.
  - 공통 자소서 문항은 공고 정보 없이 보낸다.
- **내 경험 정리 대화**: 개인 설정, 이미 저장한 경험의 분류와 제목 목록(중복 후보 방지), 최근 메시지 8개.
- 고른 경험의 글자 수 합은 각 경험의 모든 칸 글자 수를 더한 값이다.

**인터페이스**
- `ChatModel.reply(ChatPrompt prompt) → ModelReply(String reply, String candidate, List<ExperienceCandidate> candidates)`
- `ChatPrompt(String kind, String materials, String request, List<Turn> history)`
- 어떤 구현을 쓸지는 다음 순서로 정한다.
  1. `OPENAI_API_KEY`가 있으면 `OpenAiChatModel`.
  2. 키가 없고 `local` 프로필이면 `PreviewChatModel`.
  3. 그 밖에는 모든 호출에 503을 주는 구현.
- `OpenAiChatModel`은 지금 `WritingChatModelClient`의 호출·시간 제한·동시 4건 제한·응답 읽기를 그대로 옮긴다. 달라지는 점은 두 가지다.
  - 스키마에 `experienceCandidates`를 더한다. strict이고, 모든 필드는 required 문자열이다.
  - 지시에 위 "되묻기 지시"를 더한다.

**흐름**
1. 같은 계정에 같은 `clientId`가 이미 있으면 그 사용자 메시지와 바로 다음 AI 답을 돌려준다. 모델은 부르지 않는다.
2. 모델을 부르기 전에 거른다.
   - 문항이 내 것인지 확인한다(`EssayQuestionRepository.findByIdAndSetUserId`).
   - 경험 id 중 하나라도 내 경험에 없으면 400이다.
   - 글자 수 합이 넘으면 `CHAT_EXPERIENCE_TOO_LONG`이다.
3. 모델을 트랜잭션 밖에서 부른다. 후보를 칸 규칙과 길이로 거르고, `key`를 `1`부터 매긴다.
4. 한 트랜잭션에서 사용자 메시지(`clientId`)와 AI 답(`clientId + ':reply'`)을 저장한다.
   - 후보가 있으면 `candidates_status = 'pending'`으로 둔다.
   - 초안이면 `used_experiences`에 고른 경험의 id와 제목을 남긴다.
   - 동시에 두 번 보내 `clientId`가 부딪히면, 먼저 저장된 쌍을 돌려준다.

- [x] **실패하는 테스트를 먼저 쓴다.** 가짜 `ChatModel` 빈은 받은 `ChatPrompt`를 기록하고, 정해 둔 답을 돌려준다. `ChatSendTests`:
  - 초안 요청: 고른 경험 두 개의 STAR 칸과 개인 설정이 자료에 들어가고, 고르지 않은 경험은 들어가지 않는다. 응답의 `usedExperiences`에 두 경험이 있다.
  - 일반 채팅: 이 문항의 최근 초안에 쓴 경험이 자료에 들어간다. 최근 메시지는 8개까지 간다.
  - 공통 자소서 문항은 공고 정보 없이 보낸다.
  - 길이와 소유:
    - 4,000자 경험 25개를 고르면 `CHAT_EXPERIENCE_TOO_LONG`이다.
    - 경험이 25개여도 합이 100,000자 이하면 보낸다.
    - 남의 경험을 고르면 `INVALID_REQUEST`다.
    - 거절할 때는 모델을 부르지 않는다.
  - 같은 `clientId`로 두 번 보내면 모델은 한 번만 불리고 같은 답이 온다. 대화는 두 건만 쌓인다.
  - 모델이 후보로 빈 제목, `취미` 분류, STAR 칸이 있는 학력, 3,500자 행동을 섞어 준다.
    - 빈 제목과 `취미` 분류는 빠진다.
    - 학력의 STAR 칸은 비워지고, 행동은 3,000자로 잘린다.
    - 상태는 `pending`이다.
  - 모델이 실패하면(502) 대화에 아무것도 저장되지 않는다.
  - 내 경험 정리 대화는 저장된 경험의 제목 목록을 자료에 넣는다. 모델이 `candidate`를 줘도 비워 저장한다.
  - 같은 사용자가 60초 안에 11번째로 보내면 429와 `Retry-After`를 받고, 모델은 불리지 않는다.
- [x] `OpenAiChatModelTests`: 요청 본문의 스키마에 `experienceCandidates`가 있고, 지시에 되묻기 규칙이 들어간다(HTTP는 가짜 서버).
- [x] `PreviewChatModelTests`: 정리 대화에서 숫자가 없는 말에는 후보 없이 결과를 되묻는다. `p95를 820ms에서 140ms로 줄였다`에는 그 문장을 결과로 한 후보 하나를 낸다.
- [x] 실패를 확인하고 구현한 뒤 `./gradlew test` 전체를 돌리고 Swagger UI를 확인한다.
- [x] 커밋: `feat: 서버가 자료를 모으는 AI 채팅 보내기 API`

## Task 5. 후보를 내 경험에 저장하는 API

**파일** — 수정 `backend/src/main/java/com/janovel/domain/chat/api/ChatController.java`, `backend/src/main/java/com/janovel/domain/experience/app/Experiences.java`(가져오기 로직을 서버 안에서 부를 수 있게 연다). 테스트는 `ChatControllerTests`에 더한다.

**API** — `POST /api/chat-messages/{messageId}/experience-candidates`. 본문은 `{keys: [...]}`(0~20개)다.
- `keys`가 비면 상태를 `dismissed`로 바꾸고 경험은 건드리지 않는다.
- `keys`가 있으면 저장해 둔 후보 중 그 `key`만 내 경험에 넣고 상태를 `saved`로 바꾼다.
  - `clientId`는 `"chat-" + messageId + "-" + key`다.
  - 규칙은 가져오기와 같다. 중복 `clientId`는 건너뛰고, 계정당 한도(당시 500개, [MCP 계획](2026-12-09-janovel-mcp.md)에서 1,000개로 변경)를 넘으면 전부 거절한다.
- 이미 `saved`·`dismissed`인 메시지에 다시 보내면 경험을 바꾸지 않고 현재 상태를 돌려준다.
- 응답: `{status, created, skipped}`.
- 오류: `CHAT_NOT_FOUND` 404, `INVALID_REQUEST` 400(없는 key), `EXPERIENCE_LIMIT_EXCEEDED` 400.

- [x] **실패하는 테스트를 먼저 쓴다.**
  - 후보 3개 중 2개를 고르면 경험이 2개 생긴다. `clientId`는 `chat-{메시지 id}-{key}`이고 메시지 상태는 `saved`다.
  - 같은 요청을 다시 보내도 경험은 그대로 2개다.
  - 다른 계정의 메시지면 404다.
  - 빈 `keys`면 `dismissed`이고 경험은 생기지 않는다.
  - 경험을 한도보다 하나 적게 저장한 계정에서 2개를 고르면 400이다. 아무것도 생기지 않고 상태는 `pending`으로 남는다.
  - 대화를 지워도 저장한 경험은 남는다.
- [x] 실패를 확인하고 구현한 뒤 `./gradlew test` 전체를 돌린다.
- [x] 커밋: `feat: 채팅에서 나온 경험 후보 저장`

## Task 6. 레퍼런스 조사와 보고 (사용자 확인 필요)

**산출물** — `docs/design/2026-12-08-ai-chat-references.md`. 캡처는 `_workspace/design-references/ai-chat/`에 둔다.

- [x] 레퍼런스 8~12개를 찾는다. 현재 공개 화면과, 날짜가 확인되는 최근 개편 자료를 우선한다. 다음 네 갈래를 다룬다.
  1. **STAR 경험 입력:** 경험을 상황·역할·행동·결과로 나눠 쓰는 화면.
  2. **채팅 안의 확인 카드:** AI가 제안한 항목(기억, 일정, 할 일 등)을 대화 안에서 고르고 저장하거나 버리는 화면.
  3. **AI와 정리하기:** 문서·목록 화면 옆이나 위에서 AI가 질문하며 사용자의 이야기를 항목으로 정리하는 화면.
  4. **개인 설정:** AI에게 줄 선호(직무, 문체)를 적는 설정 화면.
- [x] 레퍼런스마다 출처 주소, 확인 날짜, 배치와 흐름에서 가져올 점과 가져오지 않을 점을 적는다.
- [x] 현재 화면을 캡처한다. 작성 화면의 AI 채팅과 내 경험 화면을 1440·390px로 찍는다.
- [x] 안을 적는다. 안마다 대표 레퍼런스와 추천을 단다.
  - STAR 입력 칸 배치
  - 후보 카드 모양: 미리보기 행을 그대로 쓸지, 접어 둘지
  - 내 경험에서 **AI와 정리하기**를 여는 자리: 오른쪽 패널, 전체 화면 대화, 입력 패널 안 중 무엇인지
  - 설정을 여는 방식: 계정 메뉴의 모달인지, 별도 화면인지
- [x] 특정 서비스를 베끼지 않는다. 로고, 이름, 일러스트, 색 조합, 문구는 가져오지 않는다. 티오의 경험 화면은 참고만 한다.
- [x] **멈추고 사용자에게 문서를 보여 준다.** 2026-12-09 사용자 확인 후 Task 7을 시작했다. [채택한 화면 방향](../../design/2026-12-08-ai-chat-references.md)

## Task 7. 내 경험 입력 화면과 개인 설정 화면

**파일**
- 수정: `frontend/src/pages/Experiences.jsx`, `frontend/src/pages/experiences.css`, `frontend/src/components/CareerLayout.jsx`(계정 메뉴에 **설정**)
- 생성: `frontend/src/settings.js`(`settingsKey`, `settingsApi`), `frontend/src/use-settings.js`, `frontend/src/components/SettingsDialog.jsx`(Task 6에서 별도 화면을 골랐으면 그 화면)
- 테스트: `frontend/test/{experiences,settings}.test.js`

배치는 Task 6에서 사용자가 고른 안을 따른다. 동작은 아래로 정해 둔다.
- 경험·프로젝트 입력은 STAR 네 칸을 함께 보인다. 목록 행에는 입력된 내용만 표시한다.
- 분류를 바꿀 때 새 분류에 없는 칸에 값이 있으면 확인을 받는다.
- 설정은 희망 직무·문체 선호 두 칸과 **저장** 버튼이다. 409를 받으면 입력을 남긴 채 "최신 내용 불러오기"를 보인다.

- [x] **실패하는 테스트를 먼저 쓴다.**
  - 경험을 학력으로 바꾸면, 상황·역할/과제·행동·결과가 지워진다는 확인이 뜬다. 취소하면 그대로다.
  - 결과가 비어 있고 행동을 입력한 경험은 목록에 행동 요약이 보인다.
  - 설정이 409를 받아도 입력이 남는다.
- [x] 구현하고 `npm --prefix frontend test`, `npm --prefix frontend run build`를 실행한다.
- [x] 브라우저(1440·390px)에서 확인한다.
  - 경험을 추가·수정·삭제하고 분류를 바꾼다.
  - 설정을 저장하고 새로고침해도 남는다.
  - 키보드만으로 입력하고 저장한다.
- [x] 커밋: `feat: 내 경험 STAR 입력과 개인 설정 화면`

## Task 8. 작성 화면 채팅을 서버 대화로 바꾸기

**파일**
- 생성:
  - `frontend/src/chat-api.js`: `chatKey(thread)`, `chatApi(send)`의 `list`·`send`·`clear`·`resolveCandidates`
  - `frontend/src/use-chat.js`: `useChat(thread) → {query, send, clear, resolveCandidates, pending, failure, retry}`
  - `frontend/src/components/ExperienceCandidates.jsx`
- 수정:
  - `frontend/src/components/use-writing-chat.js`, `frontend/src/components/AIChat.jsx`, `frontend/src/pages/Editor.jsx`
  - `frontend/src/main.jsx`: `chatMessages` Map과 `saveMessages`를 없앤다.
  - `frontend/src/components/ExperienceSelectionPreview.jsx`: 길이 초과 안내를 더한다.
  - `frontend/src/components/ContextImport.jsx`: 미리보기 행을 `ExperienceCandidates`와 함께 쓰도록 나눈다.
- 삭제: `frontend/src/writing-chat-preview.js`, `frontend/test/writing-chat-preview.test.js`(예시 규칙은 Task 4의 `PreviewChatModelTests`로 옮겼다), `VITE_WRITING_AI` 분기
- 테스트: `frontend/test/chat-api.test.js`, `frontend/test/experience-selection-preview.test.js`

**인터페이스**
- `thread`는 `{questionId}` 또는 `'experience'`다. 캐시 키는 다음과 같다.
  - `chatKey({questionId}) = ['chat', 'question', questionId]`
  - `chatKey('experience') = ['chat', 'experience']`
- `send({clientId, kind, text, baseText, source, experienceIds})`
  - 성공하면 응답의 두 메시지를 그 `thread` 캐시 끝에 붙인다. 같은 `clientId`가 이미 있으면 붙이지 않는다.
  - 실패하면 `failure`에 같은 `clientId`를 남겨, **다시 시도**가 같은 `clientId`로 보낸다.

- [x] **실패하는 테스트를 먼저 쓴다.**
  - `chatApi`가 문항 대화와 정리 대화의 경로·본문을 맞게 만든다. 초안 요청에는 경험 id만 가고 경험 내용은 가지 않는다.
  - 다시 시도는 처음과 같은 `clientId`로 보낸다. 응답을 두 번 받아도 대화에는 한 번만 붙는다.
  - 초안 요청이 `CHAT_EXPERIENCE_TOO_LONG`으로 거절되면 고른 경험이 그대로 남고 "고른 경험이 너무 길어 한 번에 보낼 수 없어요."가 보인다.
  - 후보 카드: 이미 있는 제목은 처음부터 선택이 해제된다. `saved`·`dismissed` 메시지에서는 카드 대신 결과 한 줄이 보인다.
- [x] 구현한다.
  - 문항을 열면 서버 대화를 불러온다. 불러오지 못하면 채팅 칸에 오류와 **다시 시도**를 보이고, 본문 작성은 막지 않는다.
  - 응답이 오기 전에 다른 문항으로 옮기면 답은 요청한 문항의 캐시에만 붙인다. 초안을 본문에 넣는 기존 규칙은 그대로 둔다(요청한 버전이 열려 있고 본문이 비었을 때만 넣는다).
  - `responder === 'preview'`인 답에는 지금처럼 "예시"를 단다.
  - 채팅 머리에 **대화 지우기** 아이콘 버튼을 두고, 누르면 확인 창을 띄운다.
  - `DraftStarter`·`ExperienceDraftDialog`의 `import.meta.env.DEV` 조건을 없앤다.
- [x] `npm --prefix frontend test`와 `npm --prefix frontend run build`를 실행한다.
- [x] 브라우저에서 확인한다. 개발 계정으로, 키 없이 예시 응답을 쓰고, 1440·390px에서 본다.
  - 초안을 받고 새로고침해도 대화와 "사용한 경험"이 남는다.
  - 채팅에서 "작년에 결제 오류를 줄였다"처럼 말하면 AI가 되묻는다. 숫자를 더해 답하면 후보 카드가 뜬다.
  - 후보를 저장하면 내 경험에 생긴다.
  - 위 "리뷰에서 확인할 조건"의 1·4·5행.
- [x] 커밋: `feat: 작성 화면 AI 채팅을 서버 대화로 전환`

## Task 9. 내 경험의 AI와 정리하기

**파일** — 수정 `frontend/src/pages/Experiences.jsx`, `frontend/src/pages/experiences.css`. 생성 `frontend/src/components/ExperienceChat.jsx`. 테스트는 `frontend/test/experience-chat.test.js`.

자리와 모양은 Task 6에서 사용자가 고른 안을 따른다. 동작은 아래로 정해 둔다.
- 내 경험 화면 머리의 **가져오기**·**경험 추가** 옆에 **AI와 정리하기**를 둔다. 경험이 0개일 때의 빈 화면에도 같은 입구를 둔다.
- 대화는 `useChat('experience')`를 쓰고, 후보 카드는 Task 8의 `ExperienceCandidates`를 쓴다. 저장하면 경험 목록 캐시를 갱신한다.
- 첫 화면의 안내는 한 줄이다: "경험을 편하게 말해 주세요. 빠진 내용은 AI가 물어볼게요."

- [x] **실패하는 테스트를 먼저 쓴다.**
  - 후보를 저장하면 경험 목록에 그 항목이 생긴다(캐시 갱신).
  - 대화를 지워도 저장한 경험은 남는다.
- [x] 구현하고 `npm --prefix frontend test`, `npm --prefix frontend run build`를 실행한다.
- [x] 브라우저(1440·390px)에서 확인한다.
  - 경험 하나를 두세 번 주고받으며 정리해 저장한다.
  - 새로고침한 뒤에도 대화와 저장 상태가 남는다.
  - 키보드만으로 후보를 고르고 저장한다.
- [x] 커밋: `feat: 내 경험에서 AI와 경험 정리`

## Task 10. 실제 모델 확인과 문서

- [x] **승인된 총 10회 이내에서** `OPENAI_API_KEY`로 실제 모델을 켜고, 가상 지원자 데이터로 확인한다.
  - 초안, 일반 채팅, 정리 대화를 각각 한 번 이상 보낸다.
  - 되묻기가 한 번에 한두 가지인지, 말하지 않은 수치가 후보에 들어가지 않는지, 응답 시간이 얼마인지 적는다.
  - 결과는 의사결정 로그에 남긴다.
- [x] 현재 상태 문서를 고친다. 검색 키워드는 `내 맥락`, `context-items`, `#/context`, `VITE_WRITING_AI`, `writing-chat`, `local 프로필에서만`, `예시 응답`, `화면 메모리`, `쓰던 AI`다.
  - [제품 기획](../../planning/01-product-plan.md)의 현재 구현과 공유용 [index.html](../../planning/index.html)
  - [AI 방향과 연결](../../planning/05-local-agent-chat-review.md)의 현재 구현 링크
  - [요청 제한](../../planning/13-request-limits.md): AI 채팅 1분 10회
  - [설계 원문의 서버에 없는 데이터](../../planning/15-server-source-frontend.md#서버에-없는-데이터): 대화가 서버로 옮겨졌다.
  - [프론트 가이드](../../../frontend/README.md)·[백엔드 가이드](../../../backend/README.md): `VITE_WRITING_AI`를 없앴다. 키가 없을 때 `local`은 예시 응답을 준다.
- [x] 의사결정 로그에 남기고 커밋한다: `docs: 내 경험 개편과 JaNovel AI 채팅 반영`

## Task 11. A3 실험 (사용자)

- [x] 사용자가 실제 ChatGPT·Claude에서 붙여넣기로 경험을 가져온다. 두 AI의 답이 형식 오류 없이 미리보기에 뜨면 A2 통과로 적는다.
- **생략 (2026-12-09, 사용자 결정).** 실제 경력으로 진행하려던 다음 비교는 수행하지 않았다. 같은 문항에서 경험·설정을 넣은 초안·첨삭과 넣지 않은 결과를 비교하는 실험이다([개인 맥락 효과](../../planning/02-critical-review.md#다른-사용자와-ai-평가) 기준).
  - 넣은 쪽은 JaNovel 화면에서 받는다.
  - 넣지 않은 쪽은 `_workspace/`의 시험 코드로 같은 모델에 같은 지시로 보낸다.
  - 실제 경력이 들어가므로 결과 원문은 저장소에 넣지 않는다.
- [x] [AI 실험 기록](../../planning/11-ai-experiments.md)에 A2 형식 통과와 실제 경력 A3 생략을 기록했다.
