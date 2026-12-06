import React, {useState} from 'react';
import Dropdown from './Dropdown.jsx';
import StatusChip, {statusOptionLabel} from './StatusChip.jsx';

export default function StatusPicker({application, options, onSave, onEdit, ...props}) {
  const [draft, setDraft] = useState(null);
  const current = String(application.statusId);
  return <Dropdown {...props} value={draft ?? current} options={options}
    placeholder={application.status}
    renderLabel={(option, text) => option ? statusOptionLabel(option, text) : <StatusChip>{text}</StatusChip>}
    onChange={value => {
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
