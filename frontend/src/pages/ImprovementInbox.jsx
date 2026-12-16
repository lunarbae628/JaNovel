import React, {useEffect, useState} from 'react';
import {ChevronRight, Mail, MailOpen} from 'lucide-react';
import {useInfiniteQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {improvementApi, improvementKey, inboxItems, markRead} from '../improvement-requests.js';
import {serverRequest} from '../server-api.js';
import {serverErrorMessage} from '../server-errors.js';
import {Empty, Notice} from '../components/UI.jsx';
import {ServerState} from '../components/ServerState.jsx';
import './improvement-inbox.css';

const date = new Intl.DateTimeFormat('ko-KR', {year:'numeric', month:'numeric', day:'numeric',
  hour:'2-digit', minute:'2-digit', hourCycle:'h23', timeZone:'Asia/Seoul'});

export default function ImprovementInbox() {
  const [unread, setUnread] = useState(false);
  const [denied, setDenied] = useState(false);
  if (denied) return <Empty title="접근 권한이 없어요." action={<a className="button" href="/applications">지원 현황</a>}/>;
  return <InboxList key={String(unread)} unread={unread} setUnread={setUnread} setDenied={setDenied}/>;
}

function InboxList({unread, setUnread, setDenied}) {
  const client = useQueryClient();
  const api = improvementApi(serverRequest());
  const queryKey = [...improvementKey, unread];
  const [open, setOpen] = useState(null);
  const read = useMutation({
    mutationFn:api.read,
    onSuccess:(_, id) => {
      const readAt = new Date().toISOString();
      setOpen(item => item?.id === id ? {...item, readAt} : item);
      client.setQueryData(queryKey, data => markRead(data, id, readAt));
      // 의견 접수로 시작한 재조회가 읽음 처리보다 늦게 끝날 수 있다.
      if (client.isFetching({queryKey})) void client.invalidateQueries({queryKey});
    },
    onError:error => {if ([401,403].includes(error.status)) setDenied(true);},
  });
  const list = useInfiniteQuery({
    queryKey, initialPageParam:null, gcTime:0,
    refetchOnWindowFocus:!read.isPending, refetchOnReconnect:!read.isPending,
    queryFn:({pageParam, signal}) => api.list(unread, pageParam, signal),
    getNextPageParam:page => page.nextBefore,
  });
  const forbidden = [401,403].includes(list.error?.status);
  useEffect(() => {if (forbidden) setDenied(true);}, [forbidden, setDenied]);
  const pages = list.data?.pages ?? [];
  const latest = pages.at(-1);
  const changed = pages.some(page => page.total !== latest.total || page.unread !== latest.unread);
  const {refetch} = list;
  useEffect(() => {
    // 다른 운영자가 앞 페이지의 의견을 읽었을 수도 있어 첫 페이지부터 맞춘다.
    if (changed && !forbidden) void refetch({cancelRefetch:false});
  }, [changed, forbidden, refetch]);
  if (forbidden) return null;

  const items = inboxItems(pages, unread, open);
  const readingBlocked = read.isPending || list.isFetching;
  function toggle(item) {
    if (!item.readAt && readingBlocked) return;
    if (item.id === open?.id) return setOpen(null);
    setOpen(item);
    if (!item.readAt) read.mutate(item.id);
  }
  return <div className="career-content improvement-inbox">
    <header><h1>개선 요청</h1><span>운영자 전용</span></header>
    <div className="improvement-filters" role="group" aria-label="읽음 상태">
      <button aria-pressed={!unread} disabled={read.isPending} onClick={() => setUnread(false)}>전체 {latest && <b>{latest.total}</b>}</button>
      <button aria-pressed={unread} disabled={read.isPending} onClick={() => setUnread(true)}>안 읽음 {latest && <b>{latest.unread}</b>}</button>
    </div>
    <ServerState query={list} onRetry={() => list.refetch()} refreshLabel="개선 요청">
      {read.isError && <Notice type="error">읽음으로 표시하지 못했어요. {serverErrorMessage(read.error)}
        <button className="text-button" disabled={readingBlocked} onClick={() => read.mutate(read.variables)}>다시 시도</button></Notice>}
      <ul className="career-sheet improvement-list">
        {items.map(item => {
          const Icon = item.readAt ? MailOpen : Mail;
          return <li key={item.id}>
            <button aria-expanded={open?.id === item.id} aria-disabled={readingBlocked && !item.readAt}
              className={item.readAt ? '' : 'unread'} onClick={() => toggle(item)}>
              <Icon size={18} aria-hidden="true"/>
              <span><span className="visually-hidden">{item.readAt ? '읽음' : '안 읽음'} </span>{item.content}</span>
              <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
              <ChevronRight size={17} aria-hidden="true"/>
            </button>
          </li>;
        })}
        {!items.length && !list.hasNextPage && <li className="improvement-empty">{unread ? '안 읽은 의견이 없어요.' : '받은 의견이 없어요.'}</li>}
      </ul>
      {list.hasNextPage && <button className="career-button" disabled={readingBlocked}
        onClick={() => list.fetchNextPage()}>더 보기</button>}
    </ServerState>
  </div>;
}
