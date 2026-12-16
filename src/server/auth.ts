import { createHash, createHmac, randomBytes, timingSafeEqual, verify, type KeyObject } from 'node:crypto';
import type { InstallationScope, SubjectId } from './config.js';
import { staticSigningKeys, type SigningKeyInput } from './signing-keys.js';

export interface AuthRealm extends InstallationScope {
  readonly issuer: string;
  readonly audience: string;
}

export interface AuthStoreBinding extends AuthRealm {
  readonly boardId: string;
  readonly resource: string;
  readonly incarnation: bigint;
}

declare const takenLoginBrand: unique symbol;
declare const storedSessionBrand: unique symbol;
export type TakenLoginContext = { readonly [takenLoginBrand]: true };
export type StoredSessionContext = { readonly [storedSessionBrand]: true };

export interface NewLogin {
  readonly nonce: string;
  readonly expiresAt: number;
  readonly previousSession: StoredSessionContext | undefined;
}

export interface NewSession {
  readonly identity: SubjectId;
  readonly expiresAt: number;
}

export interface StoredSession extends NewSession {
  readonly context: StoredSessionContext;
}

export type SessionIssuance =
  | { readonly kind: 'login'; readonly take: TakenLoginContext; readonly session: NewSession;
      readonly tokenExpiresAt: number; readonly tokenValidFrom: number }
  | { readonly kind: 'rotation'; readonly previous: StoredSessionContext };

type Rejected = { readonly kind: 'rejected' };
type SaveLoginResult = { readonly kind: 'saved' } | Rejected;
type TakeLoginResult =
  | { readonly kind: 'taken'; readonly nonce: string; readonly expiresAt: number; readonly context: TakenLoginContext }
  | { readonly kind: 'absent' } | Rejected;
type IssueSessionResult = { readonly kind: 'issued'; readonly expiresAt: number } | Rejected;

/** `unavailable`: known no effect. `unknown`: the operation may have committed. */
export class AuthStorageError extends Error {
  constructor(readonly kind: 'unavailable' | 'unknown', options?: ErrorOptions) {
    super(`Auth storage ${kind}`, options);
    this.name = 'AuthStorageError';
  }
}

/** Caller-owned storage, bound to one trusted Board/store incarnation. Keys are digests, never credentials. */
export interface AuthLifecycle {
  readonly binding: AuthStoreBinding;
  /** Insert only, with a live deadline and the exact captured predecessor if supplied. */
  saveLogin(realm: AuthRealm, key: string, record: NewLogin): Promise<SaveLoginResult>;
  /** Only the exact live pending record yields a handle. A matching time-invalid attempt is burned. */
  takeLogin(realm: AuthRealm, key: string): Promise<TakeLoginResult>;
  /** Read current state, not a cache or lagging replica. Failure is not absence. */
  readSession(realm: AuthRealm, key: string): Promise<StoredSession | undefined>;
  /**
   * Resolve the intent to exact current rows. Sample finite trusted Unix seconds at the atomic
   * commit. All applicable deadlines must be finite and strictly live; a verified token lower
   * bound must be finite and no later than that sample. Derive saved attempt/predecessor and
   * rotation identity/expiry in storage. Serialize replacement with revocation. On rejection,
   * leave sessions unchanged and spend any resolved take without reopening the attempt.
   */
  issueSession(realm: AuthRealm, key: string, intent: SessionIssuance): Promise<IssueSessionResult>;
  /** Revoke this credential only, not a successor already issued under another key. */
  revokeSession(realm: AuthRealm, key: string): Promise<void>;
}

export function createAuth(options: AuthSettings & SigningKeyInput) {
  return authCore(options).auth;
}

const configActions = [
  'member.invite', 'member.set-role', 'member.remove', 'invite.accept', 'invite.revoke',
  'space.configure', 'space.manage-access', 'mapping.configure', 'preferences.self',
] as const;
type ConfigAction = typeof configActions[number];
const isConfigAction = (action: string): action is ConfigAction => configActions.some((allowed) => allowed === action);

declare const configActionBrand: unique symbol;
export type ConfigActionContext = { readonly [configActionBrand]: true };
declare const configReadBrand: unique symbol;
export type ConfigReadContext = { readonly [configReadBrand]: true };

interface AuthorityObservation {
  /** Exact trusted binding owned by the configured lifecycle, not a request claim. */
  readonly binding: AuthStoreBinding;
  readonly revision: bigint;
}

interface ConfigActionEvidence {
  readonly action: ConfigAction;
  readonly session: StoredSessionContext;
  readonly authority: AuthorityObservation;
}

interface ConfigReadEvidence {
  readonly session: StoredSessionContext;
  readonly identity: SubjectId;
  readonly authority: AuthorityObservation;
}

/** Unwired server-only seam. Evidence is an observation, not write authority or a commit fence. */
export function createConfigAuthenticator(
  options: AuthOptions,
  authority: { observe(): AuthorityObservation | undefined },
) {
  const { checkMutation, readActive } = authCore(options);
  const binding = options.lifecycle.binding;
  const contexts = new WeakMap<ConfigActionContext, ConfigActionEvidence>();
  const reads = new WeakMap<ConfigReadContext, ConfigReadEvidence>();
  function observe(): AuthorityObservation | undefined {
    const observed = authority.observe();
    if (observed === undefined || observed.binding !== binding) return undefined;
    const { revision } = observed;
    if (typeof revision !== 'bigint' || revision <= 0n || revision > 0x7fff_ffff_ffff_ffffn) return undefined;
    return Object.freeze({ binding, revision });
  }
  return {
    async authenticateConfigMutation(
      token: string | undefined, action: string, csrf: string | undefined,
    ): Promise<ConfigActionContext | undefined> {
      if (!isConfigAction(action)) return undefined;
      const record = await checkMutation(token, action, csrf);
      if (record === undefined) return undefined;
      const observed = observe();
      if (observed === undefined) return undefined;
      const context = Object.freeze({}) as ConfigActionContext;
      contexts.set(context, Object.freeze({ action, session: record.context, authority: observed }));
      return context;
    },

    /** Only this authenticator can resolve its context, and only for the expected action. */
    resolve(context: ConfigActionContext, expectedAction: string): ConfigActionEvidence | undefined {
      const evidence = contexts.get(context);
      return evidence?.action === expectedAction ? evidence : undefined;
    },

    async authenticateConfigRead(token: string | undefined): Promise<ConfigReadContext | undefined> {
      const record = await readActive(token);
      if (record === undefined) return undefined;
      const observed = observe();
      if (observed === undefined) return undefined;
      const context = Object.freeze({}) as ConfigReadContext;
      reads.set(context, Object.freeze({
        session: record.context, identity: Object.freeze({ ...record.identity }), authority: observed,
      }));
      return context;
    },

    resolveRead(context: ConfigReadContext): ConfigReadEvidence | undefined {
      return reads.get(context);
    },
  };
}

interface AuthSettings {
  readonly installation: InstallationScope;
  /** Injected trusted sign-in provider inputs, never from the request or the JWT. */
  readonly issuer: string;
  readonly audience: string;
  /** Trusted Unix time in seconds. No clock skew tolerance is applied to ID tokens. */
  readonly now: () => number;
  readonly lifecycle: AuthLifecycle;
}
type AuthOptions = AuthSettings & Extract<SigningKeyInput, { readonly jwks: unknown }>;

/** Identity only. Resolve current team eligibility independently before calling access.ts. */
export interface AuthenticatedIdentity extends InstallationScope {
  readonly identity: SubjectId;
}

interface CommandSessionSource {
  readonly lifecycle: AuthLifecycle;
  readonly binding: AuthStoreBinding;
  /** Synchronous, non-reentrant read of the exact context by its owner. */
  inspectCurrentSession(context: StoredSessionContext): {
    readonly binding: AuthStoreBinding;
    readonly identity: SubjectId;
    readonly expiresAt: number;
  } | undefined;
}

const commandIntents = {
  'decision-initial:approve': { step: 'initial', checkedAction: 'decision-initial:approve' },
  'decision-initial:deny': { step: 'initial', checkedAction: 'decision-initial:deny' },
  'decision-initial:answer': { step: 'initial', checkedAction: 'decision-initial:answer' },
  'decision-confirm:approve': { step: 'confirm', checkedAction: 'decision-confirm:approve' },
  'decision-confirm:deny': { step: 'confirm', checkedAction: 'decision-confirm:deny' },
  'decision-dismiss:approve': { step: 'dismiss', checkedAction: 'decision-dismiss:approve' },
  'decision-dismiss:deny': { step: 'dismiss', checkedAction: 'decision-dismiss:deny' },
  'task-cancel': { step: 'cancel', checkedAction: 'task-cancel' },
} as const;

function isCommandAction(action: string): action is keyof typeof commandIntents {
  return Object.hasOwn(commandIntents, action);
}

type CheckedCommandStep = typeof commandIntents[keyof typeof commandIntents];

export type CommandMutationObservation = AuthenticatedIdentity & CheckedCommandStep & {
  readonly sessionRef: string;
  readonly observedAt: number;
  readonly validUntil: number;
};

const commandSessionDomain = 'desk-command-session:v1';

/** Unwired server-only observation. Neither the observation nor its correlation grants authority. */
export function createCommandAuthenticator(options: AuthOptions, source: CommandSessionSource) {
  const { lifecycle, now, issuer, audience, installation: { tenantId, installationId } } = options;
  const { binding, inspectCurrentSession } = source;
  const { boardId, resource, incarnation } = binding;
  const bindingIsPinned = () => binding.tenantId === tenantId && binding.installationId === installationId
    && binding.issuer === issuer && binding.audience === audience && binding.boardId === boardId
    && binding.resource === resource && binding.incarnation === incarnation;
  const sourceIsPinned = () => source.lifecycle === lifecycle && source.binding === binding
    && source.inspectCurrentSession === inspectCurrentSession && lifecycle.binding === binding && bindingIsPinned();
  if (!sourceIsPinned() || typeof inspectCurrentSession !== 'function'
    || typeof boardId !== 'string' || boardId.length === 0 || typeof resource !== 'string' || resource.length === 0
    || typeof incarnation !== 'bigint' || incarnation <= 0n || incarnation > 0x7fff_ffff_ffff_ffffn) {
    throw new Error('Invalid command session source');
  }
  const { checkMutation } = authCore(options);
  const referenceScope = JSON.stringify([
    commandSessionDomain, randomSecret(), tenantId, installationId, issuer, audience, boardId, resource,
    incarnation.toString(10),
  ]);

  return {
    async authenticateCommandMutation(
      token: string | undefined, action: string, csrf: string | undefined,
    ): Promise<CommandMutationObservation | undefined> {
      if (!isCommandAction(action) || token === undefined || !sourceIsPinned()) return undefined;
      const record = await checkMutation(token, action, csrf);
      if (record === undefined || !sourceIsPinned()) return undefined;
      const current = inspectCurrentSession.call(source, record.context);
      if (current === undefined || current.binding !== binding || !bindingIsPinned()) return undefined;
      const { identity: { issuer: currentIssuer, subject }, expiresAt } = current;
      if (currentIssuer !== issuer || currentIssuer !== record.identity.issuer || subject !== record.identity.subject
        || !isSubject(subject) || expiresAt !== record.expiresAt) return undefined;
      const observedAt = now();
      if (!isLive(expiresAt, observedAt)) return undefined;
      const correlation = createHmac('sha256', Buffer.from(token, 'base64url')).update(referenceScope).digest('hex');
      return Object.freeze({
        tenantId, installationId, identity: Object.freeze({ issuer: currentIssuer, subject }),
        ...commandIntents[action], sessionRef: `${commandSessionDomain}:${correlation}`, observedAt, validUntil: expiresAt,
      });
    },
  };
}

const loginLifetime = 10 * 60;
const sessionLifetime = 8 * 60 * 60;
const base64url = /^[A-Za-z0-9_-]+$/u;
const secretPattern = /^[A-Za-z0-9_-]{43}$/u;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function randomSecret(): string {
  return randomBytes(32).toString('base64url');
}

function isSecret(value: unknown): value is string {
  return typeof value === 'string' && value.length === 43 && secretPattern.test(value);
}

function sameSecret(actual: unknown, expected: string): boolean {
  return isSecret(actual) && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

function digest(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
}

function decode(part: string): Buffer {
  const bytes = Buffer.from(part, 'base64url');
  if (!base64url.test(part) || bytes.toString('base64url') !== part) throw new Error('Invalid JWT encoding');
  return bytes;
}

function jsonObject(part: string): Record<string, unknown> | undefined {
  const value: unknown = JSON.parse(utf8.decode(decode(part)));
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function numericDate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isLive(expiresAt: number, time: number): boolean {
  return numericDate(time) && numericDate(expiresAt) && expiresAt > time;
}

function isSubject(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 255) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

function audienceMatches(value: unknown, audience: string): boolean {
  // Only this relying party is trusted; no additional audiences are configured.
  return value === audience || (Array.isArray(value) && value.length === 1 && value[0] === audience);
}

function parseIdToken(token: unknown) {
  if (typeof token !== 'string' || token.length > 16_384) return undefined;
  const [encodedHeader, encodedClaims, signature, extra] = token.split('.');
  if (!encodedHeader || !encodedClaims || !signature || extra !== undefined) return undefined;
  try {
    const header = jsonObject(encodedHeader);
    if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid
      || Object.hasOwn(header, 'crit') || Object.hasOwn(header, 'b64')
      || Object.hasOwn(header, 'jku') || Object.hasOwn(header, 'jwk')
      || Object.hasOwn(header, 'x5u') || Object.hasOwn(header, 'x5c')) return undefined;
    // Decode all compact segments before any network read; none of these claims are trusted yet.
    const claims = jsonObject(encodedClaims);
    if (!claims) return undefined;
    return { kid: header.kid, signed: `${encodedHeader}.${encodedClaims}`, signature: decode(signature), claims };
  } catch {
    return undefined;
  }
}

function verifyIdentity(
  token: NonNullable<ReturnType<typeof parseIdToken>>, key: KeyObject | undefined,
  issuer: string, audience: string, nonce: string, now: number,
): { identity: SubjectId; tokenExpiresAt: number; tokenValidFrom: number } | undefined {
  try {
    if (!key || !verify('RSA-SHA256', Buffer.from(token.signed, 'ascii'), key, token.signature)) return undefined;
    const { claims } = token;
    if (claims.iss !== issuer || !isSubject(claims.sub)
      || !audienceMatches(claims.aud, audience) || (claims.azp !== undefined && claims.azp !== audience)
      || !numericDate(claims.exp) || claims.exp <= now
      || !numericDate(claims.iat) || claims.iat > now || claims.iat >= claims.exp
      || (claims.nbf !== undefined && (!numericDate(claims.nbf) || claims.nbf > now))
      || !sameSecret(claims.nonce, nonce)) return undefined;
    return {
      identity: { issuer, subject: claims.sub },
      tokenExpiresAt: claims.exp,
      tokenValidFrom: Math.max(claims.iat, claims.nbf ?? claims.iat),
    };
  } catch {
    return undefined;
  }
}

export interface LoginAttempt {
  readonly browserSession: string;
  readonly state: string;
  readonly nonce: string;
  readonly expiresAt: number;
}

function authCore(options: AuthSettings & SigningKeyInput) {
  const { installation, issuer, audience, jwks, keySource, now, lifecycle } = options;
  const { tenantId, installationId } = installation;
  if (!tenantId || !installationId || !issuer || !audience) throw new Error('Missing trusted sign-in binding');
  const realm: AuthRealm = Object.freeze({ tenantId, installationId, issuer, audience });
  const scope = [tenantId, installationId, issuer, audience];
  if (('jwks' in options) === ('keySource' in options) ||
      (jwks === undefined && (!keySource || keySource.issuer !== issuer || typeof keySource.read !== 'function'))) {
    throw new Error('Invalid signing key binding');
  }
  const staticKey = jwks === undefined ? undefined : staticSigningKeys(jwks);
  const loginKey = (browserSession: string, state: string) => digest(['login', ...scope, browserSession, state]);
  const sessionKey = (token: string) => digest(['session', ...scope, token]);
  const active = (record: StoredSession | undefined, time: number): record is StoredSession =>
    record !== undefined && isLive(record.expiresAt, time);

  async function readActive(token: string | undefined): Promise<StoredSession | undefined> {
    if (!isSecret(token)) return undefined;
    const record = await lifecycle.readSession(realm, sessionKey(token));
    return active(record, now()) ? record : undefined;
  }

  async function issue(intent: SessionIssuance) {
    const token = randomSecret();
    const result = await lifecycle.issueSession(realm, sessionKey(token), intent);
    return result.kind === 'issued' ? { token, expiresAt: result.expiresAt } : undefined;
  }

  function csrfFor(token: string, action: string): string {
    return createHmac('sha256', Buffer.from(token, 'base64url'))
      .update(JSON.stringify(['csrf', ...scope, action])).digest('base64url');
  }

  function identityOf(record: StoredSession): AuthenticatedIdentity {
    return { tenantId, installationId, identity: { issuer: record.identity.issuer, subject: record.identity.subject } };
  }

  async function authenticate(token: string | undefined): Promise<AuthenticatedIdentity | undefined> {
    const record = await readActive(token);
    return record === undefined ? undefined : identityOf(record);
  }

  function checkMutation(token: string | undefined, action: string, csrf: string | undefined) {
    if (!action || !isSecret(token) || !sameSecret(csrf, csrfFor(token, action))) return undefined;
    return readActive(token);
  }

  const auth = {
    /** Put `browserSession` in a server-set, HttpOnly, Secure, SameSite=Lax login cookie, not in the redirect URL. */
    async beginLogin(currentToken?: string): Promise<LoginAttempt | undefined> {
      const previous = await readActive(currentToken);
      const time = now();
      const expiresAt = time + loginLifetime;
      if (!isLive(expiresAt, time)) return undefined;
      const browserSession = randomSecret();
      const state = randomSecret();
      const nonce = randomSecret();
      const result = await lifecycle.saveLogin(realm, loginKey(browserSession, state), {
        nonce, expiresAt, previousSession: previous?.context,
      });
      return result.kind === 'saved' ? { browserSession, state, nonce, expiresAt } : undefined;
    },

    /**
     * Read `browserSession` from the login cookie. The caller owns callback transport,
     * S256 PKCE and trusted code exchange. Exchange is invoked only after state is
     * atomically consumed, and a failed exchange or token check burns the attempt.
     */
    async completeLogin(
      browserSession: string | undefined,
      state: string | undefined,
      exchange: () => Promise<unknown>,
    ) {
      if (!isSecret(browserSession) || !isSecret(state)) return undefined;
      const login = await lifecycle.takeLogin(realm, loginKey(browserSession, state));
      if (login.kind !== 'taken' || !isLive(login.expiresAt, now())) return undefined;
      const raw = await exchange();
      const receivedAt = now();
      if (!isLive(login.expiresAt, receivedAt)) return undefined;
      const token = parseIdToken(raw);
      if (!token) return undefined;
      const round = keySource && await keySource.read();
      const time = round ? now() : receivedAt;
      const expiresAt = time + sessionLifetime;
      const key = round ? round.get(token.kid) : staticKey?.(token.kid);
      const verified = isLive(login.expiresAt, time) && isLive(expiresAt, time)
        ? verifyIdentity(token, key, issuer, audience, login.nonce, time) : undefined;
      // No await before submitting the original take. Key currency is not a storage commit fence.
      round?.assertCurrent();
      if (!verified) return undefined;
      return issue({
        kind: 'login', take: login.context, session: { identity: verified.identity, expiresAt },
        tokenExpiresAt: verified.tokenExpiresAt,
        tokenValidFrom: verified.tokenValidFrom,
      });
    },

    authenticate,

    /** Server-selected action label. Send the result separately from the session cookie. */
    async csrfToken(token: string | undefined, action: string): Promise<string | undefined> {
      if (!action || !isSecret(token) || await readActive(token) === undefined) return undefined;
      return csrfFor(token, action);
    },

    /**
     * Check CSRF and session together; still apply current authorization before writes.
     * A caller requiring revocation to fence in-flight writes must check at commit too.
     */
    async authenticateMutation(token: string | undefined, action: string, csrf: string | undefined) {
      const record = await checkMutation(token, action, csrf);
      return record === undefined ? undefined : identityOf(record);
    },

    /** Check the caller's registration after the final read, before handing rotation to storage. */
    async rotateSession(token: string | undefined, isCurrent?: () => boolean) {
      const record = await readActive(token);
      if (record === undefined || (isCurrent !== undefined && isCurrent() !== true)) return;
      return issue({ kind: 'rotation', previous: record.context });
    },

    async revokeSession(token: string | undefined): Promise<void> {
      if (isSecret(token)) await lifecycle.revokeSession(realm, sessionKey(token));
    },
  };
  return { auth, checkMutation, readActive };
}
