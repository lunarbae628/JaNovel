import {isDeepStrictEqual} from 'node:util';
import {startAppServer} from './app-server.js';
import {configPath, configure, loginHint, requireHome} from './codex-home.js';
import {effort, model, Notice, paths} from './config.js';

function requireSafe(condition, label) {
  if (!condition) throw new Notice('Codex 설정을 확인할 수 없어요. ' + label);
}

function verifyConfig({config: c, layers}, check) {
  const user = layer => layer.name?.type === 'user' && layer.name.file === configPath;
  requireSafe(layers?.some(user) && layers.every(layer => user(layer) ||
    (layer.name?.type === 'system' && isDeepStrictEqual(layer.config, {})) ||
    (!check && layer.name?.type === 'sessionFlags' &&
      isDeepStrictEqual(layer.config, {features: {shell_tool: false, unified_exec: false}}))), '전용 설정 경로');
  requireSafe(c.web_search === 'disabled' && (c.tools === null || c.tools?.web_search === null), '웹 검색 차단');
  requireSafe(c.openai_base_url == null && (c.model_provider == null || c.model_provider === 'openai') &&
    isDeepStrictEqual(c.model_providers, {}), '기본 모델 공급자');
  requireSafe(isDeepStrictEqual(c.mcp_servers, {}), 'MCP 서버 차단');
  requireSafe(c.allow_login_shell === false && c.shell_environment_policy?.inherit === 'core' &&
    c.instructions == null && c.developer_instructions == null &&
    c.shell_environment_policy.set == null && c.project_doc_max_bytes === 0, '셸 환경 및 외부 지시 차단');
  const disabled = ['apps', 'hooks', 'memories', 'multi_agent', 'goals', 'remote_plugin', 'shell_snapshot'];
  if (!check) disabled.push('shell_tool', 'unified_exec');
  requireSafe(disabled.every(feature => c.features?.[feature] === false), '외부 기능 차단');
  requireSafe(isDeepStrictEqual(c.plugins, {_default: {enabled: false}}) && c.skills?.include_instructions === false &&
    c.skills.bundled?.enabled === false, '플러그인 및 번들 스킬 차단');

  const profile = c.permissions?.janovel;
  const {glob_scan_max_depth, ...files} = profile?.filesystem ?? {};
  requireSafe(c.default_permissions === 'janovel' && c.approval_policy === 'on-request' &&
    profile?.extends == null && profile?.network?.enabled === false && isDeepStrictEqual(files, {
      ':root': 'deny', ':minimal': 'read', ':slash_tmp': 'deny', ':tmpdir': 'deny', [paths.workspace]: 'read',
    }), 'janovel 권한 프로필. node connect init으로 전용 설정을 다시 만들어 주세요.');
}

class EnabledSkills extends Notice {
  constructor(names) {
    super('꺼지지 않은 Codex 스킬이 있어요.');
    this.names = names;
  }
}

export async function verify(server, {check = false} = {}) {
  const cwd = paths.workspace;
  const info = await server.request('initialize', {
    clientInfo: {name: 'janovel_connect', title: 'JaNovel connect', version: '0.1.0'},
    capabilities: {experimentalApi: true, requestAttestation: false},
  });
  const version = info.userAgent?.match(/^[^ ]+\/(\d+)\.(\d+)\.\d+ /);
  requireSafe(version && (+version[1] > 0 || +version[2] >= 178) && info.platformOs === 'macos',
    'macOS Codex CLI 0.178.0 이상');
  requireSafe(info.codexHome === paths.codexHome, '전용 CODEX_HOME');

  const config = await server.request('config/read', {includeLayers: true, cwd});
  verifyConfig(config, check);
  const mcp = await server.request('mcpServerStatus/list', {});
  requireSafe(mcp.data?.length === 0 && !mcp.nextCursor, 'MCP 도구 차단');
  const plugins = await server.request('plugin/list', {cwds: [cwd]});
  // 로그인하면 설치하지 않은 추천 목록도 내려온다. 실제 설치·활성화 여부를 검사한다.
  requireSafe(plugins.marketplaceLoadErrors?.length === 0 && plugins.marketplaces?.every(market =>
    market.plugins?.every(plugin => plugin.installed === false && plugin.enabled === false)), '플러그인 차단');
  const profiles = await server.request('permissionProfile/list', {cwd});
  requireSafe(profiles.data?.some(p => p.id === 'janovel' && p.allowed === true), 'janovel 프로필 사용 가능 여부');

  const {data} = await server.request('skills/list', {cwds: [cwd]});
  requireSafe(data?.length === 1 && data[0].cwd === cwd && data[0].errors?.length === 0 &&
    Array.isArray(data[0].skills), '사용자 스킬 목록');
  const skills = data[0].skills;
  if (skills.some(s => s.enabled !== false)) throw new EnabledSkills(skills.map(s => s.name));

  const {account} = await server.request('account/read', {refreshToken: false});
  if (account?.type !== 'chatgpt') throw new Notice(loginHint);
  const models = await server.request('model/list', {});
  requireSafe(models.data?.some(m => m.model === model &&
    m.supportedReasoningEfforts?.some(e => e.reasoningEffort === effort)), model + ' / ' + effort);
}

export async function openCodex({home, check = false, start = startAppServer} = {}) {
  requireHome();
  for (let attempt = 0; ; attempt++) {
    const server = start({codexHome: paths.codexHome, home, check});
    try {
      await verify(server, {check});
      return server;
    } catch (error) {
      server.close();
      if (attempt || !(error instanceof EnabledSkills)) throw error;
      configure(error.names);
    }
  }
}
