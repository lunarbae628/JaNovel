import React, {useState} from 'react';
import {Inbox, Trash2} from 'lucide-react';
import {inboxSelection} from '../use-experience-inbox.js';
import {isDuplicate} from '../experience-import.js';
import {serverErrorMessage} from '../server-errors.js';
import {Modal, Notice} from './UI.jsx';
import {PreviewItems} from './ImportPreview.jsx';

export function InboxPreview({items, existing, inbox, onSaved, onClose, busy, setBusy}) {
  const [choices, setSelected] = useState(() => items.filter(item => !isDuplicate(item, existing)).map(item => item.id));
  const [error, setError] = useState('');
  const {selected, remaining} = inboxSelection(items, choices);

  async function resolve(save) {
    const ids = save ? selected : remaining;
    if (busy || !ids.length) return;
    if (!save && !window.confirm('선택하지 않은 받은 경험 ' + ids.length + '개를 지울까요?')) return;
    setBusy(true);
    setError('');
    try {
      if (save) {
        const result = await inbox.accept(ids);
        onSaved(result.created);
        setSelected([]);
      } else {
        await inbox.discard(ids);
      }
      if (ids.length === items.length) onClose();
    } catch (cause) {
      setError(serverErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <p className="import-hint">선택하지 않은 항목은 받은 경험에 남아요.</p>
    <PreviewItems items={items} existing={existing} selected={selected} setSelected={setSelected} busy={busy} idKey="id"/>
    {error && <Notice type="error">{error}</Notice>}
    <div className="context-actions import-footer">
      {remaining.length > 0 && <button className="import-discard" disabled={busy} onClick={() => resolve(false)}>
        <Trash2 size={15} aria-hidden="true"/>나머지 지우기 ({remaining.length}개)</button>}
      <button className="button primary" disabled={busy || !selected.length} onClick={() => resolve(true)}>
        선택한 {selected.length}개 저장</button>
    </div>
  </>;
}

// 저장·삭제가 끝나기 전에 재조회로 캐시가 비어도 처리 중인 목록은 그대로 둔다.
export function useInboxPreview(data, existing) {
  const [opened,setOpened] = useState(null);
  const [pending,setPending] = useState(null);
  const items = pending?.items ?? (opened && data?.filter(item => opened.has(item.id)));
  return {
    items, existing:pending?.existing ?? existing, busy:Boolean(pending),
    open:rows => setOpened(new Set(rows.map(item => item.id))),
    close:() => setOpened(null),
    setBusy:value => setPending(value ? {items,existing} : null),
  };
}

export default function ExperienceInbox({inbox, existing, onSaved}) {
  const {query} = inbox;
  const {items, existing:prior, busy, setBusy, open, close} = useInboxPreview(query.data, existing);
  if (!query.data && query.isError && !busy) return <Notice type="error">받은 경험을 불러오지 못했어요.{' '}
    <button className="text-button" onClick={() => query.refetch()}>다시 시도</button></Notice>;
  if (!query.data?.length && !busy) return null;
  return <>
    <button className="experience-inbox" disabled={busy} onClick={() => open(query.data)}>
      <Inbox size={17} aria-hidden="true"/>받은 경험 {query.data?.length || items.length}개<span>열기</span>
    </button>
    {!!items?.length && <Modal title="받은 경험" className="context-dialog import-preview" showClose={!busy}
      onClose={() => {if (!busy) close();}}>
      <InboxPreview items={items} existing={prior} busy={busy} setBusy={setBusy} inbox={inbox} onSaved={onSaved} onClose={close}/>
    </Modal>}
  </>;
}
