import React, {useEffect, useRef, useState} from 'react';
import {ArrowRight, ChevronDown, ChevronUp, ListOrdered, Pencil, Plus, X} from 'lucide-react';
import {IconButton, Modal, Notice} from './UI.jsx';
import janovelAI from '../assets/janovel-ai.svg';
import './answer-flow.css';

export function FlowKeywords({keywords}) {
  if (!keywords?.length) return null;
  return <span className="flow-keywords" role="list" aria-label="답변 흐름">
    {keywords.map((keyword, index) => <span role="listitem" key={index}>
      {index > 0 && <ArrowRight size={15} aria-hidden="true"/>}<span>{keyword}</span>
    </span>)}
  </span>;
}

export function AnswerFlow({question, supported, suggest, onChange}) {
  const [editing, setEditing] = useState(false);
  const filled = question.answerFlow?.length > 0;
  return <div className="answer-flow">
    <div className="flow-heading">
      <span><ListOrdered size={16} aria-hidden="true"/>답변 흐름</span>
      <button type="button" disabled={!supported} onClick={() => setEditing(true)} aria-label={filled ? '답변 흐름 편집' : '키워드 추가'}>
        {filled ? <><Pencil size={13} aria-hidden="true"/>편집</> : <><Plus size={15} aria-hidden="true"/>키워드 추가</>}
      </button>
    </div>
    {!supported && <small>서버 업데이트 후 키워드를 편집할 수 있어요.</small>}
    <FlowKeywords keywords={question.answerFlow}/>
    {editing && <FlowEditor question={question} supported={supported} suggest={suggest} onClose={() => setEditing(false)}
      apply={keywords => {
        if (JSON.stringify(keywords) !== JSON.stringify(question.answerFlow ?? [])) onChange(keywords);
        setEditing(false);
      }}/>}
  </div>;
}

function FlowEditor({question, supported, suggest, apply, onClose}) {
  const [initial] = useState(question);
  const [rows, setRows] = useState(initial.answerFlow?.length ? initial.answerFlow : ['']);
  const [beforeAI, setBeforeAI] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const list = useRef(null);
  const cancel = useRef(null);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (pending || !request.current) return;
    request.current = null;
    if (document.activeElement === cancel.current) list.current.querySelector('input')?.focus();
  }, [pending]);
  const stale = !supported || initial.answer !== question.answer || initial.prompt !== question.prompt ||
    JSON.stringify(initial.answerFlow ?? []) !== JSON.stringify(question.answerFlow ?? []);
  const keywords = rows.map(row => row.trim()).filter(Boolean);

  function focus(index) {
    requestAnimationFrame(() => list.current?.querySelectorAll('input')[index]?.focus());
  }
  function add() {
    const empty = rows.findIndex(row => !row.trim());
    if (empty >= 0) return focus(empty);
    if (rows.length === 10) return;
    setRows([...rows, '']);
    focus(rows.length);
  }
  function move(index, target) {
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    setRows(next);
    focus(target);
  }
  function remove(index) {
    setRows(rows.length === 1 ? [''] : rows.filter((_, i) => i !== index));
    focus(Math.max(0, Math.min(index, rows.length - 2)));
  }
  function close() {
    request.current?.abort();
    onClose();
  }
  async function extract() {
    const controller = new AbortController();
    request.current = controller;
    cancel.current.focus();
    setPending(true);
    setError('');
    try {
      const result = await suggest(controller.signal);
      if (controller.signal.aborted) return;
      setBeforeAI(rows);
      setRows(result);
    } catch (problem) {
      if (controller.signal.aborted) return;
      const message = problem.body?.message;
      setError(typeof message === 'string' && message.trim()
        ? message : '키워드를 추출하지 못했어요. 직접 입력하거나 다시 시도해 주세요.');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const hasAnswer = Boolean(initial.answer.trim());
  return <Modal title="답변 흐름" className="flow-editor" onClose={close}>
    {hasAnswer && <section className="flow-reference" aria-label="현재 답변" tabIndex={0}>
      <h3>{initial.prompt}</h3>
      <p>{initial.answer}</p>
    </section>}
    <div className="flow-fields">
      {!hasAnswer && <p className="flow-question">{initial.prompt}</p>}
      {suggest && hasAnswer && <div className="flow-assist">
        {beforeAI ? <>
          <span role="status">적용하면 키워드가 바뀌어요.</span>
          <button type="button" onClick={() => {setRows(beforeAI); setBeforeAI(null);}}>되돌리기</button>
        </> : <>
          <span role="status">{pending ? '답변에서 키워드를 찾고 있어요…' : '추출할 때만 이 답변을 AI에 보내요.'}</span>
          <button type="button" disabled={pending || stale} aria-busy={pending} onClick={extract}>
            <picture>
              {pending && <source media="(prefers-reduced-motion: no-preference)" srcSet={janovelAI+'#reading'}/>}
              <img src={janovelAI} width="22" height="22" alt=""/>
            </picture>
            {pending ? '추출 중' : 'AI 추출'}
          </button>
        </>}
      </div>}
      {stale ? <Notice type="error">다른 곳에서 질문이 바뀌었어요. 창을 닫고 다시 열어 주세요.</Notice> :
        error && <Notice type="error">{error}</Notice>}
      <div className="flow-rows" ref={list}>
        {rows.map((row, index) => <div className="flow-row" key={index}>
          <span aria-hidden="true">{index + 1}</span>
          <input aria-label={'키워드 ' + (index + 1)} value={row} placeholder="키워드 입력" maxLength={40}
            disabled={pending} onChange={event => setRows(rows.with(index, event.target.value.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/gu, '')))}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              if (index + 1 < rows.length) focus(index + 1);
              else add();
            }}/>
          <IconButton label={index + 1 + '번 키워드 위로'} disabled={pending || index === 0} onClick={() => move(index,index - 1)}>
            <ChevronUp size={17}/>
          </IconButton>
          <IconButton label={index + 1 + '번 키워드 아래로'} disabled={pending || index === rows.length - 1} onClick={() => move(index,index + 1)}>
            <ChevronDown size={17}/>
          </IconButton>
          <IconButton label={index + 1 + '번 키워드 삭제'} disabled={pending} onClick={() => remove(index)}><X size={16}/></IconButton>
        </div>)}
      </div>
      <button type="button" className="flow-add" disabled={pending || rows.length === 10} onClick={add}>
        <Plus size={16} aria-hidden="true"/>키워드 추가 <span>{keywords.length}/10</span>
      </button>
    </div>
    <div className="form-actions">
      <button ref={cancel} type="button" className="button" onClick={close}>취소</button>
      <button type="button" className="button primary" disabled={pending || stale || (!keywords.length && !initial.answerFlow?.length)}
        onClick={() => apply(keywords)}>{keywords.length ? '적용' : '모두 지우기'}</button>
    </div>
  </Modal>;
}
