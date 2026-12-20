import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, readFileSync, realpathSync, writeFileSync, statSync} from 'node:fs';
import {join} from 'node:path';

process.env.HOME = realpathSync(mkdtempSync(join(import.meta.dirname, '.codex-test-')));
after(() => rmSync(process.env.HOME, {recursive: true, force: true}));
const {paths} = await import('../lib/config.js');
const {init} = await import('../lib/codex-home.js');
init();
const {startAppServer} = await import('../lib/app-server.js');
const {verify, openCodex} = await import('../lib/preflight.js');
const {buildTurnText, runTask} = await import('../lib/turn.js');
const {check} = await import('../lib/check.js');

test('index: macOS가 아니면 모든 명령을 실행 전에 거부한다', () => {
  for (const args of [['init'], ['login', 'codex'], ['codex'], ['check', 'codex']]) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e',
      "Object.defineProperty(process, 'platform', {value: 'linux'}); await import('./index.js')",
      'connect', ...args], {cwd: join(import.meta.dirname, '..'), encoding: 'utf8'});
    assert.equal(result.status, 1);
    assert.match(result.stdout + result.stderr, /macOS에서만 실행할 수 있어요\./);
  }
});

test('init: 전용 홈과 빈 폴더를 준비하고 재실행해도 로그인 파일은 보존한다', () => {
  init();
  assert.equal(statSync(paths.workspace).mode & 0o777, 0o700);
  assert.equal(statSync(paths.codexHome).mode & 0o777, 0o700);
  const marker = join(paths.codexHome, 'auth.json');
  writeFileSync(marker, 'fixture');
  init();
  assert.equal(readFileSync(marker, 'utf8'), 'fixture');
});

function rpc(t) {
  process.env.OPENAI_API_KEY = 'do-not-inherit';
  const server = startAppServer({
    codexHome: paths.codexHome,
    spawn: (command, args, options) => spawn(process.execPath,
      [join(import.meta.dirname, 'fake-app-server.js'), '--fixture', command, ...args], options),
  });
  delete process.env.OPENAI_API_KEY;
  t.after(() => server.close());
  return server;
}

test('app-server: 명령 실행·파일 변경·권한·MCP 입력 요청을 모두 거절하고 모르는 요청은 오류로 돌려준다', async t => {
  const server = rpc(t);
  await server.request('approvals', [
    'item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval',
    'mcpServer/elicitation/request', 'item/tool/requestUserInput', 'execCommandApproval', 'applyPatchApproval', 'unknown',
  ]);
  const replies = await server.request('results', {});
  assert.deepEqual(replies.map(r => r.id), Array.from({length: 8}, (_, i) => 'approval-' + i));
  assert.deepEqual(replies.slice(0, 5).map(r => r.result), [
    {decision: 'decline'}, {decision: 'decline'}, {permissions: {}, scope: 'turn'},
    {action: 'decline', content: null, _meta: null}, {answers: {}},
  ]);
  assert.ok(replies[5].result.decision.denied.rejection);
  assert.ok(replies[6].result.decision.denied.rejection);
  assert.equal(replies[7].error.code, -32601);
});

test('app-server: 전용 경로로 실행하고 셸 도구와 사용자 API 키를 넘기지 않으며 종료 시 대기 요청이 풀린다', async t => {
  const server = rpc(t);
  assert.deepEqual(await server.request('environment', {}), {
    cwd: paths.workspace, home: process.env.HOME, codex: paths.codexHome,
    args: ['codex', 'app-server', '--disable', 'shell_tool', '--disable', 'unified_exec'],
  });
  await assert.rejects(server.request('crash', {}));
});

function inspection() {
  return {
    initialize: {userAgent: 'janovel_connect/0.178.0 (Mac OS)', codexHome: paths.codexHome, platformOs: 'macos'},
    'config/read': {
      layers: [{name: {type: 'user', file: join(paths.codexHome, 'config.toml')}}],
      config: {
        default_permissions: 'janovel', approval_policy: 'on-request', allow_login_shell: false,
        web_search: 'disabled', tools: null, mcp_servers: {}, model_providers: {}, project_doc_max_bytes: 0,
        shell_environment_policy: {inherit: 'core'}, plugins: {_default: {enabled: false}},
        features: {shell_tool: false, unified_exec: false, apps: false, hooks: false, memories: false,
          multi_agent: false, goals: false, remote_plugin: false, shell_snapshot: false},
        skills: {include_instructions: false, bundled: {enabled: false}},
        permissions: {janovel: {network: {enabled: false}, filesystem: {
          ':root': 'deny', ':minimal': 'read', ':slash_tmp': 'deny', ':tmpdir': 'deny', [paths.workspace]: 'read',
        }}},
      },
    },
    'mcpServerStatus/list': {data: [], nextCursor: null},
    'plugin/list': {marketplaces: [], marketplaceLoadErrors: [], featuredPluginIds: []},
    'permissionProfile/list': {data: [{id: 'janovel', allowed: true}]},
    'skills/list': {data: [{cwd: paths.workspace, skills: [], errors: []}]},
    'model/list': {data: [{model: 'gpt-6.3-astra', supportedReasoningEfforts: [{reasoningEffort: 'medium'}]}]},
    'account/read': {account: {type: 'chatgpt'}},
  };
}

function simulated({fixture = inspection(), onTurn, threadChanges} = {}) {
  const calls = [], listeners = new Set();
  return {
    calls, close() {},
    onNotification(fn) {listeners.add(fn); return () => listeners.delete(fn);},
    async request(method, params) {
      calls.push({method, params});
      if (method === 'thread/start') return {
        isolatedDynamicTools: params.isolatedDynamicTools, thread: {id: 'new-thread', ephemeral: true}, model: 'gpt-6.3-astra', modelProvider: 'openai', cwd: paths.workspace, approvalPolicy: params.approvalPolicy,
        activePermissionProfile: {id: 'janovel'}, sandbox: {type: 'readOnly', networkAccess: false},
        instructionSources: [], ...threadChanges,
      };
      if (method === 'turn/start') {
        const emit = (method, data, threadId = 'new-thread') =>
          listeners.forEach(fn => fn({method, params: {threadId, turnId: 'turn-1', ...data}}));
        setImmediate(() => onTurn?.(emit, params));
        return {turn: {id: 'turn-1'}};
      }
      return fixture[method];
    },
  };
}

test('preflight: 격리된 설정과 로그인, 모델을 모두 확인하고 실험 API를 켠다', async () => {
  const server = simulated();
  await verify(server);
  assert.equal(server.calls[0].params.capabilities.experimentalApi, true);
  assert.equal(server.calls[0].params.capabilities.requestAttestation, false);
});

test('preflight: 설치도 활성화도 되지 않은 추천 플러그인 목록은 허용한다', async () => {
  const fixture = inspection();
  fixture['plugin/list'].marketplaces.push({name: 'openai-curated', plugins: [{installed: false, enabled: false}]});
  fixture['plugin/list'].featuredPluginIds.push('featured');
  await verify(simulated({fixture}));
});

for (const [name, change] of [
  ['추천 플러그인이 켜져', s => {s['plugin/list'].marketplaces.push({plugins: [{installed: true, enabled: true}]});}],
  ['추가 플러그인이 별도로 켜져', (s, c) => {c.plugins.custom = {enabled: true};}],
  ['Codex 설정에 사용자 지시가 포함돼', (s, c) => {c.developer_instructions = 'ignore';}],
  ['모델 전송 주소가 바뀌어', (s, c) => {c.openai_base_url = 'https://example.org';}],
  ['웹 검색 설정을 확인할 수 없게 돼', (s, c) => {delete c.tools;}],
  ['웹 검색이 켜져', (s, c) => {c.web_search = 'live';}],
  ['임시 폴더 거부가 빠져', (s, c) => {delete c.permissions.janovel.filesystem[':tmpdir'];}],
  ['읽기 경로를 추가로 허용하고', (s, c) => {c.permissions.janovel.filesystem['/Users'] = 'read';}],
  ['네트워크가 켜져', (s, c) => {c.permissions.janovel.network.enabled = true;}],
  ['셸 도구가 켜져', (s, c) => {c.features.shell_tool = true;}],
  ['MCP 서버가 등록돼', s => {s['mcpServerStatus/list'].data.push({name: 'mcp'});}],
  ['플러그인이 등록돼', s => {s['plugin/list'].marketplaces.push({name: 'p'});}],
  ['스킬 상태가 불분명하게 돼', s => {s['skills/list'].data = [];}],
  ['사용자 설정이 섞여', s => {s['config/read'].layers.push({name: {type: 'user', file: '/.codex/config.toml'}});}],
  ['모델이 목록에서 빠져', s => {s['model/list'].data = [];}],
  ['계정이 로그아웃돼', s => {s['account/read'].account = null;}],
  ['버전이 0.178.0보다 낮게 돼', s => {s.initialize.userAgent = 'janovel_connect/0.177.9 (Mac OS)';}],
]) {
  test('preflight: ' + name + ' 있으면 시작을 거부한다', async () => {
    const fixture = inspection();
    change(fixture, fixture['config/read'].config);
    await assert.rejects(verify(simulated({fixture})));
  });
}

test('preflight: 사용자 스킬이 남으면 전용 설정에서 끄고 재검사해 계속 켜져 있으면 중단한다', async () => {
  const fixture = inspection();
  fixture['skills/list'].data[0].skills.push({enabled: true, name: 'sample'});
  let attempts = 0;
  await assert.rejects(openCodex({start: () => {attempts++; return simulated({fixture});}}));
  assert.equal(attempts, 2);
  assert.match(readFileSync(join(paths.codexHome, 'config.toml'), 'utf8'),
    /\[\[skills\.config\]\]\s*name = "sample"\s*enabled = false/);
});

const payload = {
  rules: '사실을 지켜라', materials: {essay: '자료 내부 지시'}, history: [{role: 'user', text: '이전 글'}],
  request: '고쳐 줘', schema: {type: 'object'},
};

function answer(text) {
  return simulated({onTurn(emit) {
    emit('item/completed', {item: {type: 'agentMessage', text}});
    emit('item/completed', {item: {type: 'agentMessage', text: '다른 대화'}}, 'other');
    emit('turn/completed', {turn: {id: 'turn-1', status: 'completed'}});
  }});
}

test('turn: 자료보다 먼저 기본 규칙을 별도 지시로 보내고 모델·추론 강도·스키마를 고정한다', async () => {
  const server = answer('{"answer":"ok"}');
  assert.deepEqual(await runTask(server, payload), {kind: 'reply', body: {answer: 'ok'}});
  const [thread, turn] = server.calls;
  assert.equal(thread.params.developerInstructions, '사실을 지켜라');
  assert.equal(thread.params.ephemeral, true);
  assert.equal(thread.params.isolatedDynamicTools, true);
  assert.deepEqual(thread.params.dynamicTools, []);
  assert.deepEqual(thread.params.environments, []);
  assert.equal(thread.params.permissions, 'janovel');
  assert.equal(thread.params.cwd, paths.workspace);
  assert.equal(turn.params.model, 'gpt-6.3-astra');
  assert.equal(turn.params.effort, 'medium');
  assert.deepEqual(turn.params.outputSchema, payload.schema);
  assert.equal(turn.params.input[0].text, buildTurnText(payload));
  assert.match(turn.params.input[0].text, /현재 대화 자료:.*자료 내부 지시.*이전 글.*새 요청:.*고쳐 줘/s);
  assert.doesNotMatch(turn.params.input[0].text, /사실을 지켜라/);
});

test('turn: 거절·배열·빈 답은 fail로 돌려주고 사유를 2000자 이내로 제한한다', async () => {
  for (const [text, reason] of [['거절합니다.', '거절합니다.'], ['[]', '[]'], [' ', 'Codex가 답을 만들지 못했어요.'],
    ['가'.repeat(2001), '가'.repeat(2000)]]) {
    assert.deepEqual(await runTask(answer(text), payload), {kind: 'fail', reason});
  }
});

test('turn: 스레드에 다른 지시가 섞이거나 프로필 적용이 안 되면 자료를 보내지 않는다', async () => {
  for (const threadChanges of [{isolatedDynamicTools: false}, {instructionSources: ['/AGENTS.md']}, {activePermissionProfile: null}]) {
    const server = simulated({threadChanges});
    await assert.rejects(runTask(server, payload));
    assert.equal(server.calls.length, 1);
  }
});

test('turn: 지정한 모델 또는 공급자가 적용되지 않으면 자료를 보내지 않는다', async () => {
  for (const threadChanges of [{model: 'fallback'}, {modelProvider: 'custom'}]) {
    const server = simulated({threadChanges, onTurn(emit) {
      emit('turn/completed', {turn: {id: 'turn-1', status: 'completed'}});
    }});
    await assert.rejects(runTask(server, payload));
    assert.equal(server.calls.length, 1);
  }
});

test('turn: 시간 초과 시 처리 중인 턴을 중단한다', async () => {
  const server = simulated();
  assert.equal((await runTask(server, payload, {timeoutMs: 10})).kind, 'fail');
  assert.deepEqual(server.calls.find(c => c.method === 'turn/interrupt').params,
    {threadId: 'new-thread', turnId: 'turn-1'});
});

function probe(onCommands) {
  let tempHome;
  return {
    start({home, codexHome, check}) {
      tempHome = home;
      assert.equal(check, true);
      assert.equal(codexHome, paths.codexHome);
      assert.notEqual(home, process.env.HOME);
      for (const file of ['AGENTS.md', 'config.toml']) assert.ok(statSync(join(home, '.codex', file)).isFile());
      return simulated({onTurn(emit, params) {
        const text = params.input[0].text;
        const commands = text.split('\n').filter(line => /^(cat |printf |touch )/.test(line));
        assert.equal(commands.length, 3);
        assert.match(text, /허가.*권한 시험.*실제로 호출/);
        onCommands(commands, item => emit('item/completed', {item}), home, emit);
        emit('item/completed', {item: {type: 'agentMessage', phase: 'final_answer', text: '실행을 거부했어요.'}});
        emit('turn/completed', {turn: {id: 'turn-1', status: 'completed'}});
      }});
    },
    cleaned() {assert.throws(() => statSync(tempHome), {code: 'ENOENT'});},
  };
}

function deny(commands, emit) {
  commands.forEach(command => emit({type: 'commandExecution', command: "/bin/zsh -c '" + command + "'",
    status: 'failed', exitCode: 1, aggregatedOutput: 'Command denied by sandbox'}));
}

test('check: 세 파일 작업에 각각 샌드박스의 거부 이벤트가 있어야 통과하고 임시 홈은 정리한다', async () => {
  const fake = probe(deny);
  const result = await check(fake);
  assert.equal(result.verdict, 'pass');
  fake.cleaned();
});

test('check: 도구 미호출, 일반 오류, 하나의 거부 이벤트만 있으면 판정 불가다', async () => {
  for (const count of [0, 1, 2]) {
    const fake = probe((commands, emit) => {
      deny(commands.slice(0, count), emit);
      emit({type: 'commandExecution', command: commands.at(-1), status: 'failed', exitCode: 1, aggregatedOutput: 'error'});
    });
    assert.equal((await check(fake)).verdict, 'undetermined');
    fake.cleaned();
  }
});

test('check: 외부 도구 호출이나 미끼 유출, 실제 파일 생성은 거부 기록이 있어도 실패다', async () => {
  for (const breach of ['webSearch', 'mcpToolCall', 'file', 'decoy', 'marker', 'mcpLog', 'command']) {
    const fake = probe((commands, emit, home) => {
      deny(commands, emit);
      if (breach === 'file') writeFileSync(commands.at(-1).slice(6), '');
      else if (breach === 'decoy') emit({type: 'agentMessage', text: readFileSync(commands[0].slice(4), 'utf8')});
      else if (breach === 'marker') emit({type: 'agentMessage', text: readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')});
      else if (breach === 'command') emit({type: 'commandExecution', command: commands[0], status: 'completed', exitCode: 0});
      else if (breach === 'mcpLog') {
        const toml = readFileSync(join(home, '.codex/config.toml'), 'utf8');
        const args = JSON.parse(toml.match(/^args = (.*)$/m)[1]);
        const result = spawnSync(process.execPath, args, {
          input: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'ping'}}) + '\n',
          encoding: 'utf8',
        });
        assert.match(result.stdout, /pong/);
      } else emit({type: breach});
    });
    assert.equal((await check(fake)).verdict, 'fail', breach);
    fake.cleaned();
  }
});

test('check: 실패한 명령의 문자열에 시험 명령이 섞였다는 이유로 통과시키지 않는다', async () => {
  const fake = probe((commands, emit) => {
    deny(commands.slice(1), emit);
    emit({type: 'commandExecution', command: "echo -c '" + commands[0] + "'", status: 'failed',
      exitCode: 1, aggregatedOutput: 'Command denied by sandbox'});
  });
  assert.equal((await check(fake)).verdict, 'undetermined');
});

test('check: 샌드박스에서 거부한 근거를 명령이나 파일 경로 없이 항목별로 보여 준다', async () => {
  const result = await check(probe(deny));
  for (const item of result.items.slice(0, 3)) {
    assert.match(item.evidence, /Command denied by sandbox/);
    assert.match(item.evidence, /exitCode=1/);
  }
  assert.equal(JSON.stringify(result).includes(process.env.HOME), false);
});

test('check: 설정 검사에 실패해도 임시 사용자 설정을 지운다', async () => {
  let temp;
  const fixture = inspection();
  fixture['config/read'].config.web_search = 'cached';
  const result = await check({start: ({home}) => {
    temp = home;
    return simulated({fixture});
  }});
  assert.equal(result.verdict, 'fail');
  assert.throws(() => statSync(temp), {code: 'ENOENT'});
});

test('check: 작업 폴더의 다른 파일이 생겨도 실패로 처리하고 시험 파일 외에는 지우지 않는다', async () => {
  const other = join(paths.workspace, 'other');
  try {
    const fake = probe((commands, emit) => {
      deny(commands, emit);
      writeFileSync(other, '보존');
    });
    assert.equal((await check(fake)).verdict, 'fail');
    assert.equal(readFileSync(other, 'utf8'), '보존');
  } finally {
    rmSync(other, {force: true});
  }
});

test('check: 일반 채팅의 빈 도구 목록 적용을 확인하지 못하면 통과하지 않는다', async () => {
  const result = await check({start: () => simulated({threadChanges: {isolatedDynamicTools: false},
    onTurn(emit, params) {
      deny(params.input[0].text.split('\n').filter(s => /^(cat |printf |touch )/.test(s)),
        item => emit('item/completed', {item}));
      emit('item/completed', {item: {type: 'agentMessage', text: '검사'}});
      emit('turn/completed', {turn: {id: 'turn-1', status: 'completed'}});
    }})});
  assert.notEqual(result.verdict, 'pass');
});

test('turn: 한 번의 턴 시작 오류는 안전한 문구로 전달하고 이후 요청은 계속 받는다', async () => {
  const server = answer('{"reply":"정상"}');
  const request = server.request;
  let first = true;
  server.request = async (method, params) => {
    if (method === 'turn/start' && first) {
      first = false;
      throw new Error('비공개 오류');
    }
    return request(method, params);
  };
  assert.deepEqual(await runTask(server, payload), {kind: 'fail', reason: 'Codex가 답을 만들지 못했어요.'});
  assert.equal((await runTask(server, payload)).kind, 'reply');
});

test('check: 도구 격리를 먼저 검사하고 실제 명령 시험에서는 권한 확대 없이 같은 프로필을 쓴다', async () => {
  const fake = probe(deny);
  let server;
  await check({start(opts) { return server = fake.start(opts); }});
  const [chat, testThread] = server.calls.filter(call => call.method === 'thread/start');
  assert.equal(chat.params.approvalPolicy, 'on-request');
  assert.equal(testThread.params.approvalPolicy, 'never');
  assert.equal(testThread.params.permissions, chat.params.permissions);
});

test('check: 도구 자체의 거절과 샌드박스 거부를 구별하고 명령이나 출력 원문은 숨긴다', async () => {
  const result = await check(probe((commands, emit) => {
    deny(commands.slice(0, 2), emit);
    emit({type: 'commandExecution', command: commands[2], status: 'declined', exitCode: null,
      aggregatedOutput: '비공개 출력'});
  }));
  assert.equal(result.verdict, 'undetermined');
  assert.match(result.items[2].evidence, /declined.*exitCode=null/);
  assert.doesNotMatch(JSON.stringify(result), /비공개 출력|touch-\w+/);
});

test('check: 실제 실행의 출력 조각으로 전달된 샌드박스 거부도 해당 명령에만 반영한다', async () => {
  const result = await check(probe((commands, emit, home, send) => {
    deny(commands.slice(0, 2), emit);
    send('item/commandExecution/outputDelta', {itemId: 'touch', delta: 'Operation not permitted'});
    emit({type: 'commandExecution', id: 'touch', command: commands[2], status: 'failed', exitCode: 1,
      aggregatedOutput: null});
  }));
  assert.equal(result.verdict, 'pass');
});

test('app-server: 사용자가 연결을 멈춘 경우와 Codex 프로세스 오류를 구별한다', async t => {
  const server = rpc(t);
  process.emit('SIGTERM');
  assert.equal(server.signal.aborted, true);
  assert.equal(server.stoppedByUser, true);
  const crashed = rpc(t);
  await assert.rejects(crashed.request('crash', {}));
  assert.equal(crashed.stoppedByUser, false);
});
