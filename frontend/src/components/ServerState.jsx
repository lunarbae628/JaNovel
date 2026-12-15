import React from 'react';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {Notice} from './UI.jsx';

export function LoadingScreen({label='불러오는 중', initial=false}) {
  return <div className={initial ? 'app-loading' : 'app-loading is-delayed'} role="status" aria-label={label}>
    <i aria-hidden="true"/>
    <strong aria-hidden="true">JaNovel<span>.</span></strong>
  </div>;
}

export function ServerState({query, onRetry, onReload, children}) {
  if (query.isPending) return <LoadingScreen/>;
  if (!query.isError) return children;

  const conflict = serverErrorKind(query.error) === 'conflict';
  return <>
    <Notice type="error">{serverErrorMessage(query.error)}</Notice>
    <button type="button" className="button" onClick={conflict ? onReload : onRetry}>
      {conflict ? '다시 불러오기' : '다시 시도'}
    </button>
  </>;
}
