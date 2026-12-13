import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Check, Copy} from 'lucide-react';
import {useExperienceInbox} from '../use-experience-inbox.js';
import {InboxPreview, useInboxPreview} from './ExperienceInbox.jsx';
import {PreviewItems} from './ImportPreview.jsx';
import {importPrompt, isDuplicate, parseImport} from '../experience-import.js';
import {serverErrorMessage} from '../server-errors.js';
import {copyText, Field, Modal, Notice} from './UI.jsx';
import ImportGuide, {LiveConnectionGuide} from './ImportGuide.jsx';

const steps = ['프롬프트 복사','답변 붙여넣기','미리보기'];
export default function ContextImport({existing, importItems, onClose, onSaved}) {
  const inbox = useExperienceInbox(true);
  const review = useInboxPreview(inbox.query.data, existing);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {active.current = false;};
  }, []);
  const [step, setStep] = useState(-1);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const previewHeading = useRef(null);
  useEffect(() => {if (step === 2) previewHeading.current?.focus();}, [step]);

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
      if (active.current) onSaved(result);
    } catch (cause) {setError(serverErrorMessage(cause)); setBusy(false);}
  }
  async function copy() {
    try {await copyText(importPrompt); setCopied(true); setError('');}
    catch {setError('아래 요청 문구를 선택해 직접 복사해 주세요.');}
  }
  if (review.items?.length) return <Modal key="inbox" title="받은 경험" className="context-dialog import-preview" showClose={!review.busy}
    onClose={() => {if (!review.busy) review.close();}}>
    <InboxPreview items={review.items} existing={review.existing} inbox={inbox} busy={review.busy} setBusy={review.setBusy}
      onSaved={created => {if (active.current) onSaved({created, skipped:0});}} onClose={review.close}/>
  </Modal>;
  if (step === -1) return <Modal title="내 AI 연결" className="import-tutorial" onClose={onClose}>
    <LiveConnectionGuide onPaste={() => go(0)} onClose={onClose} inbox={inbox}
      onReview={review.open}/>
  </Modal>;
  return <Modal key={step} title="내 경험 가져오기" className={'context-dialog'+(step === 2 ? ' import-preview' : '')} onClose={() => {if (!busy) onClose();}} showClose={!busy}>
    <ol className="import-steps">{steps.map((label,i) => <li key={label} aria-current={i===step ? 'step' : undefined}><span aria-hidden="true">{i<step ? <Check size={12}/> : i+1}</span>{label}</li>)}</ol>
    {step === 0 && <>
      <ImportGuide/>
      <Field label="요청 문구"><textarea readOnly value={importPrompt} rows={4}/></Field>
      <button className="button" onClick={copy}><Copy size={15}/>{copied ? '복사했어요' : '프롬프트 복사'}</button>
    </>}
    {step === 1 && <Field label="AI 답변"><textarea rows={10} value={text}
      placeholder="쓰던 AI의 답을 여기에 붙여 넣어 주세요." onChange={e => {setText(e.target.value); setError('');}}/></Field>}
    {step === 2 && <>
      <div className="import-preview-head">
        <h3 ref={previewHeading} tabIndex={-1}>저장할 경험을 선택하세요</h3>
        <p>제목을 펼쳐 기간과 수치가 맞는지 확인하세요.</p>
      </div>
      <PreviewItems items={preview.items} existing={existing} selected={selected} setSelected={setSelected}
        busy={busy} skipped={preview.skipped}/>
      {selected.length>100 && <Notice>한 번에 100개까지 저장할 수 있어요. 저장할 항목을 줄여 주세요.</Notice>}
    </>}
    {error && <Notice type="error">{error}</Notice>}
    <div className="context-actions import-footer">
      <button className="button" disabled={busy} onClick={() => go(step-1)}>이전</button>
      {step===0 ? <button className="button primary" onClick={() => go(1)}>결과 붙여넣기</button>
        : step===1 ? <button className="button primary" disabled={!text.trim()} onClick={read}>미리보기</button>
        : <button className="button primary" disabled={busy || !selected.length || selected.length>100} onClick={save}>
          {busy ? '저장 중…' : selected.length+'개 저장'}</button>}
    </div>
  </Modal>;
}
