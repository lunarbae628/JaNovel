import Dropdown from './Dropdown.jsx';
import React, {useMemo, useState} from 'react';
import {ArrowRight, ChevronDown, ClipboardList, FileText, Plus, Upload, X} from 'lucide-react';
import {Field, IconButton, Notice} from './UI.jsx';
import {materialExcerpts, materialKinds, materialQuestions, practiceModeLabels, practiceWritingText} from '../interview.js';
import {readMaterialFile} from '../interview-material-file.js';
import {uid, answerLabel} from '../model.js';

export default function InterviewSetup({application, designated, questions, questionsPath, initialMode, expired, readHistory, onStart}) {
  const [mode, setMode] = useState(initialMode);
  const [includeDesignated, setIncludeDesignated] = useState(true);
  const [documents, setDocuments] = useState([]);
  const [kind, setKind] = useState(materialKinds[0]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [reading, setReading] = useState('');
  const [feedback, setFeedback] = useState('');
  const tailored = useMemo(() => {
    const answers = includeDesignated ? designated.map(answer => ({kind: '자기소개서', text: answer.text})) : [];
    return materialQuestions([...answers, ...documents]);
  }, [designated, documents, includeDesignated]);
  const activeQuestions = mode === 'materials' ? tailored : questions;
  const savedName = '작성 중인 글';

  async function addWriting() {
    setReading('writing');
    try {
      const text = await practiceWritingText(application.questions, readHistory);
      if (text.trim()) addDocument(savedName, text, '자기소개서');
      else setFeedback('작성 중인 글에 본문이 없어요.');
    } catch {
      setFeedback('작성 중인 글을 불러오지 못했어요. 다시 시도해 주세요.');
    } finally {
      setReading('');
    }
  }

  function addDocument(name, text, materialKind) {
    if (!materialExcerpts(text).length) {
      setFeedback('질문에 쓸 본문을 찾지 못했어요. 복사할 수 있는 글이 있는 파일을 선택하거나 경험·성과를 붙여 넣어 주세요.');
      return false;
    }
    setFeedback('');
    setDocuments(current => [...current, {id: uid('material'), kind: materialKind, name, text}]);
    return true;
  }

  async function upload(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setFeedback('');
    setReading('file');
    try {
      addDocument(file.name, await readMaterialFile(file), kind);
    } catch (error) {
      setFeedback(error.message || '파일을 열지 못했어요.');
    } finally {
      setReading('');
    }
  }

  return <section className="interview-setup" aria-label="AI 모의면접 설정">
    {expired && <Notice>자료를 다시 추가하면 새 연습을 시작할 수 있어요.</Notice>}
    <div className="practice-configuration career-sheet">
      <fieldset className="practice-modes">
        <legend>연습 방식</legend>
        {Object.entries(practiceModeLabels).map(([value, label]) => {
          const Icon = value === 'expected' ? ClipboardList : FileText;
          return <label className="practice-mode" key={value}>
            <Icon size={19} aria-hidden="true"/>
            <span><strong>{label}</strong><small>{value === 'expected' ? '직접 적은 질문으로 연습' : '자소서나 이력서에서 질문 만들기'}</small></span>
            <input type="radio" name="practice-mode" value={value} checked={mode === value} onChange={() => {setMode(value); setFeedback('');}}/>
          </label>;
        })}
      </fieldset>
      <div className="practice-plan">
        <h2>{mode === 'materials' ? '연습 자료' : '등록한 예상 질문'}</h2>
        {mode === 'materials' && <>
          {designated.length > 0 && <div className="practice-designated">
            <label><input type="checkbox" checked={includeDesignated} onChange={event => setIncludeDesignated(event.target.checked)}/>
              제출 자소서 사용 <span>{designated.length}개</span></label>
            <ul>{designated.map(answer => <li key={answer.questionId}>문항 {answer.number} · {answer.title || answerLabel(answer.label)}</li>)}</ul>
          </div>}
          <details className="practice-extra" open={!designated.length}>
            <summary>다른 자료 추가</summary>
            <div className="practice-upload">
              <Dropdown field label="자료 종류" value={kind} disabled={reading} options={materialKinds} onChange={setKind}/>
              <label className="career-button practice-file">
                <Upload size={15} aria-hidden="true"/>{reading === 'file' ? '파일 읽는 중…' : '파일 추가'}
                <input aria-label="자료 파일 추가" type="file" disabled={reading}
                  accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" onChange={upload}/>
              </label>
            </div>
            <p className="practice-file-hint">PDF·TXT·MD, 파일당 10MB까지 · 텍스트를 선택할 수 있는 PDF</p>
            <div className="practice-material-actions">
              <button className="career-button" aria-expanded={pasteOpen} onClick={() => setPasteOpen(!pasteOpen)}>본문 붙여넣기</button>
              {application.questions.length > 0 && readHistory && <button className="career-button" disabled={reading || documents.some(doc => doc.name === savedName && doc.kind === '자기소개서')}
                onClick={addWriting}><Plus size={14}/>{reading === 'writing' ? '글 불러오는 중…' : '작성 중인 글 추가'}</button>}
            </div>
            {pasteOpen && <div className="practice-paste">
              <Field label={kind + ' 본문'}>
                <textarea autoFocus rows={4} value={draft} maxLength={40000} onChange={event => setDraft(event.target.value)}/>
              </Field>
              <button className="career-button" disabled={!draft.trim()} onClick={() => {
                if (addDocument(kind + ' 본문', draft, kind)) {setDraft(''); setPasteOpen(false);}
              }}>본문 추가</button>
            </div>}
          </details>
          {documents.length > 0 && <ul className="practice-materials">
            {documents.map(doc => <li key={doc.id}>
              <FileText size={17} aria-hidden="true"/><span><strong>{doc.name}</strong><small>{doc.kind}</small></span>
              <IconButton label={doc.name + ' 제거'} onClick={() => setDocuments(current => current.filter(item => item.id !== doc.id))}>
                <X size={16}/>
              </IconButton>
            </li>)}
          </ul>}
          <p className="practice-file-hint">자료는 이번 연습에만 사용해요. 질문에 인용된 부분은 연습 기록에 남아요.</p>
        </>}
        {activeQuestions.length ? <details className="practice-preview" key={mode}>
          <summary>
            <span aria-live="polite">총 {activeQuestions.length}문항</span>
            <span>질문 미리보기</span><ChevronDown size={16} aria-hidden="true"/>
          </summary>
          <ol className="practice-preview-list">
            {activeQuestions.map((item, index) => <li key={item.id}><span aria-hidden="true">{index + 1}</span>{item.prompt}</li>)}
          </ol>
        </details> : <p className="practice-preview-empty" role="status">
          {mode === 'expected' ? '등록한 예상 질문이 없어요.' : '연습에 사용할 자료를 선택하거나 추가해 주세요.'}
        </p>}
        <footer>
          {feedback && <Notice type="error">{feedback}</Notice>}
          {mode === 'expected' && !questions.length ?
            <a className="career-button primary" href={'#' + questionsPath}>예상 질문 추가<ArrowRight size={15}/></a> :
            <button className="career-button primary" disabled={!activeQuestions.length || reading}
              onClick={async () => {try {await onStart({mode, questions:activeQuestions});} catch {setFeedback('면접 준비를 저장하지 못했어요. 다시 시도해 주세요.');}}}>면접 시작<ArrowRight size={15}/></button>}
        </footer>
      </div>
    </div>
  </section>;
}
