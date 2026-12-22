import {useMemo} from 'react';
import {skipToken, useQuery, useQueryClient} from '@tanstack/react-query';
import {chatApi, chatKey} from './chat-api.js';
import {deviceApi, deviceConnectionsKey, effectiveResponder, refreshAfter, responderKey} from './device-api.js';
import {experienceKey} from './experiences.js';
import {serverRequest} from './server-api.js';

function sendFailure(request, error) {
  const message = error.name === 'TimeoutError' ? '답변이 너무 오래 걸려 멈췄어요. 다시 보내 주세요.'
    : error.body?.message || 'AI에 연결하지 못했어요. 다시 시도해 주세요.';
  return {request, message, code:error.code};
}

export function useChat(thread, active = true) {
  const client = useQueryClient();
  const api = useMemo(() => chatApi(serverRequest()), [client]);
  const devices = useMemo(() => deviceApi(serverRequest()), [client]);
  const {data:selected} = useQuery({queryKey:responderKey, queryFn:skipToken});
  // 채팅 패널을 접어도 본문에서 선택한 기기로 초안을 요청할 수 있다.
  const connections = useQuery({
    queryKey:deviceConnectionsKey, enabled:active || selected === 'codex', queryFn:({signal}) => devices.fetchConnections(signal),
    refetchInterval:q => refreshAfter(q.state.data),
  });
  const online = !connections.isError && effectiveResponder('codex', connections.data) === 'codex';
  const responder = online && selected === 'codex' ? 'codex' : 'janovel';
  const key = chatKey(thread);
  const stateKey = [...key, 'request'];
  const modelKey = [...key, 'model'];
  const {data:model = ''} = useQuery({queryKey:modelKey, queryFn:skipToken});
  const query = useQuery({queryKey:key, queryFn:({signal}) => api.list(thread, {signal})});
  // 계정별 QueryClient에 요청도 남겨 문항을 다시 열면 대기·재시도 표시를 이어간다.
  const {data:state} = useQuery({queryKey:stateKey, queryFn:skipToken});
  const currentState = () => client.getQueryData(stateKey);

  async function updateMessages(update) {
    const filter = {queryKey:key, exact:true};
    await client.cancelQueries(filter);
    client.setQueryData(key, update);
    void client.invalidateQueries(filter);
  }

  // 전송을 시작한 경우에만 Promise를 돌려줘 입력창이 즉시 수락 여부를 알 수 있게 한다.
  function send(input) {
    const previous = currentState();
    if (previous?.pending || previous?.clearing) return null;
    const failed = previous?.failure?.request;
    const retryExperience = thread === 'experience' && failed?.text === input.text && failed?.model === input.model &&
      failed?.responder === input.responder;
    const request = {...input, clientId:input.clientId ?? (retryExperience ? failed.clientId : crypto.randomUUID())};
    // 직접 입력한 질문은 전송 직후 입력창에서 지워진다. 다른 요청을 보내도 실패한 질문을 남긴다.
    const retained = (previous?.retained ?? []).filter(item => item.request.clientId !== request.clientId);
    if (thread !== 'experience' && failed?.kind === 'chat' && !failed.action && failed.clientId !== request.clientId) {
      retained.push(previous.failure);
    }
    client.setQueryData(stateKey, {pending:request, retained});
    return exchangeMessages(request, retained);
  }

  async function exchangeMessages(request, retained) {
    try {
      const exchange = await api.send(thread, request);
      await updateMessages((messages = []) => {
        const incoming = [exchange.user, exchange.assistant].filter(
          next => !messages.some(previous => previous.clientId === next.clientId));
        return [...messages, ...incoming].sort((a, b) => a.id - b.id).slice(-200);
      });
      client.setQueryData(stateKey, retained.length ? {retained} : null);
      return exchange;
    } catch (error) {
      if (error.code === 'CHAT_CLEARED') await updateMessages(() => []);
      client.setQueryData(stateKey, {failure:sendFailure(request, error), retained:error.code === 'CHAT_CLEARED' ? [] : retained});
      return null;
    }
  }

  async function clear() {
    if (currentState()?.pending || currentState()?.clearing) throw new Error('대화 요청이 끝난 뒤 지울 수 있어요.');
    const previous = currentState();
    client.setQueryData(stateKey, {clearing:true});
    try {
      await api.clear(thread);
      await client.cancelQueries({queryKey:key, exact:true});
      client.setQueryData(key, []);
      client.setQueryData(stateKey, null);
    } catch (error) {
      client.setQueryData(stateKey, previous ?? null);
      throw error;
    }
  }

  async function resolveCandidates(messageId, keys) {
    const result = await api.resolveCandidates(messageId, keys);
    await updateMessages(messages => messages?.map(message =>
      message.id === messageId ? {...message, candidatesStatus:result.status} : message));
    if (result.status === 'saved') {
      void client.invalidateQueries({queryKey:['insight']});
      await client.invalidateQueries({queryKey:experienceKey, exact:true});
    }
    return result;
  }

  return {
    query, clear, resolveCandidates, clearing:!!state?.clearing, pending:state?.pending ?? null, failure:state?.failure ?? null,
    responder, setResponder:online ? value => client.setQueryData(responderKey, value) : null,
    model:responder === 'codex' ? '' : model, setModel:value => client.setQueryData(modelKey, value),
    send:input => send(model && responder === 'janovel' ? {...input, model, responder} : {...input, responder}),
    retry:() => currentState()?.failure ? send(currentState().failure.request) : null,
    failedMessages:state?.retained ?? [],
    retryMessage:clientId => {
      const failure = currentState()?.retained?.find(item => item.request.clientId === clientId);
      return failure ? send(failure.request) : null;
    },
  };
}
