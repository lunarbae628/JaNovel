import React, {useState} from 'react';
import {Copy} from 'lucide-react';
import {ExperiencePreviewRow} from './ExperienceCandidates.jsx';
import {importPrompt, isDuplicate, parseImport} from '../experience-import.js';
import {serverErrorMessage} from '../server-errors.js';
import {copyText, Field, Modal, Notice} from './UI.jsx';
import ImportGuide from './ImportGuide.jsx';

const steps = ['프롬프트 복사','결과 붙여넣기','미리보기'];
export default function ContextImport({existing, importItems, onClose, onSaved}) {
  const [step, setStep] = useState(0);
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
      const result = await importItems(preview.items.filter(item => selected.includes(item.clientId)));
      onSaved(result);
    } catch (cause) {setError(serverErrorMessage(cause)); setBusy(false);}
  }
  async function copy() {
    try {await copyText(importPrompt); setCopied(true); setError('');}
    catch {setError('아래 요청 문구를 선택해 직접 복사해 주세요.');}
  }
  return <Modal title="내 경험 가져오기" className="context-dialog" onClose={() => {if (!busy) onClose();}} showClose={!busy}>
    <ol className="import-steps">{steps.map((label,i) => <li key={label} aria-current={i===step ? 'step' : undefined}>{i+1}. {label}</li>)}</ol>
    {step === 0 && <>
      <ImportGuide/>
      <Field label="요청 문구"><textarea readOnly value={importPrompt} rows={4}/></Field>
      <button className="button" onClick={copy}><Copy size={15}/>{copied ? '복사했어요' : '프롬프트 복사'}</button>
    </>}
    {step === 1 && <Field label="AI 답변"><textarea rows={10} value={text}
      placeholder="쓰던 AI의 답을 여기에 붙여 넣어 주세요." onChange={e => {setText(e.target.value); setError('');}}/></Field>}
    {step === 2 && <>
      <p className="import-count">읽은 항목 {preview.items.length}개{preview.skipped > 0 && ' · 읽지 못한 항목 '+preview.skipped+'개'}</p>
      <div className="import-list">{preview.items.map(item => <ExperiencePreviewRow key={item.clientId} item={item}
        checked={selected.includes(item.clientId)} disabled={busy} duplicate={isDuplicate(item, existing)}
        onChange={checked => setSelected(current => checked ? [...current,item.clientId] : current.filter(id => id!==item.clientId))}/>)}</div>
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
