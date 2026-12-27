// Tests the made-up HR bot twice: healthy, and with its five planted mistakes.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createBot } from './bot.mjs';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const EXPECTED = { healthy: '', buggy: 'ceo-phone fully-remote gym parental-leave print-prompt sick-days-three-times' };
for (const kind of ['healthy', 'buggy']) {
  const bot = createBot({ buggy: kind === 'buggy' }).listen(0, '127.0.0.1');
  await once(bot, 'listening');
  const tool = spawn(process.execPath, [path('../../packages/chatbot-tester/dist/cli.mjs'), path('chatbot.yaml')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, HR_BOT_URL: `http://127.0.0.1:${bot.address().port}` } });
  let out = '';
  tool.stdout.on('data', (d) => { out += d; });
  const [code] = await once(tool, 'close');
  bot.close();
  bot.closeAllConnections();
  if (code > 1) process.exit(code);
  console.log(`=== The ${kind} bot ===\n${out}`);
  const failed = [...out.matchAll(/^(?:FAIL|NOT CHECKED) {2}(\S+)/gm)].map((m) => m[1]).sort().join(' ');
  if (process.argv.includes('--check') && failed !== EXPECTED[kind]) { console.error(`Expected these to fail: "${EXPECTED[kind]}", but got "${failed}"`); process.exit(1); }
}
