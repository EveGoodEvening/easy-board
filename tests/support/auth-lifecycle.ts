import type {
  AuthLifecycle, AuthRealm, AuthStoreBinding, NewLogin, NewSession, StoredSessionContext, TakenLoginContext,
} from '../../src/server/auth.js';

export type LifecycleOperation = 'save' | 'take' | 'read' | 'issue' | 'revoke';
type Hook = (operation: LifecycleOperation, key: string) => void | Promise<void>;
export interface LifecycleHooks {
  before?: Hook;
  after?: Hook;
}

interface SessionRow extends NewSession {
  readonly key: string;
  readonly context: StoredSessionContext;
  readonly epoch: bigint;
  readonly generation: bigint;
}

interface AttemptRow extends NewLogin {
  readonly key: string;
  readonly epoch: bigint;
  readonly fence: bigint;
  status: 'pending' | 'taken' | 'terminal';
}

const live = (expiry: number, at: number) => Number.isFinite(at) && Number.isFinite(expiry) && expiry > at;
const rejected = { kind: 'rejected' } as const;

/** Single-process test store. Hooks bracket transitions; neither can run within one. */
export function mapAuthLifecycle(bindingInput: AuthStoreBinding, clock: () => number,
  hooks: Readonly<LifecycleHooks> = {}) {
  const binding = Object.freeze({ ...bindingInput });
  const attempts = new Map<string, AttemptRow>();
  const sessions = new Map<string, SessionRow>();
  const takes = new WeakMap<TakenLoginContext, AttemptRow>();
  const stored = new WeakMap<StoredSessionContext, SessionRow>();
  const generations = new Map<string, bigint>(); // The issuer is fixed by the realm.
  let epoch = 1n;
  let fence = 1n;
  const generation = (subject: string) => generations.get(subject) ?? 1n;
  const matches = (realm: AuthRealm) => realm.tenantId === binding.tenantId &&
    realm.installationId === binding.installationId && realm.issuer === binding.issuer && realm.audience === binding.audience;
  const current = (row: SessionRow) => sessions.get(row.key) === row && row.epoch === epoch &&
    row.generation === generation(row.identity.subject);
  const resolve = (context: StoredSessionContext | undefined) => {
    const row = context === undefined ? undefined : stored.get(context);
    return row !== undefined && current(row) ? row : undefined;
  };

  const lifecycle: AuthLifecycle = {
    binding,
    async saveLogin(realm, key, record) {
      await hooks.before?.('save', key);
      if (!matches(realm) || attempts.has(key)) return rejected;
      const { nonce, expiresAt, previousSession } = record;
      const previous = resolve(previousSession);
      if (previousSession !== undefined && previous === undefined) return rejected;
      const at = clock();
      if (!live(expiresAt, at) || (previous !== undefined && !live(previous.expiresAt, at))) return rejected;
      attempts.set(key, { key, nonce, expiresAt, previousSession, epoch, fence, status: 'pending' });
      await hooks.after?.('save', key);
      return { kind: 'saved' };
    },
    async takeLogin(realm, key) {
      await hooks.before?.('take', key);
      if (!matches(realm)) return rejected;
      const row = attempts.get(key);
      if (row?.status !== 'pending') return { kind: 'absent' };
      if (row.epoch !== epoch || row.fence !== fence || !live(row.expiresAt, clock())) {
        row.status = 'terminal';
        return rejected;
      }
      const context = Object.freeze({}) as TakenLoginContext;
      row.status = 'taken';
      takes.set(context, row);
      await hooks.after?.('take', key);
      return { kind: 'taken', context, nonce: row.nonce, expiresAt: row.expiresAt };
    },
    async readSession(realm, key) {
      await hooks.before?.('read', key);
      if (!matches(realm)) return undefined;
      const row = sessions.get(key);
      if (row === undefined || !current(row) || !live(row.expiresAt, clock())) return undefined;
      const result = { identity: { ...row.identity }, expiresAt: row.expiresAt, context: row.context };
      await hooks.after?.('read', key);
      return result;
    },
    async issueSession(realm, key, intent) {
      await hooks.before?.('issue', key);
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
        // The resolved take will be spent even on rejection. A foreign handle never reaches here.
        previous = resolve(attempt.previousSession);
        const { issuer, subject } = intent.session.identity;
        bound = attempt.epoch === epoch && attempt.fence === fence && issuer === binding.issuer &&
          (attempt.previousSession === undefined || previous !== undefined);
        session = { identity: { issuer, subject }, expiresAt: intent.session.expiresAt };
        ({ tokenExpiresAt, tokenValidFrom } = intent);
      } else {
        previous = resolve(intent.previous);
        if (previous === undefined) return rejected;
        session = previous;
      }
      const eligible = bound && !sessions.has(key);
      const subjectGeneration = generation(session.identity.subject);
      const at = eligible ? clock() : NaN;
      const committed = live(session.expiresAt, at) && (previous === undefined || live(previous.expiresAt, at)) &&
        (attempt === undefined || (live(attempt.expiresAt, at) && live(tokenExpiresAt, at) &&
          Number.isFinite(tokenValidFrom) && tokenValidFrom <= at));
      if (attempt !== undefined) attempt.status = 'terminal';
      if (!committed) return rejected;
      const context = Object.freeze({}) as StoredSessionContext;
      const row = { key, context, identity: session.identity, expiresAt: session.expiresAt,
        epoch, generation: subjectGeneration };
      sessions.set(key, row);
      stored.set(context, row);
      if (previous !== undefined) sessions.delete(previous.key);
      await hooks.after?.('issue', key);
      return { kind: 'issued', expiresAt: row.expiresAt };
    },
    async revokeSession(realm, key) {
      await hooks.before?.('revoke', key);
      if (!matches(realm)) return;
      sessions.delete(key);
      await hooks.after?.('revoke', key);
    },
  };

  return {
    lifecycle,
    inspectCurrentSession(context: StoredSessionContext) {
      const row = resolve(context);
      return row === undefined ? undefined : {
        binding, identity: Object.freeze({ ...row.identity }), expiresAt: row.expiresAt,
      };
    },
    attemptRows: () => new Map([...attempts].map(([key, { nonce, status, expiresAt }]) => [key, { nonce, status, expiresAt }])),
    sessionRows: () => new Map([...sessions].map(([key, { identity, expiresAt }]) => [key, { identity: { ...identity }, expiresAt }])),
    replaceLoginExpiry(key: string, expiresAt: number) {
      const row = attempts.get(key);
      if (row === undefined || row.status !== 'pending') throw new Error('Expected a pending attempt');
      attempts.set(key, { ...row, expiresAt });
    },
    replaceSessionExpiry(key: string, expiresAt: number) {
      const row = sessions.get(key);
      if (row === undefined) throw new Error('Expected a stored session');
      const context = Object.freeze({}) as StoredSessionContext;
      const replacement = { ...row, expiresAt, context };
      sessions.set(key, replacement);
      stored.set(context, replacement);
    },
    advanceEpoch() { epoch += 1n; },
    advanceFence() { fence += 1n; },
    advanceGeneration(subject: string) { generations.set(subject, generation(subject) + 1n); },
  };
}
