export function chatKey(thread) {
  return thread === 'experience' ? ['chat', 'experience'] : ['chat', 'question', thread.questionId];
}

const chatPath = thread => thread === 'experience' ? '/api/experience-chat' : '/api/questions/' + thread.questionId + '/chat';

export function chatApi(request) {
  return {
    list: async (thread, options) => (await request('GET', chatPath(thread), undefined, undefined, options)).body,
    async send(thread, {clientId, text, model, kind, baseText, source, experienceIds, action, responder = 'janovel'}) {
      const body = {clientId, text, responder};
      if (model && responder === 'janovel') body.model = model;
      if (thread !== 'experience') Object.assign(body, {kind, baseText, source, experienceIds, action});
      return (await request('POST', chatPath(thread), body, undefined, {timeoutMs:responder === 'codex' ? 88_000 : 80_000})).body;
    },
    clear: thread => request('DELETE', chatPath(thread)),
    resolveCandidates: async (messageId, keys) =>
      (await request('POST', '/api/chat-messages/' + messageId + '/experience-candidates', {keys})).body,
  };
}
