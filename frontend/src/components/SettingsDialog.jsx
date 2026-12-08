import React, {useEffect, useRef, useState} from 'react';
import {useSettings} from '../use-settings.js';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {ServerState} from './ServerState.jsx';
import {Field, Modal, Notice} from './UI.jsx';

export default function SettingsDialog({onClose}) {
  const {query, save} = useSettings();
  const [edited, setEdited] = useState(null);
  const firstField = useRef(null);
  const reloadButton = useRef(null);
  const value = edited ?? query.data;
  const loaded = Boolean(value);
  const conflict = save.isError && serverErrorKind(save.error) === 'conflict';
  const busy = save.isPending || (conflict && query.isFetching);

  useEffect(() => {
    if (loaded) firstField.current?.focus();
  }, [loaded]);
  useEffect(() => {
    if (save.isError && !busy) (reloadButton.current ?? firstField.current)?.focus();
  }, [busy, save.isError]);

  function change(key, text) {
    setEdited({...value, [key]:text});
  }
  async function reload() {
    const latest = await query.refetch();
    if (latest.isSuccess) {
      setEdited(latest.data);
      save.reset();
      firstField.current?.focus();
    }
  }
  function submit(event) {
    event.preventDefault();
    if (!busy && !conflict) save.mutate(value, {onSuccess:onClose});
  }

  return <Modal title="개인 설정" onClose={() => {if (!busy) onClose();}}>
    {value ? <form onSubmit={submit}>
      <Field label="희망 직무"><textarea ref={firstField} readOnly={busy} value={value.targetRole} rows={2} maxLength={1000}
        onChange={event => change('targetRole', event.target.value)}/></Field>
      <Field label="문체 선호"><textarea readOnly={busy} value={value.writingStyle} rows={4} maxLength={2000}
        onChange={event => change('writingStyle', event.target.value)}/></Field>
      {save.isError && <Notice type="error">{serverErrorMessage(save.error)}</Notice>}
      {query.isError && <Notice type="error">{serverErrorMessage(query.error)}</Notice>}
      <div className="form-actions">
        {conflict && <button ref={reloadButton} type="button" className="button" disabled={busy} onClick={reload}>최신 내용 불러오기</button>}
        <button className="button primary" type="submit" disabled={busy || conflict}>{save.isPending ? '저장 중…' : '저장'}</button>
      </div>
    </form> : <ServerState query={query} onRetry={() => query.refetch()}/>}
  </Modal>;
}
