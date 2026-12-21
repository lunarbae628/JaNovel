import React from 'react';
import {LockKeyhole} from 'lucide-react';
import {optionalScopes, workScopes} from '../mcp-api.js';
import {canPrepareInterview, canRequest} from '../mcp-guide.js';
import './scope-guide.css';

function canSelectSubmission(scopes) {
  return scopes.includes('writing.manage') && scopes.includes('submissions.change');
}

export function ScopeGuide({name='사용 중인 AI', scopes, scopeSets=[], showMissing=false}) {
  const candidates = showMissing ? Object.keys(workScopes) : optionalScopes;
  const missing = candidates.filter(scope => !canRequest(scopes,scope));
  const splitInterview = canPrepareInterview(scopes) && !scopeSets.some(canPrepareInterview);
  const splitWriting = canSelectSubmission(scopes) && !scopeSets.some(canSelectSubmission);
  if (!missing.length && !splitInterview && !splitWriting) return null;
  return <>
    {showMissing && missing.length>0 && <div className="missing-scopes" role="group" aria-label="추가 권한 필요">
      <strong><LockKeyhole size={14} aria-hidden="true"/>추가 권한 필요</strong>
      <ul>{missing.map(scope=><li key={scope}>{workScopes[scope][0]}</li>)}</ul>
    </div>}
    <details className="scope-guide">
      <summary>권한을 추가하려면?</summary>
      <div className="scope-steps">
        {!showMissing && missing.length>0 && <p><strong>추가할 수 있는 작업</strong><br/>
          {missing.map(scope=>workScopes[scope][0]).join(' · ')}</p>}
        <ol>
          <li><bdi>{name}</bdi> 설정에서 <strong>JaNovel</strong>을 다시 연결하세요.</li>
          <li>‘허용할 작업’에서 계속 쓸 작업과 새로 맡길 작업을 모두 선택하고 <strong>연결</strong>을 누르세요.</li>
        </ol>
        {splitInterview && <p>제출본으로 면접을 준비하려면 면접 질문·답변과 제출본 조회를 함께 선택하세요.</p>}
        {splitWriting && <p>버전이나 스냅샷을 제출본으로 지정하려면 자소서 작성과 제출본 변경을 함께 선택하세요.</p>}
        <details>
          <summary>원하는 작업이 안 보이나요?</summary>
          <p><bdi>{name}</bdi> 설정에서 JaNovel을 제거한 뒤 다시 추가하세요. 저장한 자소서는 그대로 남아요.</p>
        </details>
      </div>
    </details>
  </>;
}
