/**
 * Checks a running, seeded demo server end to end through its HTTP API (sign-in, home rows, title detail,
 * artwork, direct play + HLS playback, Kids profile, PIN lock, lapsed account). Exits 1 when a check fails.
 *
 *   pnpm --filter @viaucloudy/server demo:check [--url http://localhost:4000]
 *   scripts/dev-stack.sh check                       (uses the stack's server)
 */
import { parseArgs } from 'node:util';
import { DEMO_ACCOUNTS } from './demo/catalog';
import { runDemoChecks } from './demo/check';

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: { url: { type: 'string' }, help: { type: 'boolean', short: 'h', default: false } },
  });
  if (values.help) {
    console.log('Usage: demo-check [--url SERVER_ORIGIN]   (default $SERVER_URL or http://localhost:4000)');
    return 0;
  }
  const baseUrl = values.url ?? process.env.SERVER_URL ?? 'http://localhost:4000';
  console.log(`Checking the demo server at ${baseUrl}`);
  const results = await runDemoChecks({
    baseUrl,
    accounts: DEMO_ACCOUNTS,
    log: (r) => console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name}: ${r.detail}`),
  });
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\n${failed.length} of ${results.length} checks failed` : `\nAll ${results.length} checks passed`);
  return failed.length ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
