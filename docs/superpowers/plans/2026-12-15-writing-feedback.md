# 자소서 피드백과 AI 채팅 구현 계획

2026-12-15 작성 · 2026-12-16 수정 · [제품 기획](../../planning/01-product-plan.md) · [문항 피드백 설계](../../planning/05-local-agent-chat-review.md)

**목표** 작성 중인 글을 그대로 두고, 문장별 근거 확인과 선택 반영 후 같은 버전에서 개선 여부를 확인한다.
**구성** Spring Boot 문항 채팅, PostgreSQL, React, 기존 AI 수정안 비교 화면을 쓴다.

1. [x] ChatSendController와 ChatSend에서 문항 대화의 feedback, answer, proofread 요청을 구분한다. ChatMaterialsTests에서 본문 누락, 타인 문항, 버전별 경험과 이전 피드백, 재전송과 조회를 검증한다.
2. [x] OpenAiChatModelTests의 로컬 HTTP 응답으로 전용 지시와 모델 선택, 응답 검증을 확인한다. ChatMaterials에서 현재 버전의 자료만 조립하고 ChatSender에서 기존 한도와 저장 트랜잭션을 쓴다. 통합 V2는 운영 V1의 기존 대화를 보존하고 첨삭 열을 비워 둔다.
3. [x] 브라우저 모의 응답으로 구절 이동, 추가 질문 답변, 수정안 검토, 재피드백, 본문이 바뀐 경우와 좁은 화면을 확인한다. AIChat과 Editor에서 문항 대화에만 동작을 추가한다.
4. [x] 실행 가이드와 기획, DBML을 맞춘다. 격리 DB에서 백엔드 테스트와 Swagger를 확인하고 프론트 테스트·빌드·브라우저 테스트로 마무리한다. 실제 모델을 호출하지 않는다.
