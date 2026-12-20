import {effort, model, Notice, paths} from './config.js';

export function buildTurnText({materials, history, request}) {
  return [
    '현재 대화 자료:', JSON.stringify(materials),
    '최근 대화:', JSON.stringify(history),
    '새 요청:', request,
  ].join('\n');
}

export async function startThread(server, rules, check = false) {
  // 검사 전용 턴은 샌드박스 밖 재시도를 요청할 수 없도록 한다. 권한 프로필은 일반 대화와 같다.
  const approvalPolicy = check ? 'never' : 'on-request';
  const started = await server.request('thread/start', {
    cwd: paths.workspace, permissions: 'janovel', approvalPolicy,
    ephemeral: true, model, developerInstructions: rules,
    ...check ? {} : {
      baseInstructions: '제공받은 자료만 사용해 자소서 작성을 돕는다.',
      isolatedDynamicTools: true, dynamicTools: [], environments: [],
    },
  });
  // app-server가 도구 격리를 실제로 적용했을 때만 true를 반환한다.
  if (!check && started.isolatedDynamicTools !== true) {
    throw new Notice('Codex 내장 도구와 외부 도구의 차단을 확인할 수 없어요.');
  }
  if (started.model !== model || started.modelProvider !== 'openai') {
    throw new Notice('지정한 Codex 모델을 사용할 수 없어요.');
  }
  if (started.activePermissionProfile?.id !== 'janovel' || started.instructionSources?.length !== 0 ||
      started.cwd !== paths.workspace || started.sandbox?.type !== 'readOnly' || started.sandbox.networkAccess !== false ||
      started.approvalPolicy !== approvalPolicy || !started.thread?.ephemeral) {
    throw new Notice('Codex 스레드에 전용 권한이 적용되지 않았어요.');
  }

  return started.thread.id;
}

export async function runTurn(server, {rules, text, schema, observe, timeoutMs = 80_000, check = false}) {
  const threadId = await startThread(server, rules, check);
  const completed = Promise.withResolvers();
  const abort = () => completed.resolve(null);
  let finalText = '';
  const off = server.onNotification(({method, params}) => {
    if (params?.threadId !== threadId) return;
    observe?.(method, params);
    const item = params.item;
    if (method === 'item/completed' && item.type === 'agentMessage' && (!item.phase || item.phase === 'final_answer')) {
      finalText = item.text;
    }
    if (method === 'turn/completed') completed.resolve(params.turn);
  });
  server.signal?.addEventListener('abort', abort);
  let timer;
  try {
    let turn;
    try {
      ({turn} = await server.request('turn/start', {
        threadId, input: [{type: 'text', text}], model, effort, outputSchema: schema,
      }));
    } catch {
      server.signal?.throwIfAborted();
      return '';
    }
    timer = setTimeout(abort, timeoutMs);
    const result = await completed.promise;
    server.signal?.throwIfAborted();
    if (!result) {
      await server.request('turn/interrupt', {threadId, turnId: turn.id});
      return '';
    }
    return result.id === turn.id && result.status === 'completed' ? finalText : '';
  } finally {
    clearTimeout(timer);
    server.signal?.removeEventListener('abort', abort);
    off();
    // 스레드는 매번 새로 만든다. 이전 대화의 알림과 자료를 유지하지 않는다.
    server.request('thread/unsubscribe', {threadId}).catch(() => {});
  }
}

export async function runTask(server, payload, {timeoutMs} = {}) {
  const answer = await runTurn(server, {
    rules: payload.rules, text: buildTurnText(payload), schema: payload.schema, timeoutMs,
  });
  let body;
  try { body = JSON.parse(answer); } catch { /* 거절 문장은 그대로 돌려준다. */ }
  if (body && typeof body === 'object' && !Array.isArray(body)) return {kind: 'reply', body};
  const reason = answer.replaceAll('\0', '').trim().slice(0, 2000).replace(/[\uD800-\uDBFF]$/, '');
  return {kind: 'fail', reason: reason || 'Codex가 답을 만들지 못했어요.'};
}
