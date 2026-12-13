import React from 'react';

export default function CompanyInitial({company}) {
  const initial = Array.from(company.trim())[0] || '·';
  return <b className="company-initial" aria-hidden="true" data-tone={initial.codePointAt(0)%5}>{initial}</b>;
}
