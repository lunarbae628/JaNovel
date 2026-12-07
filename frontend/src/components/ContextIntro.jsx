import React from 'react';
import {Modal} from './UI.jsx';
import ImportGuide from './ImportGuide.jsx';

export default function ContextIntro({onClose,onStart}) {
  return <Modal title="쓰던 AI가 아는 내 경험을 가져와요" onClose={onClose} className="context-dialog">
    <ImportGuide/><div className="context-actions"><button className="button" onClick={onClose}>나중에</button>
      <button className="button primary" onClick={onStart}>가져오기 시작</button></div>
  </Modal>;
}
