import {
  AuthStorageError, type AuthLifecycle, type AuthRealm, type AuthStoreBinding, type NewLogin,
  type NewSession, type StoredSessionContext, type TakenLoginContext,
} from './auth.js';

interface SessionRow extends NewSession {
  readonly key: string;
  readonly context: StoredSessionContext;
}
interface AttemptRow extends NewLogin {
  readonly key: string;
  status: 'pending' | 'taken' | 'terminal';
}
const live = (expiry: number, at: number) => Number.isFinite(at) && Number.isFinite(expiry) && expiry > at;
const rejected = Object.freeze({ kind: 'rejected' } as const);
const rowLimit = 1024;

// Keep live guarantees intact at capacity. Reclaim expired rows only when an insert needs room.
function hasRoom<T extends { readonly expiresAt: number }>(rows: Map<string, T>, at: number) {
  if (rows.size < rowLimit) return true;
  for (const [key, row] of rows) if (row.expiresAt <= at) rows.delete(key);
  return rows.size < rowLimit;
}

/** One process, no persistence. The trusted clock must be synchronous and non-reentrant. */
export function createLocalAuthLifecycle(input: AuthStoreBinding, now: () => number = () => Date.now() / 1000) {
  if (!input || ![input.tenantId, input.installationId, input.boardId, input.resource, input.issuer, input.audience]
    .every(value => typeof value === 'string' && value.trim()) || typeof input.incarnation !== 'bigint' ||
      input.incarnation < 1n || typeof now !== 'function') throw new Error('Invalid local auth binding');
  const binding = Object.freeze({ ...input });
  const attempts = new Map<string, AttemptRow>();
  const sessions = new Map<string, SessionRow>();
  const takes = new WeakMap<TakenLoginContext, AttemptRow>();
  const stored = new WeakMap<StoredSessionContext, SessionRow>();
  let closed = false;
  let highWater = -Infinity;
  function sample() {
    try {
      const at = now();
      if (Number.isFinite(at) && at >= highWater) return highWater = at;
    } catch { /* An unavailable clock cannot establish a live deadline. */ }
    return NaN;
  }
  function open() {
    if (closed) throw new AuthStorageError('unavailable');
  }
  const matches = (realm: AuthRealm) => realm.tenantId === binding.tenantId &&
    realm.installationId === binding.installationId && realm.issuer === binding.issuer && realm.audience === binding.audience;
  function resolve(context: StoredSessionContext | undefined) {
    const row = context === undefined ? undefined : stored.get(context);
    return row !== undefined && sessions.get(row.key) === row ? row : undefined;
  }

  // Each transition runs to completion without yielding, including its final trusted time sample.
  const lifecycle = Object.freeze<AuthLifecycle>({
    binding,
    async saveLogin(realm, key, record) {
      open();
      if (!matches(realm) || attempts.has(key)) return rejected;
      const { nonce, expiresAt, previousSession } = record;
      const previous = resolve(previousSession);
      if (previousSession !== undefined && previous === undefined) return rejected;
      const at = sample();
      if (!live(expiresAt, at) || (previous !== undefined && !live(previous.expiresAt, at)) || !hasRoom(attempts, at)) return rejected;
      attempts.set(key, { key, nonce, expiresAt, previousSession, status: 'pending' });
      return { kind: 'saved' };
    },
    async takeLogin(realm, key) {
      open();
      if (!matches(realm)) return rejected;
      const row = attempts.get(key);
      if (row?.status !== 'pending') return { kind: 'absent' };
      if (!live(row.expiresAt, sample())) {
        row.status = 'terminal';
        return rejected;
      }
      const context = Object.freeze({}) as TakenLoginContext;
      row.status = 'taken';
      takes.set(context, row);
      return { kind: 'taken', context, nonce: row.nonce, expiresAt: row.expiresAt };
    },
    async readSession(realm, key) {
      open();
      if (!matches(realm)) return undefined;
      const row = sessions.get(key);
      const at = sample();
      if (!row || row.expiresAt <= highWater) return undefined;
      if (!Number.isFinite(at)) throw new AuthStorageError('unavailable');
      return { identity: { ...row.identity }, expiresAt: row.expiresAt, context: row.context };
    },
    async issueSession(realm, key, intent) {
      open();
      if (!matches(realm)) return rejected;
      let attempt: AttemptRow | undefined;
      let previous: SessionRow | undefined;
      let session: NewSession;
      let bound = true;
      let tokenExpiresAt = 0;
      let tokenValidFrom = 0;
      if (intent.kind === 'login') {
        attempt = takes.get(intent.take);
        if (attempt?.status !== 'taken' || attempts.get(attempt.key) !== attempt) return rejected;
        previous = resolve(attempt.previousSession);
        const { issuer, subject } = intent.session.identity;
        bound = issuer === binding.issuer && (attempt.previousSession === undefined || previous !== undefined);
        session = { identity: Object.freeze({ issuer, subject }), expiresAt: intent.session.expiresAt };
        ({ tokenExpiresAt, tokenValidFrom } = intent);
      } else {
        previous = resolve(intent.previous);
        if (!previous) return rejected;
        session = previous;
      }
      const at = bound && !sessions.has(key) ? sample() : NaN;
      const committed = live(session.expiresAt, at) && (previous === undefined || live(previous.expiresAt, at)) &&
        (attempt === undefined || (live(attempt.expiresAt, at) && live(tokenExpiresAt, at) &&
          Number.isFinite(tokenValidFrom) && tokenValidFrom <= at));
      if (attempt) attempt.status = 'terminal';
      if (!committed || (previous === undefined && !hasRoom(sessions, at))) return rejected;
      const context = Object.freeze({}) as StoredSessionContext;
      const row: SessionRow = { key, context, identity: session.identity, expiresAt: session.expiresAt };
      sessions.set(key, row);
      stored.set(context, row);
      if (previous) sessions.delete(previous.key);
      return { kind: 'issued', expiresAt: row.expiresAt };
    },
    async revokeSession(realm, key) {
      open();
      if (matches(realm)) sessions.delete(key);
    },
  });
  return Object.freeze({
    binding, lifecycle,
    inspectCurrentSession(context: StoredSessionContext) {
      open();
      const row = resolve(context);
      const at = sample();
      if (!row || row.expiresAt <= highWater) return undefined;
      if (!Number.isFinite(at)) throw new AuthStorageError('unavailable');
      return { binding, identity: Object.freeze({ ...row.identity }), expiresAt: row.expiresAt };
    },
    close() {
      closed = true;
      attempts.clear();
      sessions.clear();
    },
  });
}
