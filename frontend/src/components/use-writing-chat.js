import {useChat} from '../use-chat.js';
import {recordKey} from '../model.js';

export default function useWritingChat(questionId, record) {
  const chat = useChat({questionId});
  function request(kind, text, experienceIds = []) {
    const source = recordKey(record);
    const failed = chat.failure?.request;
    // 연결이 끊긴 뒤 같은 입력으로 보내기를 다시 눌러도 서버에 한 쌍만 남긴다.
    if (failed?.kind === kind && (failed.model ?? '') === chat.model && failed.text === text &&
        failed.source === source && failed.baseText === record.text &&
        experienceIds.length === failed.experienceIds.length && experienceIds.every((id, i) => id === failed.experienceIds[i])) {
      return chat.retry();
    }
    return chat.send({kind, text, source, baseText:record.text, experienceIds});
  }
  return {...chat,
    requestDraft:ids => request('draft', '선택한 경험으로 문항에 맞는 초안을 작성해 주세요.', ids),
    requestChat:text => request('chat', text.trim()),
  };
}
