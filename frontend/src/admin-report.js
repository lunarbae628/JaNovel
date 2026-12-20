const usd = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', maximumFractionDigits:6});

const cents = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'});

export function cost({calls, costMicrousd}, compact = false) {
  if (!calls) return '$0.00';
  if (costMicrousd == null) return '미산정';
  return (compact && costMicrousd >= 10000 ? cents : usd).format(costMicrousd / 1_000_000);
}

export function averageCost({calls, costMicrousd, unpriced}) {
  const priced = calls - unpriced;
  return priced ? cost({calls:1, costMicrousd:costMicrousd / priced}) : '미산정';
}

export function errorRate({calls, failed, timeouts}) {
  return calls ? Number(((failed + timeouts) * 100 / calls).toFixed(1)) + '%' : '—';
}

export function membersBy(rows, rank) {
  return rows.filter(row => row[rank] != null && row[rank] <= 10).sort((a,b) => a[rank] - b[rank]);
}

// 기능별 횟수가 남아 있어도 월·일 전체와 월 초안 한도를 넘길 수 없다.
export function remainingQuota({effective, usage}, field) {
  const left = key => effective[key] == null ? Infinity : Math.max(0, effective[key] - usage[key]);
  let remaining = Math.min(left(field), left('monthly'));
  if (field.startsWith('daily')) remaining = Math.min(remaining, left('daily'));
  if (field === 'dailyDrafts') remaining = Math.min(remaining, left('monthlyDrafts'));
  if (field === 'daily') {
    const drafts = Math.min(left('dailyDrafts'), left('monthlyDrafts'));
    remaining = Math.min(remaining, drafts + left('dailyChats') + left('dailyExperiences'));
  }
  return remaining === Infinity ? null : remaining;
}
