const REFRESH_LOCK = 'janovel-auth-refresh';
const LOGOUT_EVENT = 'janovel.auth.logout';
const RETURN_PATH = 'janovel.auth.return';
const REFRESH_MARGIN_MS = 60_000;

export const apiOrigin = (import.meta.env?.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
if (apiOrigin && (!apiOrigin.startsWith('https://') || new URL(apiOrigin).origin !== apiOrigin)) {
  throw new TypeError('API 주소는 경로 없는 HTTPS 출처여야 해요.');
}

const defaultLock = (name, run) => globalThis.navigator?.locks
  ? globalThis.navigator.locks.request(name, run) : run();

const signInRequired = () => Response.json({status: 401, error: 'AUTH_REQUIRED', message: '로그인이 필요해요.'},
  {status: 401});

const browserLogoutEvents = {
  subscribe(callback) {
    globalThis.addEventListener?.('storage', event => {
      if (event.key === LOGOUT_EVENT && event.newValue) callback();
    });
  },
  publish() {
    try {
      globalThis.localStorage.setItem(LOGOUT_EVENT, globalThis.crypto.randomUUID());
    } catch {
      // 브라우저 저장소가 차단돼도 이 탭에서는 로그아웃했다.
    }
  },
};

const isConnectionPath = path => /^\/(connect|device)(\?|$)/.test(path);
const isReturnPath = path => typeof path === 'string' && /^\/(?![/\\])/.test(path);

export function createAuth({
  fetch: send = (...args) => globalThis.fetch(...args),
  withLock = defaultLock,
  now = Date.now,
  storage,
  logoutEvents,
  navigate = path => globalThis.location.assign(path),
} = {}) {
  let session = null;
  let generation = 0;
  let refreshing = null;
  let cookieQueue = Promise.resolve();
  const listeners = new Map();
  const user = () => session?.user ?? null;

  function setSession(next, reason) {
    const previousUser = user();
    if (previousUser?.accountId !== next?.user.accountId || reason === 'logout') generation++;
    if (next && previousUser?.accountId === next.user.accountId && previousUser.name === next.user.name
        && previousUser.email === next.user.email && previousUser.role === next.user.role) {
      next.user = previousUser;
    }
    session = next;
    const changed = user() !== previousUser || reason === 'logout';
    for (const [listener, includeRefresh] of listeners) {
      if (changed || (includeRefresh && reason === 'refresh')) listener(user(), reason);
    }
    return user();
  }

  logoutEvents?.subscribe(() => {
    if (session || refreshing) setSession(null, 'logout');
  });

  // 같은 탭에서는 호출 순서를 보존하고, 다른 탭과는 Web Locks로 쿠키 교체를 직렬화한다.
  function withCookieLock(run) {
    const pending = cookieQueue.then(() => withLock(REFRESH_LOCK, run));
    cookieQueue = pending.catch(() => {});
    return pending;
  }

  function cookieRequest(action) {
    return send(apiOrigin + '/api/auth/' + action, {method: 'POST', credentials: 'include',
      cache: 'no-store', signal: AbortSignal.timeout(10_000)});
  }

  async function readSession(response) {
    if (!response.ok) throw new Error('로그인 상태를 확인하지 못했어요.');
    const data = await response.json();
    if (typeof data?.accessToken !== 'string' || !data.accessToken || !Number.isFinite(data.expiresIn)
        || data.expiresIn <= 0 || !Number.isSafeInteger(data.user?.id) || data.user.id < 1
        || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.user.accountId)
        || typeof data.user.name !== 'string' || typeof data.user.email !== 'string') {
      throw new Error('로그인 응답을 확인하지 못했어요.');
    }
    return {token: data.accessToken, expiresAt: now() + data.expiresIn * 1000, user: data.user};
  }

  function refresh() {
    if (refreshing) return refreshing;
    const expectedGeneration = generation;
    refreshing = withCookieLock(async () => {
      if (generation !== expectedGeneration) return user();
      const response = await cookieRequest('refresh');
      if (generation !== expectedGeneration) return user();
      if (response.status === 401) return setSession(null, 'expired');
      const next = await readSession(response);
      return generation === expectedGeneration ? setSession(next, 'refresh') : user();
    }).finally(() => { refreshing = null; });
    return refreshing;
  }

  async function request(expectedGeneration, path, init = {}, {allowRefresh = !init.keepalive} = {}) {
    if (typeof path !== 'string' || !path.startsWith('/api/')
        || !new URL(path, apiOrigin || 'http://localhost').pathname.startsWith('/api/')) {
      throw new TypeError('API 상대 경로가 필요해요.');
    }
    if (!session || expectedGeneration !== generation) return signInRequired();
    init.signal?.throwIfAborted();
    if (allowRefresh && session.expiresAt <= now() + REFRESH_MARGIN_MS) await refresh();
    if (!session || expectedGeneration !== generation) return signInRequired();

    function sendWith(current) {
      // 401 이후 갱신은 잠금을 다시 얻으므로 실제 승인 요청 동안만 잡는다.
      if (path === '/api/mcp/approvals') {
        return withCookieLock(() => expectedGeneration === generation ? sendToken(current) : signInRequired());
      }
      return sendToken(current);
    }

    function sendToken(current) {
      init.signal?.throwIfAborted();
      const headers = new Headers(init.headers);
      headers.set('Authorization', 'Bearer ' + current.token);
      return send(apiOrigin + path, {...init, headers, credentials: 'include'});
    }

    const firstSession = session;
    const first = await sendWith(firstSession);
    if (expectedGeneration !== generation) return signInRequired();
    if (first.status !== 401 || !allowRefresh) return first;
    init.signal?.throwIfAborted();
    if (session === firstSession) await refresh();
    if (!session || expectedGeneration !== generation) return first;

    const retrySession = session;
    const retry = await sendWith(retrySession);
    if (expectedGeneration !== generation) return signInRequired();
    if (retry.status === 401 && session === retrySession) setSession(null, 'expired');
    return retry;
  }

  const getStorage = () => storage ?? globalThis.sessionStorage;

  return {
    user,
    subscribe(listener, {includeRefresh = false} = {}) {
      listeners.set(listener, includeRefresh);
      return () => listeners.delete(listener);
    },
    refresh,
    authorizedFetch: (path, init) => request(generation, path, init),
    bindFetch() {
      const expectedGeneration = generation;
      return (path, init, options) => request(expectedGeneration, path, init, options);
    },
    logout: () => withCookieLock(async () => {
      const response = await cookieRequest('logout');
      if (!response.ok) throw new Error('로그아웃하지 못했어요. 다시 시도해 주세요.');
      setSession(null, 'logout');
      logoutEvents?.publish();
    }),
    devLogin: () => withCookieLock(async () =>
      setSession(await readSession(await cookieRequest('dev-login')), 'login')),
    loginForConnection(route) {
      try {
        getStorage().setItem(RETURN_PATH, route);
        return '/login';
      } catch {
        return '/login?return=' + encodeURIComponent(route);
      }
    },
    connectionReturnPath() {
      try {
        const path = getStorage()?.getItem(RETURN_PATH);
        return isConnectionPath(path) ? path : null;
      } catch {
        return null;
      }
    },
    startGoogleLogin(returnPath) {
      try {
        if (isReturnPath(returnPath)) getStorage()?.setItem(RETURN_PATH, returnPath);
        else getStorage()?.removeItem(RETURN_PATH);
      } catch {
        // 저장소가 막혀 있어도 Google 로그인은 시작할 수 있다.
      }
      navigate(apiOrigin + '/oauth2/authorization/google');
    },
    takeReturnPath(currentRoute) {
      try {
        const result = getStorage()?.getItem(RETURN_PATH);
        getStorage()?.removeItem(RETURN_PATH);
        if (isConnectionPath(currentRoute)) return null;
        return isReturnPath(result) ? result : null;
      } catch {
        return null;
      }
    },
  };
}

export const auth = createAuth({logoutEvents: browserLogoutEvents});
export const authorizedFetch = auth.authorizedFetch;
