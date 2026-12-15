import React from 'react';
import {optionalScopes, workScopes} from '../mcp-api.js';
import {canPrepareInterview} from '../mcp-guide.js';
import './scope-guide.css';

function canSelectSubmission(scopes) {
  return scopes.includes('writing.manage') && scopes.includes('submissions.change');
}

export function ScopeGuide({scopes, scopeSets=[]}) {
  const missing = optionalScopes.filter(scope => !scopes.includes(scope) &&
    !(scope==='submissions.read' && scopes.includes('submissions.change')));
  const splitInterview = canPrepareInterview(scopes) && !scopeSets.some(canPrepareInterview);
  const splitWriting = canSelectSubmission(scopes) && !scopeSets.some(canSelectSubmission);
  if (!missing.length && !splitInterview && !splitWriting) return null;
  return <details className="scope-guide">
    <summary>추가로 허용할 수 있는 작업</summary>
    {missing.length>0 && <p><strong>{missing.map(scope=>workScopes[scope][0]).join(' · ')}</strong></p>}
    <p>지금 쓰는 기능은 그대로 이용할 수 있어요. 추가 작업이 필요하면 사용 중인 AI에서 JaNovel을 다시 연결하고 원하는 작업을 선택하세요.</p>
    {splitInterview && <p>제출본으로 면접을 준비하려면 면접 질문·답변과 제출본 조회를 함께 선택하세요.</p>}
    {splitWriting && <p>버전이나 스냅샷을 제출본으로 지정하려면 자소서 작성과 제출본 변경을 함께 선택하세요.</p>}
    <p>작업이 보이지 않으면 AI의 연결 설정에서 JaNovel을 제거한 뒤 새로 추가하세요. 저장한 글은 남아요.</p>
  </details>;
}
