import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { parseSpaceSettingsValue } from '../../src/domain/space-settings.js';
import { createAuth, type ConfigActionContext, type ConfigReadContext } from '../../src/server/auth.js';
import {
  createSpaceSettings, createSpaceSettingsWithReservations, type SettingsInsertAttempt, type SettingsInsertInterval,
  type SettingsInsertReservation, type SettingsWriterCoverage, type SpaceSettingsAuthoritySnapshot,
  type SpaceSettingsBinding, type SpaceSettingsObservation,
} from '../../src/server/space-settings.js';
import { mapAuthLifecycle, type LifecycleHooks } from './auth-lifecycle.js';

export const startTime = 1_800_000_000;
export const target = 'notes/sample';
export const sibling = 'notes/other';
const issuer = 'https://settings-fixture.invalid';
const audience = 'settings-local';
export const admin = Object.freeze({ issuer, subject: 'fixture-admin' });
export const reader = Object.freeze({ issuer, subject: 'fixture-reader' });
const installation = Object.freeze({ tenantId: 'settings-team', installationId: 'settings-installation' });
const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const header = { alg: 'RS256', kid: 'settings-fixture' };
const jwks = { keys: [{ ...key.publicKey.export({ format: 'jwk' }), ...header, use: 'sig' }] };
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
type Policy = Pick<SpaceSettingsAuthoritySnapshot, 'config' | 'eligibility' | 'rights' | 'initial' | 'catalog'>;
type SettingsHooks = NonNullable<Parameters<typeof createSpaceSettings>[0]['hooks']>;
const catalogRevision = 'desk-local-catalog/1';
const cell = 'standalone';

class SpaceSettingsFixtureAuthority {
  readonly owner = Object.freeze({});
  #snapshot: SpaceSettingsAuthoritySnapshot;

  constructor(binding: SpaceSettingsBinding) {
    const { boardId } = binding.auth;
    const window = { validFrom: startTime, expiresAt: startTime + 90_000 };
    const proof = { ...window, binding };
    this.#snapshot = this.#copy(binding, 1n, {
      config: { ...installation, boardId,
        roster: [{ identity: admin, role: 'admin' }, { identity: reader, role: 'member' }],
        spaces: [{ id: target, audience: [admin, reader], approvers: [] },
          { id: sibling, audience: [admin], approvers: [] }],
      },
      eligibility: [admin, reader].map((identity) => ({ ...proof, identity, eligible: true })),
      rights: [target, sibling].flatMap((spaceId) => [admin, reader].map((identity) => ({
        ...installation, boardId, spaceId, ...proof, identity, principal: binding.principal, actions: ['read'],
      }))),
      initial: [target, sibling].map((spaceId) => ({ ...proof, identity: admin, spaceId })),
      catalog: [{ ...proof, identity: admin, action: 'catalog.provision', spaceId: target,
        audience: [admin, reader], catalogRevision, cell, effects: ['channel.create', 'settings.insert', 'example.create'] }],
    });
  }

  current() { return this.#snapshot; }

  revise(change: (policy: Policy) => Policy) {
    this.#snapshot = this.#copy(this.#snapshot.binding, this.#snapshot.revision + 1n, change(this.#snapshot));
  }

  async withRegistrationAtSameRevision(binding: SpaceSettingsBinding, check: () => Promise<void>) {
    const original = this.#snapshot;
    const rebind = <T extends { readonly binding: SpaceSettingsBinding }>(proof: T) => ({ ...proof, binding });
    // Deliberately bypass revision invalidation so the registration fence must reject the snapshot.
    this.#snapshot = this.#copy(binding, original.revision, {
      config: original.config,
      eligibility: original.eligibility.map(rebind),
      rights: original.rights.map(rebind),
      initial: original.initial.map(rebind),
      catalog: (original.catalog ?? []).map(rebind),
    });
    try {
      await check();
    } finally {
      this.#snapshot = original;
    }
  }

  #copy(binding: SpaceSettingsBinding, revision: bigint, policy: Policy): SpaceSettingsAuthoritySnapshot {
    const { config } = policy;
    return Object.freeze({ owner: this.owner, binding, revision,
      config: Object.freeze({ ...config,
        roster: Object.freeze(config.roster.map((entry) => Object.freeze({ ...entry,
          identity: Object.freeze({ ...entry.identity }),
        }))),
        spaces: Object.freeze(config.spaces.map((space) => Object.freeze({ ...space,
          audience: Object.freeze(space.audience.map((id) => Object.freeze({ ...id }))),
          approvers: Object.freeze(space.approvers.map((id) => Object.freeze({ ...id }))),
        }))),
      }),
      eligibility: Object.freeze(policy.eligibility.map((proof) => Object.freeze({
        ...proof, identity: Object.freeze({ ...proof.identity }),
      }))),
      rights: Object.freeze(policy.rights.map((proof) => Object.freeze({
        ...proof, identity: Object.freeze({ ...proof.identity }), actions: Object.freeze([...proof.actions]),
      }))),
      initial: Object.freeze(policy.initial.map((proof) => Object.freeze({
        ...proof, identity: Object.freeze({ ...proof.identity }),
      }))),
      catalog: Object.freeze((policy.catalog ?? []).map((proof) => Object.freeze({
        ...proof, identity: Object.freeze({ ...proof.identity }),
        audience: Object.freeze(proof.audience.map((id) => Object.freeze({ ...id }))),
        effects: Object.freeze([...proof.effects]),
      }))),
    });
  }
}

export function spaceSettingsFixture(overrides: Partial<Pick<SpaceSettingsBinding, 'resource' | 'incarnation' | 'source'>> = {},
  withReservations = false) {
  let time = startTime;
  let highWater = startTime;
  let clockRevision = 0n;
  let samples = 0;
  const now = () => time;
  const authHooks: LifecycleHooks = {};
  const sessions = mapAuthLifecycle({ ...installation, issuer, audience, boardId: 'settings-board',
    resource: 'settings-auth', incarnation: 1n }, now, authHooks);
  const binding = Object.freeze({ auth: sessions.lifecycle.binding, source: Object.freeze({}),
    principal: Object.freeze({}), resource: 'ordinary-settings', incarnation: 1n, ...overrides });
  const original = new SpaceSettingsFixtureAuthority(binding);
  let owner = original;
  const hooks: { -readonly [K in keyof SettingsHooks]: SettingsHooks[K] } = {};
  const authOptions = { issuer, audience, installation, jwks };
  const auth = createAuth({ ...authOptions, now, lifecycle: sessions.lifecycle });
  const options = { auth: authOptions, sessions, binding, now: () => { ++samples; return time; }, hooks,
    authority: { owner: original.owner, current: () => owner.current() } };
  type Attempt = {
    readonly registration: SettingsInsertAttempt;
    retired?: true;
    interval?: SettingsInsertInterval;
  };
  const attempts = new WeakMap<object, Attempt>();
  let sourceRegistration = binding.source;
  const coverage = new Map<string, SettingsWriterCoverage>(
    [target, sibling].map((spaceId) => [spaceId, { pending: new Set(), revision: 0n, readOrdinal: 0n }]));
  const internal = withReservations ? createSpaceSettingsWithReservations(options, {
    owner: original.owner,
    coverage,
    currentSource: () => sourceRegistration,
    registeredAttempt: (key) => attempts.get(key)?.registration,
    currentAttempt(key) {
      const attempt = attempts.get(key);
      return attempt !== undefined && !attempt.retired ? attempt.registration : undefined;
    },
    currentInterval: (key) => attempts.get(key)?.interval,
    clockRevision: () => clockRevision,
  }) : undefined;
  const settingsCore = internal?.settings ?? createSpaceSettings(options);
  const jobs = new Set<Promise<unknown>>();
  function track<T>(job: Promise<T>) {
    jobs.add(job);
    const settled = () => { jobs.delete(job); };
    void job.then(settled, settled);
    return job;
  }
  const settings = { ...settingsCore,
    insertSpaceSettings: (...args: Parameters<typeof settingsCore.insertSpaceSettings>) =>
      track(settingsCore.insertSpaceSettings(...args)),
    editSpaceSettings: (...args: Parameters<typeof settingsCore.editSpaceSettings>) =>
      track(settingsCore.editSpaceSettings(...args)),
    removeSpaceSettings: (...args: Parameters<typeof settingsCore.removeSpaceSettings>) =>
      track(settingsCore.removeSpaceSettings(...args)),
  };

  function acquire(key: object) {
    const attempt = attempts.get(key);
    assert.ok(attempt && attempt.interval === undefined);
    const writers = coverage.get(attempt.registration.spaceId);
    assert.ok(writers && writers.pending.size === 0);
    attempt.interval = Object.freeze({ attempt: attempt.registration, coverage: writers,
      baseline: writers.revision, readBaseline: writers.readOrdinal });
  }

  const catalog = {
    register(writer: ConfigActionContext, viewer: ConfigReadContext, input: unknown,
      intent: { readonly cell?: string; readonly catalogRevision?: string; readonly spaceId?: string } = {}) {
      assert.ok(internal);
      const value = parseSpaceSettingsValue(input);
      assert.ok(value, 'Invalid registered settings value');
      const authority = owner.current();
      const scope = { spaceId: target, catalogRevision, cell, ...intent };
      const grant = authority.catalog?.find((entry) =>
        entry.spaceId === scope.spaceId && entry.catalogRevision === scope.catalogRevision && entry.cell === scope.cell);
      const key = Object.freeze({});
      const registration = Object.freeze({ owner: original.owner, binding, authority, grant,
        writer, reader: viewer, value, ...scope });
      attempts.set(key, { registration });
      acquire(key);
      return key;
    },
    reserve(key: object, context: ConfigActionContext, attemptOwner = original.owner) {
      assert.ok(internal);
      return internal.reservation.reserve(attemptOwner, key, context);
    },
    dispatch(key: object, reservation: SettingsInsertReservation, context: ConfigActionContext,
      pair: { readonly reader: ConfigReadContext; readonly observation: SpaceSettingsObservation },
      attemptOwner = original.owner) {
      assert.ok(internal);
      return track(internal.reservation.dispatch(attemptOwner, key, reservation, context, pair));
    },
    inspect(key: object, reservation: SettingsInsertReservation, attemptOwner = original.owner) {
      assert.ok(internal);
      return internal.reservation.inspect(attemptOwner, key, reservation);
    },
    close(key: object, reservation: SettingsInsertReservation, attemptOwner = original.owner) {
      assert.ok(internal);
      return internal.reservation.close(attemptOwner, key, reservation);
    },
    release(key: object) {
      const attempt = attempts.get(key);
      assert.ok(attempt);
      delete attempt.interval;
    },
    acquire,
    replaceCoverage(spaceId: string) {
      assert.equal(coverage.get(spaceId)?.pending.size, 0);
      coverage.set(spaceId, { pending: new Set(), revision: 0n, readOrdinal: 0n });
    },
    replaceSource() {
      sourceRegistration = Object.freeze({});
      return sourceRegistration;
    },
    replaceAttempt(key: object) {
      const attempt = attempts.get(key);
      assert.ok(attempt);
      attempt.retired = true;
    },
    async drain() {
      while (jobs.size > 0) await Promise.allSettled(jobs);
    },
  };

  async function login(subject: string = admin.subject, tokenIssuer: string = issuer) {
    const attempt = await auth.beginLogin();
    assert.ok(attempt);
    const session = await auth.completeLogin(attempt.browserSession, attempt.state, () => {
      const body = { iss: tokenIssuer, aud: audience, sub: subject, nonce: attempt.nonce, iat: time, exp: time + 60 };
      const signed = `${encode(header)}.${encode(body)}`;
      return Promise.resolve(`${signed}.${sign('RSA-SHA256', Buffer.from(signed), key.privateKey).toString('base64url')}`);
    });
    return session;
  }

  async function credentials(subject: string = admin.subject) {
    const session = await login(subject);
    assert.ok(session);
    const csrf = await auth.csrfToken(session.token, 'space.configure');
    assert.ok(csrf);
    return { ...session, csrf };
  }

  return { auth, authHooks, settings, sessions, hooks, login, credentials, binding, catalog, authority: original,
    clockSamples: () => samples,
    replaceOwner() { owner = new SpaceSettingsFixtureAuthority(binding); return owner; },
    restoreOwner() { original.revise((policy) => policy); owner = original; },
    setTime(next: number) {
      if (Number.isFinite(next)) {
        assert.ok(next >= highWater, 'settings time cannot rewind');
        highWater = next;
      } else {
        ++clockRevision;
      }
      time = next;
    },
    rewindClockForTest(next: number) {
      assert.ok(Number.isFinite(next) && next < highWater);
      ++clockRevision;
      time = next;
    },
  };
}

export function pauseTransition() {
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  return {
    entered: entered.promise,
    resume: resume.resolve,
    hold() { entered.resolve(); return resume.promise; },
  };
}
