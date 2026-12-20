import {createInterface} from 'node:readline';

if (process.argv.includes('--fixture')) {
  const send = msg => process.stdout.write(JSON.stringify(msg) + '\n');
  const replies = [];
  for await (const line of createInterface({input: process.stdin})) {
    const {method, id, params, ...reply} = JSON.parse(line);
    if (method === 'approvals') {
      params.forEach((method, i) => send({id: 'approval-' + i, method, params: {}}));
    } else if (method === 'results') {
      send({id, result: replies});
    } else if (method === 'environment') {
      send({id, result: {cwd: process.cwd(), home: process.env.HOME, codex: process.env.CODEX_HOME,
        leaked: process.env.OPENAI_API_KEY, args: process.argv.slice(3)}});
    } else if (method === 'crash') {
      process.exit(1);
    } else if (!method) {
      replies.push({id, ...reply});
      if (id === 'approval-7') send({id: 1, result: null});
    }
  }
}
