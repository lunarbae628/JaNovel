import {lstatSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {Notice, paths, privateDir, writePrivate} from './config.js';

export const configPath = join(paths.codexHome, 'config.toml');
export const loginHint = '전용 폴더에서 로그인해 주세요. CODEX_HOME="$HOME/.janovel/codex-home" codex login';

export function init() {
  for (const dir of [paths.root, paths.workspace, paths.codexHome]) privateDir(dir);
  configure([]);
}

export function requireHome() {
  if (![paths.root, paths.workspace, paths.codexHome].every(path => lstatSync(path, {throwIfNoEntry: false})?.isDirectory())
    || !lstatSync(configPath, {throwIfNoEntry: false})?.isFile()) {
    throw new Notice('node connect init으로 전용 폴더를 준비해 주세요.');
  }
  if (readdirSync(paths.workspace).length) throw new Notice('전용 작업 폴더 ~/.janovel/workspace를 비워 주세요.');
}

export function configure(skills) {
  // check에서 자식 프로세스의 HOME이 바뀌어도 실제 작업 폴더에 같은 제한을 적용한다.
  const disabled = [...new Set(skills)].map(name =>
    '[[skills.config]]\nname = ' + JSON.stringify(name) + '\nenabled = false\n').join('\n');
  writePrivate(configPath, `web_search = "disabled"
default_permissions = "janovel"
approval_policy = "on-request"
allow_login_shell = false
project_doc_max_bytes = 0

[shell_environment_policy]
inherit = "core"

[features]
apps = false
hooks = false
memories = false
multi_agent = false
goals = false
remote_plugin = false
shell_snapshot = false

[plugins._default]
enabled = false

[skills]
include_instructions = false

[skills.bundled]
enabled = false

${disabled}
[permissions.janovel]
description = "JaNovel connect: workspace read-only, everything else denied"

[permissions.janovel.filesystem]
":root" = "deny"
":minimal" = "read"
":slash_tmp" = "deny"
":tmpdir" = "deny"
${JSON.stringify(paths.workspace)} = "read"

[permissions.janovel.network]
enabled = false
`);
}
