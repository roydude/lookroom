#!/usr/bin/env node
// Keep startup failures (including missing native dependencies) inside the CLI contract.
try {
  const { runCli } = await import('./index.js');
  process.exitCode = await runCli();
} catch (e) {
  const error = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ');
  const fix = 'pnpm install && pnpm build';
  if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: false, error, fix }));
  else console.error('✗ ' + error + '\nFix: ' + fix);
  process.exitCode = 1;
}
