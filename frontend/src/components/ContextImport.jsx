import React, {useState} from 'react';
import {Copy} from 'lucide-react';
import {contextCategories, contextFields} from '../context-items.js';
import {importPrompt, isDuplicate, needsCheck, parseImport} from '../context-import.js';
import {serverErrorMessage} from '../server-errors.js';
import {copyText, Field, Modal, Notice} from './UI.jsx';
import ImportGuide from './ImportGuide.jsx';

const categoryNames = Object.fromEntries(contextCategories);
const steps = ['프롬프트 복사','결과 붙여넣기','미리보기'];
function highlight(text) {
  return text.split(/(\d+(?:[.,]\d+)*(?:\s?(?:ms|초|건|명|%))?)/g)
    .map((part,i) => i%2 ? <mark key={i}>{part}</mark> : part);
}

export default function ContextImport({existing, importItems, onClose, onSaved}) {
  const [step, setStep] = useState(0);
  const [source, setSource] = useState('chatgpt');
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  function go(next) {setError(''); setStep(next);}
  function read() {
    if (preview?.text === text) {go(2); return;}
    const parsed = parseImport(text);
    if (parsed.error) {setError(parsed.error); return;}
    setPreview({...parsed, text});
    setSelected(parsed.items.filter(item => !isDuplicate(item, existing)).map(item => item.clientId));
    go(2);
  }
  async function save() {
    if (busy || !selected.length || selected.length > 100) return;
    setBusy(true); setError('');
    try {
      const result = await importItems(source, preview.items.filter(item => selected.includes(item.clientId)));
      onSaved(result);
    } catch (cause) {setError(serverErrorMessage(cause)); setBusy(false);}
  }
  async function copy() {
    try {await copyText(importPrompt); setCopied(true); setError('');}
    catch {setError('아래 요청 문구를 선택해 직접 복사해 주세요.');}
  }
  return <Modal title="내 맥락 가져오기" className="context-dialog" onClose={() => {if (!busy) onClose();}} showClose={!busy}>
    <ol className="import-steps">{steps.map((label,i) => <li key={label} aria-current={i===step ? 'step' : undefined}>{i+1}. {label}</li>)}</ol>
    {step === 0 && <>
      <ImportGuide/>
      <Field label="쓰던 AI"><select value={source} onChange={e => setSource(e.target.value)}>
        <option value="chatgpt">ChatGPT</option><option value="claude">Claude</option><option value="other">기타</option>
      </select></Field>
      <Field label="요청 문구"><textarea readOnly value={importPrompt} rows={4}/></Field>
      <button className="button" onClick={copy}><Copy size={15}/>{copied ? '복사했어요' : '프롬프트 복사'}</button>
    </>}
    {step === 1 && <Field label="AI 답변"><textarea rows={10} value={text}
      placeholder="쓰던 AI의 답을 여기에 붙여 넣어 주세요." onChange={e => {setText(e.target.value); setError('');}}/></Field>}
    {step === 2 && <>
      <p className="import-count">읽은 항목 {preview.items.length}개{preview.skipped > 0 && ' · 읽지 못한 항목 '+preview.skipped+'개'}</p>
      <div className="import-list">{preview.items.map(item => <label className="import-row" key={item.clientId}>
        <input type="checkbox" disabled={busy} checked={selected.includes(item.clientId)} onChange={e => setSelected(
          e.target.checked ? [...selected,item.clientId] : selected.filter(id => id!==item.clientId))}/>
        <span className="import-entry"><small>{categoryNames[item.category]}</small><strong>{item.title}</strong>
          {contextFields.slice(1).map(([key,label]) => item[key] && <span className="import-detail" key={key}><b>{label}</b>
            <span>{key==='period' ? <mark>{item[key]}</mark> : ['content','result'].includes(key) ? highlight(item[key]) : item[key]}</span></span>)}
          <span className="import-flags">{needsCheck(item) && <small>기간·수치 확인</small>}
            {isDuplicate(item, existing) && <small>이미 있음</small>}{item.truncated && <small>긴 내용 잘림</small>}</span>
        </span></label>)}</div>
      {selected.length>100 && <Notice>한 번에 100개까지 저장할 수 있어요. 저장할 항목을 줄여 주세요.</Notice>}
    </>}
    {error && <Notice type="error">{error}</Notice>}
    <div className="context-actions import-footer">
      {step>0 && <button className="button" disabled={busy} onClick={() => go(step-1)}>이전</button>}
      {step===0 ? <button className="button primary" onClick={() => go(1)}>결과 붙여넣기</button>
        : step===1 ? <button className="button primary" disabled={!text.trim()} onClick={read}>읽기</button>
        : <button className="button primary" disabled={busy || !selected.length || selected.length>100} onClick={save}>
          {busy ? '저장 중…' : selected.length+'개 저장'}</button>}
    </div>
  </Modal>;
}
