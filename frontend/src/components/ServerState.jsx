import React from 'react';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {Notice} from './UI.jsx';

export function ServerState({query, onRetry, onReload, children}) {
  if (query.isPending) return <Notice>불러오는 중</Notice>;
  if (!query.isError) return children;

  const conflict = serverErrorKind(query.error) === 'conflict';
  return <>
    <Notice type="error">{serverErrorMessage(query.error)}</Notice>
    <button type="button" className="button" onClick={conflict ? onReload : onRetry}>
      {conflict ? '다시 불러오기' : '다시 시도'}
    </button>
  </>;
}
