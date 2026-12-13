import {useCallback, useEffect, useState} from 'react';

function appPath(path) {
  return /^\/(?![/\\])/.test(path) && !/[\r\n\t]/.test(path);
}

export function readRoute(url = location) {
  const legacy = url.hash.slice(1);
  const path = appPath(legacy) ? legacy : url.protocol === 'file:' ? '/' : url.pathname + url.search;
  // 이전 MCP 링크도 같은 지원 건 상세 화면으로 보낸다. 중첩된 쿼리는 각 화면에서 한 번만 해석한다.
  return path.replace(/^\/applications\/(?=[1-9]\d*(?:\?|$))/, '/application/');
}

export function clickedRoute(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest?.('a[href]');
  if (!link || link.target || link.hasAttribute('download')) return;
  const path = link.getAttribute('href');
  if (appPath(path)) return path;
}

export function useRoute() {
  const [route, setRoute] = useState(() => readRoute());
  const navigate = useCallback((path, {replace = false} = {}) => {
    if (!appPath(path)) return;
    // 단일 HTML로 여는 오프라인 미리보기는 파일 경로를 유지한다.
    const offline = location.protocol === 'file:';
    const target = offline ? '#' + path : path;
    const current = offline ? location.hash : location.pathname + location.search + location.hash;
    if (current !== target) {
      if (replace) history.replaceState(history.state, '', target);
      else history.pushState(null, '', target);
    }
    setRoute(readRoute());
  }, []);

  useEffect(() => {
    function sync() {
      const path = readRoute();
      if (location.protocol !== 'file:' && (location.hash.startsWith('#/') || path !== location.pathname + location.search)) {
        navigate(path, {replace:true});
      } else setRoute(path);
    }
    function follow(event) {
      const path = clickedRoute(event);
      if (!path) return;
      event.preventDefault();
      navigate(path);
    }
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    document.addEventListener('click', follow);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
      document.removeEventListener('click', follow);
    };
  }, [navigate]);
  return [route, navigate];
}
