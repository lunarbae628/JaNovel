import React, {useRef, useState} from 'react';
import {ArrowDown, ArrowUp, Plus, Trash2} from 'lucide-react';
import {statusGroups, statusMenu} from '../applications-query.js';
import {serverErrorMessage} from '../server-errors.js';
import Dropdown from './Dropdown.jsx';
import {IconButton, Modal, Notice} from './UI.jsx';
import {statusOptionLabel} from './StatusChip.jsx';

const colors = [
  ['gray', '회색'], ['blue', '파랑'], ['purple', '보라'], ['green', '초록'],
  ['ochre', '황토'], ['pink', '분홍'], ['red', '빨강'],
].map(([color, label]) => ({value: color, label, color}));

function saveOnEnter(event, save) {
  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
    event.preventDefault();
    save();
  }
}

function StatusListRecovery({actions}) {
  return actions.refreshFailed && <Notice type="error">
    상태 목록을 다시 받지 못했어요.{' '}
    <button type="button" className="text-button" disabled={actions.refreshing}
      onClick={() => void actions.refresh()}>다시 불러오기</button>
  </Notice>;
}

function MoveStatus({status, statuses, actions, error, busy, onClose, onMove}) {
  const [target, setTarget] = useState('');
  return <Modal title={'지원 건 ' + status.applicationCount + '개를 옮길 상태'} onClose={onClose}
    className="status-move">
    <Dropdown field label="옮길 상태" options={statusMenu(statuses.filter(item => item.id !== status.id)).slice(0, -1)}
      value={target} onChange={setTarget} renderLabel={statusOptionLabel} disabled={busy}/>
    {error && <Notice type="error">{error}</Notice>}
    <StatusListRecovery actions={actions}/>
    <div className="form-actions">
      <button type="button" className="button" onClick={onClose} disabled={busy}>취소</button>
      <button type="button" className="button primary" disabled={!target || busy || actions.refreshing || actions.refreshFailed}
        onClick={() => onMove(Number(target))}>옮기고 삭제</button>
    </div>
  </Modal>;
}

export default function StatusEditor({statuses, actions, onClose}) {
  const [names, setNames] = useState({});
  const [adding, setAdding] = useState(null);
  const [moving, setMoving] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  async function save(request) {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await request();
      return true;
    } catch (error) {
      setError(error.code?.startsWith('STATUS_') ? error.message : serverErrorMessage(error));
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function close() {
    if (!pending.current) onClose();
  }

  function update(status, change) {
    const {name, color, group} = status;
    return save(() => actions.update(status.id, {name, color, group, ...change}));
  }

  async function saveName(status) {
    if (names[status.id] === undefined || pending.current) return;
    const name = names[status.id].trim();
    if (name === status.name || await update(status, {name})) {
      setNames(previous => ({...previous, [status.id]: undefined}));
    }
  }

  async function addStatus() {
    if (pending.current) return;
    const name = adding.name.trim();
    if (!name || await save(() => actions.add({name, color: 'gray', group: adding.group}))) {
      setAdding(null);
    }
  }

  function reorder(id, targetId) {
    const ids = statuses.map(item => item.id);
    const from = ids.indexOf(id);
    const to = ids.indexOf(targetId);
    ids[from] = targetId;
    ids[to] = id;
    void save(() => actions.reorder(ids));
  }

  function remove(status) {
    if (status.applicationCount > 0 && statuses.length > 1) {
      setError('');
      setMoving(status);
    } else {
      void save(() => actions.remove(status.id));
    }
  }

  function closeMove() {
    if (pending.current) return;
    setMoving(null);
    setError('');
  }

  if (moving) {
    return <MoveStatus status={moving} statuses={statuses} actions={actions} busy={busy} error={error} onClose={closeMove}
      onMove={async id => {
        if (await save(() => actions.remove(moving.id, id))) setMoving(null);
      }}/>;
  }

  return <Modal title="상태" onClose={close} className="status-editor">
    {error && <Notice type="error">{error}</Notice>}
    <StatusListRecovery actions={actions}/>
    <div className="status-editor-groups" aria-busy={busy}>
      {statusGroups.map(({value: group, label}) => {
        const rows = statuses.filter(status => status.group === group);
        return <section key={group} aria-label={label}>
          <h3>{label}</h3>
          {rows.map((status, index) => <div className="status-editor-row" key={status.id}>
            <Dropdown className="status-editor-color" label={status.name + ' 색'} value={status.color}
              options={colors} renderLabel={statusOptionLabel} disabled={busy}
              onChange={color => {if (color !== status.color) void update(status, {color});}}/>
            <input aria-label={status.name + ' 이름'} value={names[status.id] ?? status.name} readOnly={busy}
              onChange={event => setNames(previous => ({...previous, [status.id]: event.target.value}))}
              onBlur={() => void saveName(status)} onKeyDown={event => saveOnEnter(event, () => void saveName(status))}/>
            <select aria-label={status.name + ' 묶음'} value={status.group} disabled={busy}
              onChange={event => void update(status, {group: event.target.value})}>
              {statusGroups.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
            <div className="status-editor-actions">
              <IconButton label={status.name + ' 위로'} disabled={busy || index === 0}
                onClick={() => reorder(status.id, rows[index - 1].id)}><ArrowUp size={16}/></IconButton>
              <IconButton label={status.name + ' 아래로'} disabled={busy || index === rows.length - 1}
                onClick={() => reorder(status.id, rows[index + 1].id)}><ArrowDown size={16}/></IconButton>
              <IconButton label={status.name + ' 삭제'} disabled={busy || actions.refreshing || actions.refreshFailed}
                onClick={() => remove(status)}>
                <Trash2 size={16}/>
              </IconButton>
            </div>
          </div>)}
          {adding?.group === group
            ? <input autoFocus aria-label={label + ' 새 상태 이름'} placeholder="상태 이름" value={adding.name} readOnly={busy}
                onChange={event => setAdding({...adding, name: event.target.value})}
                onBlur={() => void addStatus()} onKeyDown={event => saveOnEnter(event, () => void addStatus())}/>
            : <button type="button" className="text-button status-editor-add" disabled={busy}
                aria-label={label + ' 상태 추가'} onClick={() => setAdding({group, name: ''})}>
                <Plus size={14} aria-hidden="true"/>추가
              </button>}
        </section>;
      })}
    </div>
  </Modal>;
}
