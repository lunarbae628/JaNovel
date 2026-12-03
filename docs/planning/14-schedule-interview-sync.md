# 일정·면접 준비·녹음 서버 연결

2026-12-03 설계 · 2026-12-04 수정 · 구현 뒤 정한 것 반영. 현재 동작은 [제품 기획](01-product-plan.md#현재-구현)을 본다.

## 왜 하나

로드맵 2단계(개인 기능)의 남은 덩어리다. 지원 건, 작성 이력, 제출본은 로그인한 계정에서 서버와 동기화된다. 하지만 일정, 면접 준비, 질문별 녹음은 브라우저에만 있어서 다른 기기나 브라우저에서는 보이지 않았다. [개발 순서](01-product-plan.md#개발-순서와-완료-확인)

## 범위

| 순서 | 묶음 | 옮기기 전 위치 | 서버에 옮길 것 |
|---|---|---|---|
| 1 | 일정 | `store.scheduleItems`, 지원 건의 `events`와 `deadlineDetails` | 개인 일정·체크리스트(반복, 회차별 완료·건너뛰기), 지원 건에 직접 더한 일정, 마감 일정의 제목·메모·색 |
| 2 | 면접 준비 | 지원 건의 `interview` | 예상 질문·답변·근거, 자료 출처, 연습 기록(질문 목록·시간·메모) |
| 3 | 파일 저장소와 녹음 | IndexedDB `interview-audio/<지원 건>/<질문>` | 질문별 녹음. 저장소는 나중에 AI 음성 모의면접의 녹음·전사에도 쓴다 |

**하지 않는다.**
- 공고 첨부 이미지를 서버로 옮기는 일. 같은 저장소를 쓸 수 있지만 이번 범위가 아니다.
- 기존 브라우저 데이터를 옮기는 일. 개발 데이터는 옮기지 않는다.
- 둘러보기(로그인 전)와 예시 지원 건의 동작. 지금처럼 예시 데이터와 IndexedDB 녹음을 브라우저에만 둔다.
- 계정 삭제 API. 아직 없으므로 계정을 지울 때의 파일 처리는 만들지 않는다(3번 지우기).

## 정한 것

| 항목 | 결정 |
|---|---|
| 동기화 방식 | 지원 건과 같다. 브라우저 작업공간에 먼저 저장하고, 입력이 멈추면 바뀐 부분만 서버에 보낸다. 처음 열 때 서버 목록을 받아 합친다. 한 탭만 서버에 올린다(Web Locks). |
| 프론트 저장 모양 | 바꾸지 않는다. `store.scheduleItems`, 지원 건의 `events`·`deadlineDetails`·`interview`를 그대로 두고, 동기화 계층이 서버 모양과 짝을 짓는다. |
| 파일 저장소 | S3 호환 저장소. 개발과 홈서버(집 노트북 배포) 모두 MinIO를 쓰고, 백엔드는 AWS SDK for Java v2로 다룬다. AWS나 다른 S3 호환 저장소로 옮길 때는 설정만 바꾼다. |
| 녹음 범위 | 서버에 올린다. 나중에 모의면접 녹음·전사도 같은 파일 테이블과 저장소를 쓴다. |
| 녹음 주고받기 | 올리기는 백엔드가 받아 저장소에 넣는다. 듣기는 백엔드가 5분짜리 서명 주소를 주고 브라우저가 저장소에서 바로 받는다. |
| 일정 테이블 | 개인 일정과 지원 건 일정을 `schedule_items` 하나에 둔다. 지원 마감은 행으로 저장하지 않고 지원 건의 마감일에서 만든다. |

## 설계

### 1. 일정

개인 일정과 지원 건에 직접 더한 일정(면접·과제 등)을 한 테이블에 둔다. 지원 건 일정은 지원 건을 가리키는 칸만 더 가진다.

- 테이블 `schedule_items`
  - 기본 키는 `id`이고, 사용자 범위 유일 키는 `(user_id, client_id)`다. `client_id`는 브라우저가 만든 id다. 같은 항목을 서버 id로 다시 매핑하지 않게 브라우저 id를 그대로 키로 쓴다.
  - 칸: `application_id`, `kind`(event·task), `type`, `title`, `start_date`, `end_date`, `start_time`, `end_time`, `color`, `note`, `repeat`(none·daily·weekly), `repeat_until`, `completed_dates date[]`, `skipped_dates date[]`, `version`, `updated_at`
  - `application_id`는 개인 일정이면 비우고, 지원 건 일정이면 그 지원 건을 가리킨다. 지원 건을 지우면 그 일정도 함께 지운다(`ON DELETE CASCADE`).
  - `type`(면접·과제·코딩테스트·마감·기타)은 지원 건 일정만 쓴다. 지원 건 일정은 반복하지 않는다.
  - **지원 건 일정은 날짜 없이도 저장한다.** 화면이 날짜 미정 면접을 허용하기 때문이다. 개인 일정은 날짜가 필수다. 시작일과 종료일은 함께 있거나 함께 비어 있다.
  - 화면 규칙(`validateScheduleItem`)과 같은 제약을 DB와 DTO에 둔다. 제목 필수, 종료가 시작보다 빠르지 않음, 반복은 하루 일정만.
- API
  - `GET /api/schedule-items`: 개인 일정과 지원 건 일정을 모두 준다. 지원 건 일정에는 `applicationId`가 있다.
  - `PUT /api/schedule-items/{clientId}`: 만들거나 고친다. 항목마다 버전을 두고, `If-Match` 버전이 다르면 `409 SCHEDULE_CONFLICT`
    - `applicationId`가 내 지원 건이 아니면 `404`다.
    - 만든 뒤에는 `applicationId`를 바꾸지 않는다. 바꾸려 하면 `400 SCHEDULE_APPLICATION_FIXED`다.
  - `DELETE /api/schedule-items/{clientId}`
  - 버전 읽기·비교(`ETag`·`If-Match`)는 지원 건과 같은 `EntityVersion`을 쓴다.
- 일정마다 버전이 따로 있으므로, 다른 탭에서 지원 건 정보를 고쳐도 일정 저장은 충돌하지 않는다.
- 특정 날짜만 고치면 지금처럼 원래 항목에 건너뛸 날짜를 더하고 새 항목을 만든다. 서버에는 두 항목이 각각 저장된다.
- **프론트는 저장 모양을 바꾸지 않는다.** 처음 설계는 지원 건의 `events`를 `store.scheduleItems`로 옮기는 것이었다. 그러면 지원 건 상세, 달력, 면접 화면 세 곳을 함께 고쳐야 한다. 대신 지원 건의 `events`는 그대로 두고, 동기화 계층이 서버의 `schedule_items`(`applicationId` 포함)와 짝을 짓는다. 서버 구조는 설계대로 하나이고, 프론트에는 일정이 두 곳에 있는 구조가 남는다.
  - 마지막으로 맞춘 서버 상태(`scheduleSync`)를 따로 두고 바뀐 항목만 보낸다.
  - 지원 건이 아직 서버 번호를 받지 않았으면 그 일정은 보내지 않고, 받은 다음 회차에 보낸다.
  - 서버에서 지원 건이 지워지면 그 지원 건의 일정도 작업공간에서 지운다.

**지원 마감**은 행으로 저장하지 않는다.

- 지금처럼 지원 건의 `deadline`·`deadline_time`에서 화면이 마감 일정을 만들어 보여 준다. 공고를 만들거나 마감일을 고치면 달력에 바로 반영된다.
- 마감 날짜를 일정 행에도 저장하면 원본이 둘이 되어 한쪽만 바뀔 때 어긋난다. 지원 건 목록의 마감 순 정렬과 임박 표시도 `applications.deadline`을 쓴다.
- 달력에서 바꾼 마감 일정의 제목·메모·색은 `applications`의 `deadline_title`, `deadline_note`, `deadline_color` 칸에 두고 기본 정보 수정(`PUT /api/applications/{id}`)에 넣는다. 날짜를 옮기면 `deadline`·`deadline_time`을 고친다.

### 2. 면접 준비

면접 준비는 답변을 자주 고친다. 지원 건 버전을 같이 쓰면 다른 탭에서 지원 건 정보를 고칠 때마다 충돌이 나므로 따로 버전을 둔다.

- 테이블 `interview_preparations`: `application_id`(기본 키), `source`, `version`, `updated_at`
- 테이블 `interview_questions`: `application_id`, `client_id`, `position`, `prompt`, `basis`, `answer`, `recording_file_id`. 유일 키는 `(application_id, client_id)`다.
- 테이블 `interview_practice_records`: `application_id`, `client_id`, `position`, `created_at`, `duration_seconds`, `mode`, `note`, `questions jsonb`. 질문 목록은 그 시점의 사본이라 JSON으로 둔다.
  - `position`은 보낸 순서다. 화면은 기록을 최신순으로 두는데, `created_at`으로 정렬하면 시각이 같은 기록의 순서가 바뀔 수 있어 받은 순서 그대로 돌려준다.
- API
  - `GET /api/applications/{id}/interview`
  - `PUT /api/applications/{id}/interview {source, questions, records}`: 전체를 바꾼다. 면접 준비 버전 `If-Match`가 다르면 `409 INTERVIEW_CONFLICT`
  - 녹음은 이 요청으로 바꾸지 않는다(3번). 질문을 지우면 그 녹음 파일도 지울 대상이 된다.
- 지원 건 목록·상세 응답에는 면접 준비를 넣지 않는다. 면접 화면을 열 때 읽는다.
  - 면접 화면을 열 때 받는 요청은 지원 건 목록을 한 번 받은 뒤에 보낸다. 처음 목록 받기가 실패했으면 화면을 열거나 다시 시도할 때 목록부터 다시 받는다.
- 충돌이 나면 지원 건과 같이 그 면접 준비의 서버 저장을 멈추고 **최신 내용 불러오기**를 보인다. 서버에 못 붙으면 브라우저에만 저장하고 **다시 시도**를 보인다.

### 3. 파일 저장소와 녹음

- **저장소**
  - 개발 `compose.yaml`에 MinIO를 더한다. 포트는 `127.0.0.1:9100`으로 고정한다. Spring Boot의 Docker Compose 연동은 MinIO 연결 정보를 만들지 않아, 임의 포트면 백엔드가 주소를 알 수 없다. 9100을 다른 프로그램이 쓰면 `.env`의 `JANOVEL_STORAGE_PORT`로 바꾼다.
  - 버킷 하나를 쓰고, 백엔드가 시작할 때 없으면 만든다.
  - 설정은 `janovel.storage.endpoint`, `public-endpoint`, `bucket`, `access-key`, `secret-key`, `region`이다. 비밀값은 `.env`에서 읽는다.
    - `endpoint`는 백엔드가 저장소에 붙는 주소다(예: `http://minio:9000`).
    - `public-endpoint`는 브라우저가 서명 주소로 붙는 주소다. 서명 주소는 이 주소로 만든다. 개발에서는 `127.0.0.1`의 MinIO 포트, AWS S3에서는 비워 SDK 기본 주소를 쓴다.
  - 버킷은 비공개다. 서명 없이 들어온 요청은 저장소가 거절한다.
  - **버킷 CORS는 두지 않는다.** `<audio src>`는 `crossorigin` 속성 없이 다른 출처 파일을 재생할 수 있다. 공식 MinIO는 버킷 CORS API도 지원하지 않는다. 나중에 `fetch`로 파일을 받는 기능이 생기면 MinIO의 `MINIO_API_CORS_ALLOW_ORIGIN`을 쓴다.
  - 홈서버에도 같은 MinIO를 띄운다. 백엔드와 같은 방법(터널이나 리버스 프록시)으로 MinIO의 S3 API에 공개 주소(예: `files.<도메인>`)를 붙인다. MinIO 관리 화면은 외부에 열지 않는다.
- **파일 테이블** `stored_files`
  - 칸: `id uuid`, `user_id`, `purpose`(지금은 `interview_recording`, 나중에 `mock_interview_audio`·`mock_interview_transcript`), `status`(uploading·ready), `object_key`, `content_type`, `size_bytes`, `created_at`, `delete_requested_at`
  - 객체 키는 `users/<user_id>/<purpose>/<uuid>`다. 사용자 이름이나 파일 원래 이름은 키에 넣지 않는다.
  - 저장소에 있는 객체는 모두 이 테이블의 행이 먼저 있다. 행 없이 남는 객체가 생기지 않게 하기 위해서다.
  - `user_id`는 `ON DELETE NO ACTION`이다. 사용자 행을 지울 때 파일 행이 함께 지워져 저장소에 객체만 남는 일을 막는다.
- **올리기**
  - `PUT /api/applications/{id}/interview/questions/{clientId}/recording`(multipart, 파트 `audio`)
  - 허용 형식은 `audio/webm`, `audio/ogg`, `audio/mp4`(뒤의 `;codecs=`는 무시)이고 최대 10MB다. 형식이 다르면 `415 RECORDING_TYPE_UNSUPPORTED`, 크면 `413 RECORDING_TOO_LARGE`다. 저장소에 못 넣으면 `503 STORAGE_UNAVAILABLE`이다.
  - 순서는 이렇다.
    1. 소유권과 형식·크기를 확인한다.
    2. `stored_files`에 `uploading` 행을 넣고 커밋한다.
    3. 저장소에 올린다.
    4. 한 트랜잭션에서 질문 행을 잠그고(`FOR UPDATE`) 이전 파일 id를 읽은 뒤, 행을 `ready`로 바꾸고, 질문의 `recording_file_id`를 바꾸고, 이전 파일에 `delete_requested_at`을 찍는다.
  - 3·4에서 실패하면 그 행에 `delete_requested_at`을 찍는다.
  - 서버가 3과 4 사이에 멈추면 `uploading` 행이 남는다. 예약 작업이 이 행을 정리한다.
  - **올리기와 질문·지원 건 삭제가 겹칠 때.** 면접 준비 저장은 지우는 질문 행을 `DELETE ... RETURNING`으로, 지원 건 삭제는 질문 행을 `SELECT ... FOR UPDATE`로 잠그며 연결된 파일 id를 모은다. 그래서 올리기의 4단계와 삭제가 같은 질문 행을 두고 차례를 기다린다. 삭제가 먼저면 올리기는 질문이 없어 `404`로 끝나고 새 파일에 삭제 요청을 찍는다. 올리기가 먼저면 삭제가 새 파일 id를 보고 삭제 요청을 찍는다. 어느 쪽이든 아무 질문도 가리키지 않는 `ready` 파일이 남지 않는다.
- **듣기**
  - `GET .../recording`은 소유권을 확인한 뒤 `{url, expiresAt}`를 돌려준다. `url`은 5분 동안 유효한 서명 주소다. 녹음이 없거나 내 지원 건이 아니면 `404`다.
  - 브라우저는 이 주소를 `<audio src>`에 바로 넣는다. 구간 이동(Range 요청)은 저장소가 처리한다.
  - 주소가 만료된 뒤 재생하면 새 주소를 다시 받는다.
  - 서명 주소는 MinIO와 S3에서 같은 코드로 만든다. 홈서버에서는 위의 공개 주소가 있어야 한다.
- **올리기를 백엔드에서 받는 이유**
  - 녹음은 10MB 이하라 브라우저가 저장소에 직접 올려도 얻는 것이 적다.
  - 직접 올리면 "다 올렸다"는 확인 요청, 그때 형식·크기를 다시 확인하는 일, 확인 없이 남은 파일 정리가 더 필요하다.
  - 긴 모의면접 녹음을 붙일 때 직접 올리기(서명 주소 업로드)로 바꾼다.
- **지우기**
  - `DELETE .../recording`은 `delete_requested_at`을 찍고 질문과의 연결을 끊는다.
  - 질문이나 지원 건을 지워도 딸린 파일에 삭제 요청을 찍는다.
  - 계정 삭제 API는 아직 없다. 계정 삭제를 만들 때는 그 사용자의 파일에 삭제 요청을 먼저 찍고, 예약 작업이 객체와 행을 지운 뒤 사용자 행을 지운다.
  - 연결을 끊는 변경과 삭제 요청은 같은 트랜잭션에서 남기고, 저장소 삭제는 예약 작업이 나중에 한다(outbox 방식). 별도 outbox 테이블은 두지 않고 `stored_files` 행이 그 역할을 한다.
  - 예약 작업은 매분 돈다. 삭제 요청된 행과 1시간 넘게 `uploading`인 행의 객체를 저장소에서 지우고 행을 지운다. 객체가 이미 없으면 지운 것으로 본다. 저장소 삭제가 실패하면 다음 회차에 다시 한다.
- **화면**
  - 로그인하면 녹음을 서버에 올리고 서명 주소로 재생한다.
  - 녹음은 그 질문이 서버에 저장된 뒤에 올린다. 질문을 방금 만들어 아직 동기화되지 않았으면 면접 준비 저장을 먼저 끝낸다.
  - 올리는 중에는 버튼을 막는다. 실패하면 녹음을 브라우저에 남기고 **다시 시도**를 보인다.
  - 둘러보기와 예시 지원 건은 지금처럼 IndexedDB를 쓴다.

### 스키마와 개발 DB

배포 전이므로 V1에 직접 더하고 [DBML](posting-reference-proposal.dbml)도 맞춘다. 개발 DB를 초기화해야 한다.

## 검증

- **MockMvc**
  - 각 API의 성공, `If-Match` 충돌 `409`, 다른 사용자 자료 `404`, 비로그인 `401`
  - 녹음의 형식·크기 거절(`415`·`413`)
  - 녹음 주소 요청이 다른 사용자의 녹음이면 `404`
  - 일정의 `applicationId`가 다른 사용자의 지원 건이면 `404`, 만든 뒤 바꾸려 하면 `400`
- **통합**
  - 반복 일정의 완료·건너뛰기 날짜 보존
  - 지원 건을 지우면 그 지원 건 일정도 지워짐
  - 지원 건 정보를 고친 뒤에도 그 지원 건 일정 저장이 충돌하지 않음
  - 면접 질문을 지우면 녹음 삭제 요청
  - 녹음 올리기와 질문 삭제가 겹쳐도 남는 파일 없음
  - 녹음 교체 뒤 이전 객체 삭제
  - 저장소 업로드는 성공했는데 DB 저장에 실패하면 객체 삭제
  - 1시간 넘은 `uploading` 행과 객체 정리
  - 저장소 삭제가 실패해도 다음 회차에 다시 지움
  - 서명 주소로 녹음을 받을 수 있고, 서명을 빼거나 바꾸면 거절됨
  - 저장소는 Testcontainers MinIO로 검증한다.
- **프론트 `node:test`**: 동기화 합치기와 보낼 변경 계산
- **브라우저**
  - 개발 계정으로 일정·면접 준비를 만든 뒤 다른 브라우저 컨텍스트에서 같은 계정으로 열어 보이는지 확인한다.
  - 녹음을 올리고 재생·구간 이동·교체·삭제한다.

검증 결과는 [의사결정 로그](../DECISION_LOG.md)에 남긴다.

## 나중에 할 일

- 홈서버 배포 때 PostgreSQL과 MinIO 데이터를 같이 백업하는 방법(외장 디스크 또는 외부 저장소)을 정한다. 노트북 디스크 하나에 모두 있으므로 백업 없이는 함께 잃는다.
- 홈서버 배포 전에 MinIO 이미지를 고정하거나 바꾼다. Docker Hub의 `minio/minio`는 더 이상 새로 올라오지 않는다.
- 계정 삭제를 만들 때 파일 삭제 요청을 먼저 찍는다(3번 지우기).
- 사용자별 저장 용량 상한은 모의면접 녹음을 붙일 때 정한다.
- 모의면접 녹음을 붙일 때 올리기를 서명 주소 업로드로 바꾼다.
- 일정의 반복 종료일이 시작일보다 빠른지, 시작 시간 없이 종료 시간만 있는지는 아직 화면에서만 확인한다. 서버 DTO에도 같은 검사를 둔다.
