import { createPublicKey, type JsonWebKey, type KeyObject } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';

type SigningJwk = JsonWebKey & { readonly kid?: string; readonly alg?: string; readonly use?: string; readonly key_ops?: readonly string[] };
type StaticSet = { readonly keys: readonly SigningJwk[] };
type KeyLookup = (kid: string) => KeyObject | undefined;
export interface SigningKeySnapshot {
  readonly get: KeyLookup;
  assertCurrent(): void;
}
export interface SigningKeySource {
  readonly issuer: string;
  read(): Promise<SigningKeySnapshot>;
}
export type SigningKeyInput = { readonly jwks: StaticSet; readonly keySource?: never } |
  { readonly keySource: SigningKeySource; readonly jwks?: never };

const maxBody = 64 * 1024;
const lifetimeMs = 5000;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const unavailable = () => new Error('Signing keys unavailable');

function uint(value: unknown): Buffer {
  // At most 8192 bits, before OpenSSL import. JWK integers use minimal unsigned base64url.
  if (typeof value !== 'string' || !value.length || value.length > 1366) throw unavailable();
  const bytes = Buffer.from(value, 'base64url');
  if (!bytes[0] || bytes.toString('base64url') !== value) throw unavailable();
  return bytes;
}

function checkEntry(value: unknown): SigningJwk {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable();
  const j = value as Record<string, unknown>;
  if (typeof j.kty !== 'string' || !j.kty || [j.kid, j.alg, j.use].some(s => s !== undefined && (typeof s !== 'string' || !s)) ||
      (j.key_ops !== undefined && (!Array.isArray(j.key_ops) || !j.key_ops.every(o => typeof o === 'string' && o.length))) ||
      (j.kty === 'RSA' && ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth'].some(k => Object.hasOwn(j, k)))) throw unavailable();
  return j as SigningJwk;
}

function prepareKeys(inputs: readonly unknown[], remote: boolean): KeyLookup {
  const keys = new Map<string, KeyObject>();
  for (const raw of inputs) {
    const key = remote ? checkEntry(raw) : raw as SigningJwk;
    if (key.kty !== 'RSA' || !key.kid || key.d !== undefined || (key.alg !== undefined && key.alg !== 'RS256') ||
        (key.use !== undefined && key.use !== 'sig') || (key.key_ops !== undefined && !key.key_ops.includes('verify'))) continue;
    if (remote) {
      const n = uint(key.n), e = uint(key.e);
      if (!(n[n.length - 1]! & 1) || !(e[e.length - 1]! & 1) || (e.length === 1 && e[0]! < 3) ||
          e.length > n.length || (e.length === n.length && e.compare(n) >= 0)) throw unavailable();
    }
    const imported = createPublicKey({ key, format: 'jwk' });
    if (imported.asymmetricKeyType !== 'rsa' || (imported.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
      if (remote) throw unavailable();
      continue;
    }
    if (keys.has(key.kid)) throw new Error('Duplicate RS256 key ID');
    keys.set(key.kid, imported);
  }
  if (!remote && !keys.size) throw new Error('No trusted RS256 signing keys');
  return kid => keys.get(kid);
}

export function staticSigningKeys(set: StaticSet): KeyLookup {
  return prepareKeys(set.keys, false);
}

// Settle only after both owned HTTP handles close, even on abort or parse failure.
async function readPublication(url: URL, ca: string | undefined, signal: AbortSignal): Promise<KeyLookup> {
  const { promise, resolve, reject } = Promise.withResolvers<KeyLookup>();
  let response: IncomingMessage | undefined;
  let requestClosed = false, responseClosed = true, failed = false;
  let lookup: KeyLookup | undefined;
  const settle = () => {
    if (requestClosed && responseClosed) {
      if (!failed && lookup && !signal.aborted) resolve(lookup);
      else reject(unavailable());
    }
  };
  const fail = () => { failed = true; response?.destroy(); req.destroy(); };
  const req = request(url, { method: 'GET', agent: false, ca, rejectUnauthorized: true, signal, maxHeaderSize: 16 * 1024,
    headers: { Accept: 'application/jwk-set+json, application/json', 'Cache-Control': 'no-cache', Connection: 'close' } }, res => {
    response = res;
    responseClosed = false;
    res.once('close', () => { responseClosed = true; settle(); });
    res.on('error', fail);
    const types = res.headersDistinct['content-type'];
    const encoding = res.headersDistinct['content-encoding'];
    const mime = types?.[0]?.split(';', 1)[0]?.trim().toLowerCase();
    if (res.statusCode !== 200 || types?.length !== 1 || (mime !== 'application/json' && mime !== 'application/jwk-set+json') ||
        (encoding && (encoding.length !== 1 || encoding[0]?.trim().toLowerCase() !== 'identity')) ||
        Number(res.headers['content-length']) > maxBody) return fail();
    let size = 0;
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBody) fail();
      else chunks.push(chunk);
    });
    res.once('end', () => {
      if (failed || !res.complete || size > maxBody || signal.aborted) return fail();
      try {
        const set: unknown = JSON.parse(utf8.decode(Buffer.concat(chunks, size)));
        if (!set || typeof set !== 'object' || !('keys' in set) || !Array.isArray(set.keys) || set.keys.length > 32) return fail();
        lookup = prepareKeys(set.keys, true);
      } catch { fail(); }
    });
  });
  req.on('error', fail);
  // Leave `upgrade` unhandled: Node closes a 101 socket. No ordinary response means no key publication.
  req.once('close', () => { requestClosed = true; settle(); });
  req.end();
  return promise;
}

/** Server-owned trust inputs; no discovery, redirects, token-derived selectors or cross-login cache. */
export function createFixedSigningKeySource({ issuer, url, ca, monotonicNow = () => performance.now() }: {
  readonly issuer: string; readonly url: string; readonly ca?: string; readonly monotonicNow?: () => number;
}): SigningKeySource & { close(): Promise<void> } {
  const origin = new URL(issuer), endpoint = new URL(url);
  if (origin.protocol !== 'https:' || origin.origin !== issuer || endpoint.protocol !== 'https:' ||
      endpoint.origin + endpoint.pathname !== url || endpoint.href !== url) throw new Error('Invalid fixed signing key source');
  let publication: symbol | undefined, pending: Promise<SigningKeySnapshot> | undefined;
  let controller: AbortController | undefined, closed: Promise<void> | undefined;
  let retired = false;
  return Object.freeze({ issuer,
    read(): Promise<SigningKeySnapshot> {
      if (retired) return Promise.reject(unavailable());
      if (pending) return pending;
      const start = monotonicNow();
      if (!Number.isFinite(start)) return Promise.reject(unavailable());
      const abort = new AbortController();
      controller = abort;
      const id = Symbol();
      const assertLive = () => {
        const elapsed = monotonicNow() - start;
        if (retired || abort.signal.aborted || !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= lifetimeMs) throw unavailable();
      };
      const timer = setTimeout(() => abort.abort(), lifetimeMs).unref();
      const round = readPublication(endpoint, ca, abort.signal).then(get => {
        assertLive();
        publication = id;
        return Object.freeze({ get, assertCurrent() { assertLive(); if (publication !== id) throw unavailable(); } });
      }).finally(() => {
        clearTimeout(timer);
        if (pending === round) { pending = undefined; controller = undefined; }
      });
      pending = round;
      return round;
    },
    close(): Promise<void> {
      if (!closed) {
        retired = true;
        publication = undefined;
        controller?.abort();
        closed = pending ? pending.then(() => undefined, () => undefined) : Promise.resolve();
      }
      return closed;
    },
  });
}
