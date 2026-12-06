# JaNovel 앱 레이아웃 레퍼런스

2026-12-06 · 기준 커밋 `744debd` · [앱 전체 화면 개편 계획 Task 1](../superpowers/plans/2026-12-06-app-layout-redesign.md#task-1-레퍼런스-조사와-보고-사용자-확인-필요)

## 확인

**2026-12-06 확인.** 사용자는 지원 현황에서 목록과 보드를 모두 쓸 수 있게 하고, 제품처럼 보이는 시안을 요청했다. 조밀한 업무 도구형을 바탕으로 같은 화면에 보기 전환을 둔다. 기본값을 목록으로 두고 검색·필터를 공유하는 방식은 시안에서 검토한다.

- 시안에 직접 참고할 레퍼런스는 R1·R6의 메뉴와 최근 항목, R2·R5의 목록 밀도, R3·R4의 상태 보드, R7의 상세·작업 칸, R8의 달력이다. 제외해 달라고 지정한 레퍼런스는 없다.
- 보기 전환을 시안 범위에 넣는다. 조사 당시 카드 드래그와 목록 옆 상세 열기를 보류했다. 이후 카드 드래그는 [디자인 결정](2026-12-06-app-layout-direction.md)에 포함했다. 작성 화면의 앱 메뉴 합류 여부는 Task 2 검토 사항이다.

## 현재 화면

Chromium에서 로컬 개발 계정과 격리 PostgreSQL의 예시 지원 건 4개를 사용했다. 뷰포트는 1440×1000, 2560×1000, 390×844 CSS px이며 배율은 1이다. 일정은 예시 일정이 있는 2026년 11월, 면접은 예상 질문 6개와 제출본 미지정 상태, 공통 자소서는 첫 문항을 만들기 전 상태다. 캡처는 스크롤하기 전 첫 화면이다.

| 화면 | 1440px | 2560px | 390px | 관찰 |
| --- | --- | --- | --- | --- |
| 지원 현황 | [1440](../../_workspace/design-references/current-applications-1440.png) | [2560](../../_workspace/design-references/current-applications-2560.png) | [390](../../_workspace/design-references/current-applications-390.png) | 2560px에서 목록과 일정 영역이 1440px에 머물러 사이드바와 본문 사이가 약 449px 벌어진다. 제목, 공통 자소서, 등록이 한 줄에 붙어 있고 바로 아래에 검색·상태 필터가 이어진다. 390px에서는 메뉴가 위에 오고 일정은 목록 아래로 쌓인다. |
| 공고 상세 | [1440](../../_workspace/design-references/current-detail-1440.png) | [2560](../../_workspace/design-references/current-detail-2560.png) | [390](../../_workspace/design-references/current-detail-390.png) | 전역 메뉴 없이 뒤로 가기 링크로 들어온 화면이 표시된다. 2560px에서 1200px짜리 상세가 가운데 놓인다. 공고 수정은 왼쪽 상단, 자소서 작성은 오른쪽 일정 아래라 두 동작의 위치가 떨어져 있다. 390px에서는 상태와 일정이 공고 본문 뒤에 온다. |
| 공고 등록 | [1440](../../_workspace/design-references/current-posting-1440.png) | [2560](../../_workspace/design-references/current-posting-2560.png) | [390](../../_workspace/design-references/current-posting-390.png) | 전역 메뉴 없이 최대 680px짜리 링크·이미지 입력 화면 전체가 가운데 놓인다. 2560px에서도 입력 양식의 적정 폭을 유지하면서 전역 메뉴와 제목을 같은 앱 틀에서 보여 줄 수 있다. |
| 일정 | [1440](../../_workspace/design-references/current-schedule-1440.png) | [2560](../../_workspace/design-references/current-schedule-2560.png) | [390](../../_workspace/design-references/current-schedule-390.png) | 월간 격자와 아래 주간 일정이 1160px에 머문다. 2560px에서는 메뉴 뒤 양옆으로 약 589px씩 비고, 390px에서는 좁은 일곱 열과 아래 주간 목록을 함께 쓴다. |
| 면접 준비 | [1440](../../_workspace/design-references/current-interview-1440.png) | [2560](../../_workspace/design-references/current-interview-2560.png) | [390](../../_workspace/design-references/current-interview-390.png) | 데스크톱에는 질문 목록·답변·자료가 세 칸으로 보인다. 2560px에서도 세 칸이 1440px에 머물고, 회사명 아래 탭과 자료 버튼은 화면 왼쪽 상단에 모인다. 390px에서 [자료를 열면](../../_workspace/design-references/current-interview-materials-390.png) 질문 목록을 남긴 채 답변 칸 자리를 자료가 대신한다. |
| 작성 | [1440](../../_workspace/design-references/current-writing-1440.png) | [2560](../../_workspace/design-references/current-writing-2560.png) | [390](../../_workspace/design-references/current-writing-390.png) | 자체 도구 모음과 작성 이력·본문·보조 패널로 이미 전체 폭을 쓴다. 2560px에서는 글의 읽기 폭이 유지된다. 390px에서는 글 편집 영역과 도구 모음이 한 화면 폭에 들어온다. |
| 내 공통 자소서 | [1440](../../_workspace/design-references/current-essay-template-1440.png) | [2560](../../_workspace/design-references/current-essay-template-2560.png) | [390](../../_workspace/design-references/current-essay-template-390.png) | 첫 문항을 만들기 전에는 제목과 문항 추가가 최대 900px인 화면에 표시된다. 전역 메뉴가 없어 짧은 빈 상태에서도 화면 전환처럼 느껴진다. |

2560px에서 넓힐 대상은 앱 틀과 표·격자·여러 칸이다. 공고 원문, 제출본, 작성 중인 글처럼 길게 읽는 칸은 계획의 읽기 폭을 유지한다. 제목과 화면의 대표 동작은 헤더에서 먼저 찾을 수 있게 하고, 조회용 필터는 목록이나 달력에 가까이 두는 방향이 맞다. [라우트 분기](../../frontend/src/main.jsx#L128) · [업무 화면 폭](../../frontend/src/career.css#L88) · [등록 화면 폭](../../frontend/src/workspace.css#L122)

## 레퍼런스 10개

스크린샷은 배치와 정보 밀도를 확인하는 출처 자료다. 서비스 이름은 출처를 식별하는 데만 쓴다. JaNovel에는 위치·간격·그룹·크기 차이만 참고하며, 로고·제품명·색 조합·서체·문구는 차용 범위에서 제외한다. 자물쇠가 걸린 제품 화면은 공식 도움말과 제품 소개의 화면 자료를 사용했다. 로컬 캡처는 [`_workspace/design-references/`](../../_workspace/design-references/)에 있다.

| 레퍼런스 | 배치와 밀도 | JaNovel 적용 후보 | 캡처 · 출처 |
| --- | --- | --- | --- |
| R1. 사용자가 공유한 지원 관리 보드 | 왼쪽 메뉴 아래에 최근 프로젝트가 이어지고, 오른쪽은 제목과 도구 줄 아래에서 여러 상태 열이 펼쳐진다. 항목이 없는 열도 제목과 건수로 위치를 알 수 있지만, 비어 있는 열이 많으면 긴 빈 영역이 생긴다. | 공통 앱 틀, 지원 현황. 상태별 보드와 드래그 이동은 별도 검토. | [01-user-reference.png](../../_workspace/design-references/01-user-reference.png) · 사용자 제공 화면. 캡처 계정 정보는 가림. |
| R2. Teal 지원 목록 | 상태 요약을 표 위에 두고 회사·직무·상태를 열로 맞춰 행끼리 쉽게 비교한다. 짧은 행을 반복하면 건수가 늘어도 읽는 순서를 유지할 수 있다. | 지원 현황의 상태 요약과 목록 스캔. | [02-teal-table.png](../../_workspace/design-references/02-teal-table.png) · [공식 Job Tracker 소개](https://www.tealhq.com/tools/job-tracker) |
| R3. Simplify 지원 보드·저장 양식 | 지원 보드는 제목과 대표 동작, 필터, 상태 열 순으로 내려간다. 공고를 보며 입력하는 화면에서는 긴 공고와 짧은 입력 필드가 양쪽으로 나뉜다. | 지원 현황의 헤더, 공고 등록·상세에서 읽기와 입력의 폭 구분. 목록↔보드 전환은 별도 검토. | [03-simplify-board.png](../../_workspace/design-references/03-simplify-board.png) · [03-simplify-form.png](../../_workspace/design-references/03-simplify-form.png) · [공식 사용 가이드](https://simplifyjobs.featurebase.app/en/help/articles/2140179-use-the-job-tracker) |
| R4. Huntr 지원 보드 | 상태 이름·건수·추가 위치가 같은 높이에 반복되고, 카드에는 직무와 회사 같은 짧은 정보가 먼저 나온다. 상태별 건수가 크게 달라져도 열의 시작점은 같다. | 지원 현황의 상태별 묶음·밀도 비교. 기본 화면이 상태별 보드로 바뀌는 안은 별도 검토. | [04-huntr-board.png](../../_workspace/design-references/04-huntr-board.png) · [공식 Job Tracker 소개](https://huntr.co/product/job-tracker) |
| R5. Linear 목록·입력 양식 | 고정 사이드바 안에서 메뉴 묶음을 나누고, 목록은 얇은 제목·필터 줄과 짧은 행을 반복한다. 입력 화면에서는 제목과 본문을 먼저 읽고 부가 속성과 저장에 이르는 순서가 뚜렷하다. | 지원 현황, 공고 등록. 기존 필드와 동작을 유지하며 배치만 참고. | [05-linear-list.png](../../_workspace/design-references/05-linear-list.png) · [05-linear-form.png](../../_workspace/design-references/05-linear-form.png) · [공식 Issues 가이드](https://linear.app/docs/creating-issues) |
| R6. Trello 보드 탐색 사이드바 | 최근 보드와 작업 공간 목록을 왼쪽에 고정하면 본문에 보드가 보이는 상태에서 다음 항목으로 이동할 수 있다. 한 줄씩 나열해 폭을 좁게 유지한다. | 전역 메뉴 아래 최근 작성 배치. 지원 현황을 상태별 보드로 전환하는 안과 독립적이다. | [06-trello-sidebar.png](../../_workspace/design-references/06-trello-sidebar.png) · [공식 탐색 가이드의 고정 사이드바 예시](https://support.atlassian.com/trello/docs/navigation-in-trello/) |
| R7. ClickUp 목록과 상세 패널 | 넓은 목록 옆에 선택 항목 상세를 붙이고, 상세 안을 제목·간단한 속성·긴 설명 순으로 나눈다. 목록의 선택 표시와 상세 제목으로 어디를 읽는지 파악할 수 있다. | 공고 상세의 핵심 필드와 본문 위계, 면접 준비의 질문 선택과 편집 맥락. 지원 목록에서 상세를 새 옆 패널로 여는 동작은 별도 검토. | [07-clickup-detail.png](../../_workspace/design-references/07-clickup-detail.png) · [공식 Task layouts 가이드](https://help.clickup.com/hc/en-us/articles/29665520762647-Task-layouts) |
| R8. Proton Calendar 주간 달력 | 왼쪽의 작은 탐색 영역과 상단의 날짜 이동을 빼면 남은 폭 대부분을 달력 격자가 사용한다. 일정이 없는 시간대는 얇은 격자로만 남겨 날짜와 시간 축을 계속 읽을 수 있다. | 일정. JaNovel의 월간 격자와 주간 목록에서 폭 배분과 도구 위치를 참고. | [08-proton-calendar.png](../../_workspace/design-references/08-proton-calendar.png) · [공식 캘린더 도움말의 주간 화면](https://proton.me/support/calendar-appointment-scheduling) |
| R9. GitHub 나란히 비교 | 상단 도구 줄 아래에 같은 폭의 두 비교 칸을 놓고 대응하는 줄을 같은 높이에 맞춘다. 긴 요소만 각 칸에서 줄바꿈한다. | 작성의 기존 나란히 비교에서 본문 폭과 비교 도구 위치. | [09-github-split.png](../../_workspace/design-references/09-github-split.png) · [공개 PR의 비교 화면](https://github.com/github/docs/pull/47204/files?diff=split) · [공식 비교 방식 안내](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request) |
| R10. Notion 문서 탐색·편집 | 왼쪽 탐색과 오른쪽 문서가 분리되고, 읽는 영역에서는 제목·속성·본문의 크기와 간격이 구분된다. 글 편집 도구를 본문 근처에서 찾을 수 있다. | 내 공통 자소서, 작성, 공고 원문. 제목과 긴 글의 읽기 폭을 앱 전체 폭과 독립적으로 다룬다. | [10-notion-navigation.png](../../_workspace/design-references/10-notion-navigation.png) · [10-notion-editor.png](../../_workspace/design-references/10-notion-editor.png) · [공식 첫 문서 가이드](https://www.notion.com/help/create-your-first-page) |

## Task 2 추가 조사 — 회사 선택과 답변 옆 자료

첫 조사 이후 회사 목록과 면접 자료 탐색을 다시 설계하면서 공식 사이트 여섯 곳의 제품 화면을 더 살폈다. 아래 캡처는 각 사이트가 공개한 예시다.

| 화면 | 관찰한 배치 | 시안에 반영한 판단 | 화면 · 출처 |
| --- | --- | --- | --- |
| R11. Attio 회사 레코드 | 레코드 이름 밑에 정보 종류를 나열해 대상을 바꾸는 곳과 내용을 바꾸는 곳의 높이가 다르다. | 회사는 목록에서 고르고 제출본과 회사 메모는 그 회사의 자료 칸 안에서 고른다. | [화면](../../_workspace/design-references/11-attio.png) · [공식 레코드 가이드](https://attio.com/help/reference/managing-your-data/records/configure-record-pages) |
| R12. Craft 문서 화면 | 좁은 탐색 영역 옆에 문서 제목과 본문 미리보기가 한 단위로 묶인다. 2026년 1월 웹 UI 개편에서 메뉴 간격과 위계를 조정했다. | 회사 자료 한 건은 제목과 본문을 한 장에 둔다. 질문·답변을 쓰는 가운데 칸은 흰 종이처럼 여백을 준다. | [화면](../../_workspace/design-references/12-craft.png) · [공식 웹 UI 개편](https://www.craft.do/blog/craft-update-3-3-7) |
| R13. Readwise Reader 자료 목록 | 항목 이름은 왼쪽 축에 맞고 건수와 날짜는 별도 열에 모인다. 정보가 촘촘해도 이름을 따라 내려가며 찾을 수 있다. | 면접 목록의 회사·직무와 일정·답변 수를 독립된 열로 정렬한다. | [화면](../../_workspace/design-references/13-reader.png) · [공식 자료 탐색 가이드](https://docs.readwise.io/reader/docs/faqs/highlights-tags-notes) |
| R14. Todoist 예정 일정 | 날짜가 가로축을 만들고 일정은 해당 날짜 아래에 놓인다. | 지원 현황에서 가장 가까운 날짜를 진하게 표시하고 나머지 두 날짜는 같은 높이에 놓는다. | [화면](../../_workspace/design-references/14-todoist.png) · [공식 일정 화면 안내](https://www.todoist.com/help/todoist/get-started/plan-your-week-with-the-upcoming-view-OKOg1mR8) |
| R15. Granola 홈 | 예정된 만남은 위에서 날짜와 함께 읽고, 아래에서는 기록 제목을 짧은 행으로 훑는다. | 면접 준비 첫 화면에서 다음 면접 하나는 크게, 나머지 회사는 비교하기 쉬운 목록으로 둔다. | [화면](../../_workspace/design-references/15-granola.png) · [공식 홈 화면 설명](https://docs.granola.ai/help-center/getting-started/granola-101) |
| R16. Slite 자료 선택 | 출처 종류와 그 안의 개별 문서를 같은 선택 영역에서 탐색한다. | 자료 칸의 위치를 유지하고 그 안에서 자료 종류와 문서를 바꾼다. 현재 두 종류에는 검색창 없이 이름을 그대로 노출한다. | [화면](../../_workspace/design-references/16-slite.png) · [공식 자료 선택 화면](https://slite.com/changelog/a-better-way-to-fix-knowledge-gaps) |

## 비교한 방향

| 방향 | 대표 레퍼런스 | 장점 | 비용 |
| --- | --- | --- | --- |
| **A. 조밀한 업무 도구형 · 추천** | R2 Teal, R5 Linear, R7 ClickUp, R8 Proton Calendar | 메뉴와 최근 작성은 고정된 위치에서 찾고, 지원 표·달력·면접 질문 영역은 넓은 폭을 실제 정보에 쓸 수 있다. 현재 목록과 일정 탐색 순서를 살리기 쉽다. | 검색·상태·동작을 모두 좁은 폭에 두면 밀집한다. 390px에서는 도구와 보조 영역을 쌓아 읽는 순서와 터치 영역을 확인해야 한다. |
| **B. 여백 있는 문서형** | R3 Simplify 저장 양식, R9 GitHub, R10 Notion | 제목·요약·긴 글의 관계가 뚜렷하다. 공고 상세·공통 자소서·작성에서 읽는 흐름을 유지하기 좋다. | 목록과 일정까지 같은 여백을 적용하면 한 화면에 보이는 지원 건과 일정 정보가 줄고, 큰 화면에서 다시 가운데로 몰릴 수 있다. |
| **C. 보드 중심형** | R1 사용자 제공 보드, R3 Simplify 보드, R4 Huntr, R6 Trello | 상태별 건수와 분포를 한 번에 보기 쉽다. 정보량이 적은 카드는 상태 열 안에서 빠르게 읽을 수 있다. | 상태가 많은 계정에서 열이 가로로 늘어난다. 카드가 적은 열은 빈 공간이 되고 390px에서는 여러 상태를 동시에 비교하기 어렵다. |

**추천은 A다.** 지원 현황은 회사·직무·일정·상태를 행에서 비교하고, 일정과 면접은 넓어진 폭을 격자와 작업 칸에 바로 쓸 수 있다. 공고 상세·공통 자소서의 긴 문단에는 B의 읽기 폭 원칙을 적용할 수 있다. R1의 메뉴와 최근 항목 배치는 A에도 참고할 수 있다.

## 별도 확인이 필요한 동작

- **상태별 보드 및 목록↔보드 전환** · 회사·직무를 행으로 찾는 방식에 상태 열을 따라 읽는 방식이 추가된다. 상태가 많을 때의 열 탐색과 모바일에서 보이는 범위가 달라진다.
- **드래그로 지원 상태 이동** · 카드를 옮기는 동작이 상태 저장을 일으킨다. 키보드로 옮기는 방법과 서버 저장 실패 시 원래 열로 돌리는 동작이 필요하다.
- **지원 목록 옆에 공고 상세 열기** · 별도 상세 화면으로 이동하던 흐름에 목록과 상세를 함께 보는 방식이 추가된다. 상세 주소로 바로 들어왔을 때와 목록으로 돌아갔을 때의 동작을 정해야 한다.
