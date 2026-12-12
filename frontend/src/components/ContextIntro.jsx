import React from 'react';
import {Modal} from './UI.jsx';

export default function ContextIntro({onClose,onStart}) {
  return <Modal title="쓰던 AI가 아는 내 경험을 가져와요" onClose={onClose} className="context-dialog">
    <p>Claude나 ChatGPT를 연결하거나 AI 답변을 붙여넣고, 저장할 경험을 직접 고르세요.</p><div className="context-actions"><button className="button" onClick={onClose}>나중에</button>
      <button className="button primary" onClick={onStart}>가져오기 시작</button></div>
  </Modal>;
}
