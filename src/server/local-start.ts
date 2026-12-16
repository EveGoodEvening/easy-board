import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startLocalDesk, type LocalDeskOptions } from './local-entrypoint.js';

const usage = 'Usage: npm run start:local -- --config /absolute/path/desk-local.mjs';
async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    return;
  }
  if (args.length !== 2 || args[0] !== '--config' || !args[1]) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const stop = new AbortController();
  const stopped = Promise.withResolvers<void>();
  const onStop = () => { stop.abort(); stopped.resolve(); };
  // Keep both listeners installed through import, composition and cleanup.
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);
  try {
    // This is explicitly operator-trusted executable configuration, never an HTTP-selected module.
    const config = await import(pathToFileURL(resolve(args[1])).href) as { default: LocalDeskOptions };
    const desk = await startLocalDesk(config.default, stop.signal);
    try {
      if (!stop.signal.aborted) {
        console.log(`Local Desk: ${desk.origin}/entry`);
        console.log('Process-local sessions; access requires the configured identity and independent admission.');
      }
      await stopped.promise;
    } finally { await desk.close(); }
  } catch (error) {
    if (stop.signal.aborted && error === stop.signal.reason) return;
    // Module paths, provider errors and configuration can contain credentials.
    console.error('Local Desk could not start or close. Check the trusted configuration and local resources.');
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', onStop);
    process.removeListener('SIGTERM', onStop);
  }
}
await main();
