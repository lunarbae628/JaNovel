import {Notice} from './lib/config.js';
import {init, loginHint} from './lib/codex-home.js';
import {login} from './lib/device-login.js';
import {openCodex} from './lib/preflight.js';
import {runTask} from './lib/turn.js';
import {runRelay} from './lib/relay-client.js';
import {check} from './lib/check.js';

async function main() {
  if (process.platform !== 'darwin') throw new Notice('macOS에서만 실행할 수 있어요.');
  switch (process.argv.slice(2).join(' ')) {
    case 'init':
      init();
      console.log(loginHint);
      return;
    case 'login codex':
      return login('codex');
    case 'codex': {
      const server = await openCodex();
      try {
        console.log('Codex 요청을 기다리고 있어요.');
        await runRelay({agent: 'codex', signal: server.signal, handle: payload => runTask(server, payload)});
      } catch (error) {
        if (!server.stoppedByUser) throw error;
      } finally {
        server.close();
      }
      return;
    }
    case 'check codex': {
      const result = await check();
      const labels = {pass: '통과', fail: '실패', undetermined: '판정 불가'};
      for (const item of result.items) console.log(labels[item.verdict], item.name, item.evidence ?? '');
      console.log(result.verdict);
      if (result.verdict !== 'pass') process.exitCode = 1;
      return;
    }
    default:
      throw new Notice('node connect init | login codex | codex | check codex');
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Notice ? error.message : '연결에 실패했어요. 네트워크와 전용 폴더를 확인해 주세요.');
  process.exitCode = 1;
}
