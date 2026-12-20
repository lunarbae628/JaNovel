import {spawn as launch} from 'node:child_process';
import {homedir} from 'node:os';
import {createInterface} from 'node:readline';
import {Notice, paths} from './config.js';

function decline(method) {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return {decision: 'decline'};
    case 'item/permissions/requestApproval':
      return {permissions: {}, scope: 'turn'};
    case 'mcpServer/elicitation/request':
      return {action: 'decline', content: null, _meta: null};
    case 'item/tool/requestUserInput':
      return {answers: {}};
    case 'execCommandApproval':
    case 'applyPatchApproval':
      return {decision: {denied: {rejection: 'JaNovel connect declines all approvals'}}};
  }
}

export function startAppServer({codexHome, spawn = launch, home = homedir(), check = false}) {
  const args = ['app-server'];
  if (!check) args.push('--disable', 'shell_tool', '--disable', 'unified_exec');
  const {PATH, LANG, LC_CTYPE, LOGNAME, SHELL, TMPDIR, USER} = process.env;
  const child = spawn('codex', args, {
    env: {PATH, LANG, LC_CTYPE, LOGNAME, SHELL, TMPDIR, USER, HOME: home, CODEX_HOME: codexHome},
    cwd: paths.workspace, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending = new Map();
  const listeners = new Set();
  const controller = new AbortController();
  const {signal} = controller;
  let serial = 0;
  let stoppedByUser = false;

  function stop() {
    stoppedByUser = true;
    close();
  }

  function close() {
    if (signal.aborted) return;
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    controller.abort(new Notice('Codex 연결이 종료됐어요. Codex CLI 설치 상태를 확인해 주세요.'));
    for (const {reject, timer} of pending.values()) {
      clearTimeout(timer);
      reject(signal.reason);
    }
    pending.clear();
    child.stdin.end();
    child.kill();
  }
  child.on('error', close);
  child.on('exit', close);
  child.stdin.on('error', close);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  createInterface({input: child.stdout}).on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch { return close(); }
    if (msg.id !== undefined && msg.method) {
      const result = decline(msg.method);
      send(result ? {id: msg.id, result} : {id: msg.id, error: {code: -32601, message: 'Method not found'}});
    } else if (msg.id !== undefined) {
      const request = pending.get(msg.id);
      if (!request) return;
      pending.delete(msg.id);
      clearTimeout(request.timer);
      if (msg.error) return request.reject(new Notice('Codex 요청에 실패했어요. ' + request.method));
      if (request.method === 'initialize') send({method: 'initialized', params: {}});
      request.resolve(msg.result);
    } else {
      for (const listener of listeners) listener(msg);
    }
  });

  function request(method, params) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const id = ++serial;
      pending.set(id, {method, resolve, reject, timer: setTimeout(close, 30_000)});
      send({method, params, id});
    });
  }

  function onNotification(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {request, onNotification, close, signal, get stoppedByUser() {return stoppedByUser;}};
}
