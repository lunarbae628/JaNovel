import React, {useLayoutEffect, useRef} from 'react';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {Notice} from './UI.jsx';

export function LoadingScreen({label='불러오는 중', initial=false, folded=false}) {
  return <div className={initial ? 'app-loading' : 'app-loading is-delayed'} role="status" aria-label={label}>
    <i className={folded?'is-folded':undefined} aria-hidden="true"/>
    <strong aria-hidden="true">JaNovel<span>.</span></strong>
  </div>;
}

export function ServerState({query, onRetry, onReload, refreshLabel, children}) {
  // 이미 표시한 폼만 유지한다. 접근 거부나 삭제로 닫힌 폼은 정상 조회 전까지 다시 열지 않는다.
  const shown = useRef(false);
  const status = query.error?.status;
  const temporary = status == null || status >= 500 || status === 408 || status === 429;
  const keep = refreshLabel && shown.current && query.isRefetchError && temporary;
  const show = !query.isPending && (!query.isError || keep);
  useLayoutEffect(() => { shown.current = show; }, [show]);
  if (query.isPending) return <LoadingScreen/>;
  if (show) return <>
    {keep && <div className="storage-banner" role="alert">{refreshLabel} 정보를 갱신하지 못했어요.
      <button type="button" onClick={onRetry}>다시 시도</button></div>}
    {children}
  </>;

  const conflict = serverErrorKind(query.error) === 'conflict';
  return <>
    <Notice type="error">{serverErrorMessage(query.error)}</Notice>
    <button type="button" className="button" onClick={conflict ? onReload : onRetry}>
      {conflict ? '다시 불러오기' : '다시 시도'}
    </button>
  </>;
}
