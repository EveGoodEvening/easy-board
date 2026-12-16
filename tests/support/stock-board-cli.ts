import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Board, BoardOptions } from '@vercel/board';

const deadline = 5_000;
const basePath = '/api/board';
export const cliActor = 'local:fixture:cli';
const require = createRequire(import.meta.url);
const manifest = require.resolve('@vercel/board/package.json');
const { bin } = require(manifest) as { bin: { vb: string } };
const vb = join(dirname(manifest), bin.vb);

export type Cli = (args: string[], expectedExit?: 0 | 1 | 2) => Promise<string>;

function runCli(args: string[], cwd: string, env: NodeJS.ProcessEnv, expectedExit: 0 | 1 | 2): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  execFile(process.execPath, [vb, ...args], { cwd, env, timeout: deadline, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 },
    (error, stdout, stderr) => {
      const code = error ? error.code : 0;
      if (error?.signal || error?.killed || code !== expectedExit) {
        // Exit status only: argv, raw output and errors can carry private diagnostics.
        reject(new Error(`vb ${args[0]}: expected exit ${expectedExit}, got ${error?.signal ?? code ?? 'no exit code'}`));
      } else {
        resolve(expectedExit === 0 ? stdout : (stderr.trim() || stdout));
      }
    });
  return promise;
}

/** The pinned stock CLI, isolated from ambient credentials and authenticated against this private local Board. */
export async function withStockBoardCli<Fixture extends { sdk: Board }>(
  buildFixture: (boardHttp: Pick<BoardOptions, 'url' | 'basePath' | 'authenticate'>) => Promise<Fixture>,
  check: (fixture: Fixture, cli: Cli) => Promise<void>): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), 'desk-vb-'));
  const token = randomBytes(32).toString('base64url');
  const bearer = `Bearer ${token}`;
  let sdk: Board | undefined;
  const pending = new Set<Promise<void>>();
  const bridge = createServer({ requestTimeout: deadline, connectionsCheckingInterval: 1_000 }, (req, res) => {
    const path = req.url ?? '';
    if (path !== basePath && !path.startsWith(`${basePath}/`)) { res.writeHead(404).end(); return; }
    if (!sdk || req.headers.authorization !== bearer) { res.writeHead(401).end(); return; }
    const board = sdk;
    const job = (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      const headers = new Headers();
      for (const [name, values] of Object.entries(req.headersDistinct))
        for (const value of values ?? []) headers.append(name, value);
      const response = await board.fetch(new Request(`http://127.0.0.1:${(bridge.address() as AddressInfo).port}${path}`, {
        method: req.method!, headers,
        ...(body.length ? { body } : {}), signal: AbortSignal.timeout(deadline),
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => {
      if (res.headersSent) res.destroy();
      else if (!res.destroyed) res.writeHead(500).end();
    });
    pending.add(job);
    void job.then(() => pending.delete(job));
  });
  bridge.setTimeout(deadline);
  try {
    for (const dir of ['home', 'config', 'cache', 'data', 'state', 'cwd', 'tmp']) await mkdir(join(scratch, dir), { mode: 0o700 });
    bridge.listen(0, '127.0.0.1');
    await once(bridge, 'listening');
    const url = `http://127.0.0.1:${(bridge.address() as AddressInfo).port}${basePath}`;
    const env = {
      BOARD_URL: url, BOARD_TOKEN: token, HOME: join(scratch, 'home'), TMPDIR: join(scratch, 'tmp'),
      XDG_CONFIG_HOME: join(scratch, 'config'), XDG_CACHE_HOME: join(scratch, 'cache'),
      XDG_DATA_HOME: join(scratch, 'data'), XDG_STATE_HOME: join(scratch, 'state'), NO_COLOR: '1',
    };
    const f = await buildFixture({ url, basePath, authenticate: ({ credential }) =>
      credential === token ? { id: cliActor, kind: 'person', handle: 'interop-cli' } : null });
    sdk = f.sdk;
    const denied = await fetch(url, { headers: { connection: 'close' }, redirect: 'error', signal: AbortSignal.timeout(deadline) });
    assert.equal(denied.status, 401);
    await denied.text();
    const cwd = join(scratch, 'cwd');
    await check(f, (args, exit = 0) => runCli(args, cwd, env, exit));
  } finally {
    try {
      if (bridge.listening) {
        const { promise, resolve, reject } = Promise.withResolvers<void>();
        bridge.close((error) => error ? reject(error) : resolve());
        bridge.closeAllConnections();
        await promise;
      }
      await Promise.all(pending);
    } finally { await rm(scratch, { recursive: true, force: true }); }
  }
}
