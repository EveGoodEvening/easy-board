import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { assertBrowserSignInOrigin } from './browser-sign-in.js';
import { createDeskReadHandler, DeskLocalBoard, type DeskRequestHandler } from './desk-routes.js';
import { assertSelfSessionOrigin } from './self-session.js';

export type LocalDeskRoutes = NonNullable<Parameters<typeof createDeskReadHandler>[0]>;
export interface LocalDeskApplication {
  readonly routes: LocalDeskRoutes;
  /** Release the application's key source, auth lifecycle and owned Board backend. */
  close(): void | Promise<void>;
}
export interface LocalDeskOptions {
  /** Use the registered fixed callback port for real sign-in. Zero reserves a free local port. */
  readonly port?: number;
  readonly tls: { readonly key: string | Buffer; readonly cert: string | Buffer; readonly passphrase?: string };
  /** Trusted server code, not request input. Roll back any resources if construction throws. */
  compose(origin: string): LocalDeskApplication | Promise<LocalDeskApplication>;
}

/** Explicit opt-in HTTPS embedding. No default identity, policy, team authority or Board handle. */
export async function startLocalDesk(options: LocalDeskOptions, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const port = options?.port ?? 0;
  if (!options || 'host' in options || !Number.isInteger(port) || port < 0 || port > 65535 ||
      typeof options.compose !== 'function' || !options.tls?.key || !options.tls.cert) {
    throw new Error('Invalid local Desk configuration');
  }
  try {
    if (!new X509Certificate(options.tls.cert).checkIP('127.0.0.1')) throw new Error();
  } catch { throw new Error('Local Desk requires a certificate for 127.0.0.1'); }
  let handler: DeskRequestHandler | undefined;
  let application: LocalDeskApplication | undefined;
  let board: DeskLocalBoard | undefined;
  const pending = new Set<Promise<unknown>>();
  let origin = '';
  let host = '';
  let closing: Promise<void> | undefined;
  const server = createServer({ key: options.tls.key, cert: options.tls.cert,
    ...(options.tls.passphrase !== undefined && { passphrase: options.tls.passphrase }),
    minVersion: 'TLSv1.2', requestTimeout: 15_000, headersTimeout: 10_000,
    keepAliveTimeout: 1000, connectionsCheckingInterval: 1000,
  }, (req, res) => {
    const hosts = req.headersDistinct.host;
    if (hosts?.length !== 1 || hosts[0] !== host || !handler) {
      res.writeHead(hosts?.length === 1 && hosts[0] === host ? 503 : 400, {
        'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Connection: 'close',
      });
      res.end('Desk unavailable');
      return;
    }
    try {
      const work = handler(req, res);
      if (work) {
        pending.add(work);
        void work.then(() => pending.delete(work), () => {
          pending.delete(work);
          res.destroy();
        });
      }
    } catch {
      res.destroy();
    }
  });
  server.setTimeout(15_000, socket => socket.destroy());
  const listening = once(server, 'listening');
  const startup = (async () => {
    server.listen(port, '127.0.0.1');
    await listening;
    signal?.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local Desk has no loopback listener');
    origin = new URL(`https://127.0.0.1:${address.port}`).origin;
    host = new URL(origin).host;
    application = await options.compose(origin);
    const routes = application?.routes;
    if (routes?.board instanceof DeskLocalBoard) board = routes.board;
    signal?.throwIfAborted();
    if (typeof application?.close !== 'function' || !routes?.signIn || typeof routes.auth?.authenticate !== 'function' ||
        !board || typeof routes.isCurrentTeamMember !== 'function' ||
        typeof routes.currentAuthority !== 'function' || !board.activePolicy() ||
        !board.activePublication() || routes.currentAuthority() !== board.activePublication()) {
      throw new Error('Incomplete local Desk application');
    }
    assertBrowserSignInOrigin(routes.signIn, routes.auth, origin);
    if (routes.selfSession !== undefined) assertSelfSessionOrigin(routes.selfSession, routes.auth, origin);
    const dispatch = createDeskReadHandler(routes, () => handler !== undefined);
    signal?.throwIfAborted();
    handler = dispatch;
  })();

  function retire() {
    const current = board;
    board = undefined;
    return current?.retireDownloads();
  }

  function close(): Promise<void> {
    if (closing) return closing;
    handler = undefined;
    // These joins are independent: a disconnected client can close its socket
    // before the route (including any download body cleanup) has settled.
    const listenerClosed = listening.then(() => {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      server.close(error => error ? reject(error) : resolve());
      server.closeIdleConnections();
      return promise;
    }, () => {});
    // Snapshot after any synchronous dispatch that re-entered close has returned.
    const drained = Promise.resolve().then(() => Promise.allSettled(pending));
    const settled = Promise.allSettled([listenerClosed, drained]);
    closing = (async () => {
      try {
        await retire();
        await startup.catch(() => {});
        await retire(); // A composer interrupted before returning still owns its resources.
        const [listener] = await settled;
        if (listener.status === 'rejected') throw listener.reason;
      } finally {
        try { if (typeof application?.close === 'function') await application.close(); }
        finally { signal?.removeEventListener('abort', onAbort); }
      }
    })();
    return closing;
  }

  function onAbort() { void close().catch(() => {}); }
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  try {
    await startup;
    signal?.throwIfAborted();
    return Object.freeze({ origin, close });
  } catch (error) {
    try { await close(); }
    catch (cleanup) { throw new AggregateError([error, cleanup], 'Local Desk startup rollback failed'); }
    throw error;
  }
}
