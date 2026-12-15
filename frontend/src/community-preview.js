import {useEffect, useState} from 'react';

export function usePreviewState(section, initial) {
  const key = 'janovel.preview.' + section;
  const [state, setState] = useState(() => {
    try {
      const saved = {...initial, ...JSON.parse(localStorage.getItem(key))};
      if (section === 'social') {
        // 이전 시연에서 넣은 알림만 제거하고 직접 쓴 대화와 초대는 유지한다.
        const samples = ['request-harin', 'message-j1', 'comment-c1'];
        saved.inbox = saved.inbox.filter(item => !samples.includes(item.id));
      }
      return saved;
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      // Keep the preview usable in memory when browser storage is unavailable.
    }
  }, [key, state]);

  return [state, setState];
}
