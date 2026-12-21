import {useChat} from '../use-chat.js';
import {sameIds} from '../experience-plan.js';
import {recordKey} from '../model.js';

export default function useWritingChat(questionId, record, active, plannedIds = []) {
  const chat = useChat({questionId}, active);
  // 일회성 초안 선택은 유지하되 이 문항의 저장된 배치가 바뀌면 이전 요청은 재시도하지 않는다.
  const previous = chat.failure?.request;
  const failure = previous?.kind === 'draft' && !sameIds(previous.plannedIds ?? [], plannedIds) ? null : chat.failure;
  function request(kind, text, experienceIds = [], action) {
    const source = recordKey(record);
    const failed = failure?.request;
    // 연결이 끊긴 뒤 같은 입력으로 보내기를 다시 눌러도 서버에 한 쌍만 남긴다.
    if (failed?.kind === kind && failed.action === action && failed.responder === chat.responder && (failed.model ?? '') === chat.model && failed.text === text &&
        failed.source === source && failed.baseText === record.text &&
        sameIds(experienceIds, failed.experienceIds)) {
      return chat.retry();
    }
    return chat.send({kind, text, source, baseText:record.text, experienceIds, action,
      plannedIds:kind === 'draft' ? plannedIds : undefined});
  }
  return {...chat, failure, retry:() => failure ? chat.retry() : null,
    requestDraft:ids => request('draft', '선택한 경험으로 문항에 맞는 초안을 작성해 주세요.', ids),
    requestFeedback:again => request('chat', again ? '수정한 글을 다시 검토해 주세요.' : '현재 본문에 피드백을 주세요.', [], 'feedback'),
    answerFeedback:({quote, question}, answer) => request('chat',
      '구절: ' + quote.slice(0,300) + '\n질문: ' + question + '\n답변: ' + answer.trim(), [], 'answer'),
    proofread:() => request('chat', '맞춤법과 띄어쓰기를 확인해 주세요.', [], 'proofread'),
    extractExperiences:() => request('chat', '이 글과 대화에서 내 경험을 추출해 주세요.', [], 'extract'),
    requestChat:text => request('chat', text.trim()),
  };
}
