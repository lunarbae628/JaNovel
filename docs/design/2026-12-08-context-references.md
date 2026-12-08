# 내 맥락 화면과 가져오기 레퍼런스

2026-12-08 · [구현 계획](../superpowers/plans/2026-12-08-personal-context.md) · [승인한 앱 레이아웃](2026-12-06-app-layout-direction.md)

> 아래 숫자 강조 안은 초기 설계 기록이다. 실제 붙여넣기 실험 후 분류별 목록과 접힌 상세로 바꾸었다. [A2 실험 기록](../planning/11-ai-experiments.md#a2-붙여넣기-맥락-가져오기)

## 확인

첫 조사에서 사용자는 레퍼런스가 오래돼 보인다며 최신 웹 제품의 디자인을 참고하고 싶다고 했다. 이번에는 공개 웹 제품 8개의 화면 9개를 골랐다. **사용자가 재선정한 레퍼런스와 아래 세 화면 방향으로 구현을 승인했다.**

[![첫 진입·가져오기·경력 목록의 실제 웹 화면 비교](../../_workspace/design-references/context/modern/overview.png)](../../_workspace/design-references/context/modern/overview.png)

### 1. 첫 진입에서 가져온 뒤의 모습을 먼저 보여 준다

Reactive Resume의 첫 화면을 스크롤하면 흩어진 경력 문구가 이력서 한 장으로 모인다. Tally는 빈 문서의 커서가 놓일 자리에 바로 첫 행동을 둔다. JaNovel에서는 모달 한가운데에 **한 문장이 경험 항목으로 바뀌는 모습**을 보여 주자. 네 장면에서 같은 예시인 ‘응답 시간 820ms → 140ms’를 쓰면, 복사한 답이 마지막에 어디에 저장되는지 따라갈 수 있다. 단순한 창과 문장 조각으로 그리고, 창 바깥의 제목·일시정지·**가져오기 시작**·**나중에**는 고정한다. 네 장면 약 10초와 움직임 줄이기 설정은 기존 계획을 따른다. [스크롤 전](../../_workspace/design-references/context/modern/rx-1.png) · [스크롤 후](../../_workspace/design-references/context/modern/rx-2.png) · [빈 문서의 시작 동작](../../_workspace/design-references/context/modern/tally.png)

### 2. 내 맥락에서는 경험 제목과 결과가 먼저 읽힌다

처음에는 한 열에 모든 항목을 나열하고 누른 행을 펼치는 안을 적용했다. 경험이 많을 때도 전체 구조가 보여야 한다는 후속 요청에 따라 전체 보기에는 분류별 건수와 처음 세 항목을 둔다. 분류를 골라 전체 목록을 보거나 결과·기관 등으로 검색할 수 있다. 추가와 수정은 별도 패널에서 진행하고 모바일에서는 패널이 화면을 채운다. [전체 보기](../../_workspace/design-references/context/library/overview-1440.png) · [맥락 추가](../../_workspace/design-references/context/library/form-1440.png) · [모바일 목록](../../_workspace/design-references/context/library/overview-390.png)

### 3. 가져오기에서는 확인할 숫자 바로 옆에서 고른다

Claude와 Gemini의 가져오기 화면은 사용자가 복사할 요청과 결과를 돌려놓을 위치를 짝지어 보여 준다. JaNovel의 세 단계도 같은 모달에서 앞뒤로 오가게 한다. 마지막 단계에서는 체크박스와 경험 제목을 같은 줄에 놓고, ‘응답 시간 **820ms → 140ms**’처럼 확인할 부분에만 옅은 강조를 준다. 숫자가 들어간 행에는 ‘기간·수치 확인’을 글자로도 표시한다. 같은 제목은 ‘이미 있음’과 함께 선택을 풀고, 모달 하단에는 **선택 3개 저장**처럼 지금 누르는 버튼의 결과를 적는다. 저장에 실패해도 다시 고를 필요가 없어야 한다. [Claude 가져오기](../../_workspace/design-references/context/modern/claude-2.png) · [Gemini 가져오기](../../_workspace/design-references/context/modern/gemini.png) · [FlowResume 검토](../../_workspace/design-references/context/modern/flow.png)

## 화면별 근거

2026-12-08에 공개 웹 화면과 공식 제품 자료를 확인했다. 발표일을 확인한 곳에는 그 날짜를 적었다. ‘현행 웹’은 확인한 날에 직접 열어 본 화면을 뜻한다. 로그인 뒤 기능은 공식 제품 이미지로 확인한 범위를 표시했다.

| 화면 · 시점 | 실제로 본 부분 | JaNovel에 적용할 범위 | 캡처 · 출처 |
| --- | --- | --- | --- |
| Reactive Resume 첫 화면 · 현행 웹 | 스크롤 전에는 짧은 경력 문구가 흩어져 있고, 스크롤한 뒤에는 같은 자리에 완성된 이력서가 보인다. | 입력이 어떤 결과가 되는지 작은 예시로 보여 준다. 긴 스크롤 연출은 4장면 안내에 맞춰 줄인다. | [장면 1](../../_workspace/design-references/context/modern/rx-1.png) · [장면 2](../../_workspace/design-references/context/modern/rx-2.png) · [공개 데모](https://rxresu.me/) |
| Tally 새 문서 · 현행 웹 | 회원가입 전 열 수 있는 빈 편집기에서 제목 아래에 직접 시작·템플릿·가져오기 입구가 모인다. | 빈 맥락 자리에서 바로 가져오거나 직접 추가한다. 오른쪽 위 게시 도구는 가져올 이유가 없다. | [새 문서](../../_workspace/design-references/context/modern/tally.png) · [공개 편집기](https://tally.so/create) |
| Claude 메모리 가져오기 · 공식 도움말 2026-11-02 | 한국어 공개 안내의 1·2단계를 스크롤했다. 프롬프트 복사와 답을 붙일 입력 칸을 한 예시로 보여 준다. | 화면을 떠나기 전과 돌아온 뒤의 행동을 연결한다. JaNovel은 저장 전에 항목과 민감 정보 포함 여부를 사용자가 확인한다. | [1단계](../../_workspace/design-references/context/modern/claude-1.png) · [2단계](../../_workspace/design-references/context/modern/claude-2.png) · [공개 안내](https://claude.com/import-memory) · [도움말](https://support.claude.com/en/articles/12123587-import-and-export-your-memory-from-claude) |
| Gemini 메모리 가져오기 · 2026-03-26 | 공식 발표의 화면 예시에서 복사 버튼이 요청 문장 끝에 있고, 응답 입력 칸 옆에 메모리 추가 동작이 있다. | 조작할 대상 가까이에 버튼을 둔다. 전체 채팅 기록 파일을 옮기는 별도 기능은 제외한다. | [공식 화면 예시](../../_workspace/design-references/context/modern/gemini.png) · [출시 발표](https://blog.google/innovation-and-ai/products/gemini-app/switch-to-gemini-app/) |
| FlowResume 문장 검토 · 2026-11 기능 업데이트 | 공개 제품 데모에서 제안 문장에 색을 쓰고 수락·편집 동작을 바로 아래에 둔다. | 확인할 기간·수치와 선택을 한 항목 안에 둔다. 적합도 점수나 문장 재작성은 붙이지 않는다. | [공개 데모 캡처](../../_workspace/design-references/context/modern/flow.png) · [제품 데모](https://flowresume.io/) · [11월 변경 기록](https://flowresume.io/changelog/) |
| Notion 3.8 변경 이력 · 2026-10-13 | 릴리스 화면에서 변경된 구절에만 색을 얹어 제목과 나머지 본문을 그대로 읽을 수 있다. | 숫자·기간 강조의 범위를 정하는 데 쓴다. JaNovel의 확인 표시가 추가·삭제 또는 오류로 읽히지 않게 문구를 함께 둔다. | [공식 변경 화면](../../_workspace/design-references/context/modern/notion.png) · [3.8 릴리스](https://www.notion.com/releases/2026-10-13) |
| Attio 레코드 상세 · 2026-05-28 | 개편 화면에서 레코드 이름과 핵심 동작이 상단에 모이고, 세부 속성과 활동은 아래에서 나뉜다. | 펼친 경험 제목을 입력 필드 위에 남긴다. 별도 활동 타임라인과 CRM 속성 패널은 제외한다. | [공식 레코드 화면](../../_workspace/design-references/context/modern/attio.png) · [개편 기록](https://attio.com/changelog/2026/record-page-redesign) |
| Linear UI 개편 · 2026-03-12 | 디자인팀의 전후 비교에서 상단 도구와 본문 사이의 강한 구분선이 약해진다. | 분류는 여백으로, 개별 행은 가는 선으로 나눈다. 어두운 테마나 아이콘 전용 탭은 차용하지 않는다. | [공식 전후 비교](../../_workspace/design-references/context/modern/linear.png) · [디자인팀 설명](https://linear.app/now/behind-the-latest-design-refresh) |
| Reactive Resume ‘Remember’ · 현행 웹 | 경험의 상황·행동·결과와, 선택한 사실이 반영된 문장을 옆에 놓는다. 결과 숫자의 근거를 한 화면에서 확인할 수 있다. | 행에는 결과 한 줄을 남기고, 자세히 읽을 때 같은 경험의 내용을 펼친다. 결과물을 나란히 보여 주는 패널은 생략한다. | [공개 데모 캡처](../../_workspace/design-references/context/modern/rx-memory.png) · [Remember](https://rxresu.me/#remember) |

## 현재 JaNovel 화면

격리 PostgreSQL에서 개발 로그인으로 새 계정을 만들어 Chrome에서 확인했다. 지원 건이 0개인 첫 진입을 캡처한 다음 가상의 지원 건과 본문이 빈 문항을 하나 등록했다. 1440×900과 390×844에서 같은 문항을 열었다. 캡처는 Git에서 제외한 [로컬 자료 폴더](../../_workspace/design-references/context/)에 있다.

| 화면 | 1440px | 390px | 배치에 반영할 점 |
| --- | --- | --- | --- |
| 새 계정의 지원 현황 | [첫 진입](../../_workspace/design-references/context/current-first-1440.png) | [첫 진입](../../_workspace/design-references/context/current-first-390.png) | 첫 공고 등록 카드가 본문의 주 동작이다. 첫 안내를 닫은 사람이 바로 등록을 이어 갈 수 있어야 한다. |
| 빈 문항의 작성 시작 | [작성 화면](../../_workspace/design-references/context/current-writing-1440.png) | [작성 화면](../../_workspace/design-references/context/current-writing-390.png) | 본문 자리에서 추천 경험을 읽는다. 맥락이 비었을 때도 바로 이 위치에서 가져오거나 직접 쓰도록 한다. |
| 전체 경험에서 고르기 | [경험 고르기](../../_workspace/design-references/context/current-picker-1440.png) | [경험 고르기](../../_workspace/design-references/context/current-picker-390.png) | 넓은 화면은 왼쪽 목록과 오른쪽 상세를 동시에 볼 수 있다. 작은 화면은 제목과 상세 사이 이동이 길어지므로 가져오기에서는 확인할 수치를 같은 항목에 둔다. |
