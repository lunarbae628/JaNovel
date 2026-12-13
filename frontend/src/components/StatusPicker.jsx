import React, {useState} from 'react';
import Dropdown from './Dropdown.jsx';
import StatusChip, {statusOptionLabel} from './StatusChip.jsx';

export default function StatusPicker({application, options, onSave, onEdit, onRemove, ...props}) {
  const [draft, setDraft] = useState(null);
  const current = String(application.statusId);
  return <Dropdown {...props} value={draft ?? current} options={onRemove ? [...options,{value:'remove',label:'지원 기록 삭제'}] : options}
    placeholder={application.status}
    renderLabel={(option, text) => option ? statusOptionLabel(option, text) : <StatusChip>{text}</StatusChip>}
    onChange={value => {
      if (value === 'remove') return onRemove(application);
      if (value === 'edit-statuses') {
        onEdit();
        return;
      }
      if (value === current || draft !== null) return;
      setDraft(value);
      const settle = () => setDraft(null);
      void onSave(Number(value), application.version).then(settle, settle);
    }}/>;
}
