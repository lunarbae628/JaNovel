import React, {useState} from 'react';
import {createPortal} from 'react-dom';
import {AudioLines, Pencil} from 'lucide-react';
import {FlowKeywords} from './AnswerFlow.jsx';
import {IconButton, Modal, Notice} from './UI.jsx';

export function InterviewAnswers({questions, onSelect}) {
  return <ol className="interview-question-sheet interview-answers" aria-label="예상 질문과 답변">
    {questions.map(({id, prompt, answer, answerFlow, hasRecording}, index) => <li key={id}>
      <header className="interview-card-header">
        <span className="interview-number">{onSelect ? index + 1 : String(index + 1).padStart(2, '0')}</span>
        <h3>{prompt}</h3>
        {onSelect && hasRecording && <AudioLines size={17} role="img" aria-label="녹음 있음"/>}
        {onSelect && <IconButton label={'질문 ' + (index + 1) + ' 답변 편집'} onClick={() => onSelect(id)}>
          <Pencil size={15}/>
        </IconButton>}
      </header>
      {onSelect && <FlowKeywords keywords={answerFlow}/>}
      {answer.trim() ? <p>{onSelect ? answer : answer.trim()}</p> : onSelect && <p className="interview-unwritten">
        {hasRecording ? '녹음만 있는 답변' : '답변 미작성'}
      </p>}
    </li>)}
  </ol>;
}

export function InterviewPdf({title, round, questions, onClose}) {
  const [failed, setFailed] = useState(false);
  const heading = [title, round?.title].filter(Boolean).join(' · ');
  function print() {
    const previous = document.title;
    setFailed(false);
    try {
      document.title = heading + ' 예상 질문';
      window.print();
    } catch {
      setFailed(true);
    } finally {
      document.title = previous;
    }
  }
  return <>
    <Modal title="면접 질문과 답변 PDF 저장" className="interview-modal interview-pdf" showClose={false} onClose={onClose}>
      <p><strong>{heading}</strong></p>
      <p>예상 질문 {questions.length}개와 작성한 답변을 현재 순서대로 내보내요. 녹음은 포함되지 않아요.</p>
      <p>인쇄 창에서 <strong>PDF로 저장</strong>을 선택해 주세요.</p>
      {failed && <Notice type="error">인쇄 창을 열 수 없어요. 브라우저의 인쇄 기능을 확인해 주세요.</Notice>}
      <div className="form-actions">
        <button className="button" onClick={onClose}>닫기</button>
        <button className="button primary" onClick={print}>인쇄 창 열기</button>
      </div>
    </Modal>
    {createPortal(<article className="interview-print">
      <h1>{heading}</h1>
      <InterviewAnswers questions={questions}/>
    </article>, document.body)}
  </>;
}
