// Tests the demo API twice: with its four planted bugs, and without them.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createApi, LOGIN } from './server.mjs';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const found = [];
for (const fixed of [false, true]) {
  const api = createApi({ fixed }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const tool = spawn(process.execPath, [path('../../packages/api-tester/dist/cli.mjs'), path('openapi.yaml'), '--url', `http://127.0.0.1:${api.address().port}`, '--auth', LOGIN], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  tool.stdout.on('data', (d) => { out += d; });
  const [code] = await once(tool, 'close');
  api.close();
  api.closeAllConnections();
  if (code) process.exit(code);
  console.log(`${fixed ? '\n=== The fixed version ===' : '=== With four planted bugs ==='}\n${out}`);
  found.push(Number(out.match(/(\d+) bugs?,/)[1]));
}
if (process.argv.includes('--check') && (found[0] !== 4 || found[1] !== 0)) {
  console.error(`Expected 4 bugs and then 0, got ${found.join(' and ')}`);
  process.exit(1);
}
