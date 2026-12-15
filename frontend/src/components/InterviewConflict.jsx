import React, {useState} from 'react';
import {copyText, Field, Modal, Notice} from './UI.jsx';

function preparationText({source,questions,records}) {
  const lines = source ? [source] : [];
  questions.forEach(({prompt,answer,answerFlow},index) => {
    lines.push([String(index+1)+'. '+prompt,answer,answerFlow?.join(' → ')].filter(Boolean).join('\n'));
  });
  for (const record of records) {
    lines.push(['연습 기록 · '+new Date(record.createdAt).toLocaleString('ko-KR'),
      ...record.questions.map(q=>q.prompt),record.note].join('\n'));
  }
  return lines.join('\n\n');
}

export default function InterviewConflict({preparation}) {
  const [latest,setLatest] = useState(null);
  const [message,setMessage] = useState('');
  async function compare() {
    setMessage('');
    const result = await preparation.query.refetch();
    if (!result.isError) setLatest(result.data);
  }
  async function copy() {
    try {
      await copyText(preparationText(preparation.value));
      setMessage('내 입력을 복사했어요.');
    } catch {
      setMessage('내 입력을 선택해 직접 복사해 주세요.');
    }
  }
  return <>
    <div className="storage-banner" role="alert">다른 곳에서 면접 준비가 바뀌었어요. 내 입력은 이 탭에 남아 있어요.
      <button onClick={compare} disabled={preparation.query.isFetching}>다시 불러오기</button>
    </div>
    {latest && <Modal wide className="interview-conflict" title="면접 준비 변경 내용 비교" onClose={()=>setLatest(null)}>
      <p>서버 내용을 사용하면 이 탭에서 저장하지 못한 질문, 답변, 키워드와 연습 기록이 사라져요.</p>
      <div className="interview-comparison">
        <Field label="내 입력"><textarea readOnly rows={8} value={preparationText(preparation.value)}/></Field>
        <Field label="서버 내용"><textarea readOnly rows={8} value={preparationText(latest)}/></Field>
      </div>
      {message && <Notice>{message}</Notice>}
      <div className="form-actions">
        <button className="button" onClick={copy}>내 입력 복사</button>
        <button className="button" onClick={()=>setLatest(null)}>내 입력 유지</button>
        <button className="button danger" onClick={()=>preparation.useServer(latest)}>내 입력 버리고 서버 내용 사용</button>
      </div>
    </Modal>}
  </>;
}
