import React from 'react';

export default function StatusChip({color = 'gray', children}) {
  return <span className="status-chip" data-color={color}><span>{children}</span></span>;
}

export function statusOptionLabel(option, text) {
  return option?.color ? <StatusChip color={option.color}>{text}</StatusChip> : text;
}
