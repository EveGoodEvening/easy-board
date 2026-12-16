import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthenticatedIdentity, StoredSessionContext } from './auth.js';
import type { AccessConfig, SubjectId } from './config.js';
import { deskSessionCookie, namedCookie } from './browser-sign-in.js';
import { deskHtmlHeaders, statusPage, type DeskPage } from './desk-html.js';
import { authorizeInstallationRead } from './access.js';
import type { createNotificationPreferences } from './notification-preferences.js';
import { createMemberInvitations } from './member-invitations.js';
import { editSpaceMembership, spaceMembershipIndex, spaceMembershipPage } from './space-membership.js';
import type { MembershipFormContext, MembershipFormResult } from './membership-forms.js';

const manage = '/members/invitations';
const inbox = '/invitations';
const spaces = '/members/space-access';
const actions = { 'member.invite': manage + '/issue', 'invite.revoke': manage + '/revoke', 'invite.accept': inbox + '/accept' } as const;
const spaceAction = 'space.manage-access';
const preferencesPath = '/account/notifications';
const preferencesAction = 'preferences.self';
type Action = keyof typeof actions | typeof spaceAction | typeof preferencesAction;
const inviteActions = Object.keys(actions) as (keyof typeof actions)[];
const noSpace: MembershipSpaceFence = { access: () => false, check: () => 200 };
export type MembershipSpaceFence = { access(id: string): boolean; check(): 200 | 404 | 503;
  receipt?(now: MembershipAdmission): 200 | 404 | 503 };
export interface MembershipAdmission {
  token: object; revision: bigint; config: AccessConfig; at: number;
  caller: AuthenticatedIdentity & { teamMember: true };
}
export type MembershipSpaceReader = (opening: MembershipAdmission, id: string | undefined,
  current: () => boolean) => Promise<MembershipSpaceFence>;
interface MembershipOwner {
  origin: string; issuer: string;
  invitations: ReturnType<typeof createMemberInvitations>;
  preferences: ReturnType<typeof createNotificationPreferences>;
  read(token: string): Promise<StoredSessionContext | undefined>;
  mutation(token: string, action: string, csrf: string): Promise<StoredSessionContext | undefined>;
  csrf(token: string, action: string): Promise<string | undefined>;
  admit(handle: StoredSessionContext, admin: boolean): MembershipAdmission | undefined;
  active(): object | undefined;
  now(): number;
  eligible(identity: SubjectId): boolean;
  change(current: object, next: AccessConfig): object | undefined;
}

/** Native POSTs have no scripted resend. Reject malformed UTF-8, ambiguous fields and incomplete bodies. */
export function membershipFields(wire: string) {
  const fields = new Map<string, string>();
  const decode = (s: string) => decodeURIComponent(s.replaceAll('+', ' '));
  for (const pair of wire.split('&')) {
    const delimiter = pair.indexOf('=');
    if (delimiter < 1 || fields.size >= 8) return;
    const name = decode(pair.slice(0, delimiter));
    if (fields.has(name)) return;
    fields.set(name, decode(pair.slice(delimiter + 1)));
  }
  return fields;
}

export function membershipPages(owner: MembershipOwner, send: (res: ServerResponse, status: number, page: DeskPage) => void,
  body: (req: IncomingMessage) => Promise<unknown>, channel: RegExp) {
  const key = randomBytes(32);
  const host = new URL(owner.origin).host;
  const invites = owner.invitations;
  return async (req: IncomingMessage, res: ServerResponse, spaceReader: MembershipSpaceReader) => {
    const fail = (code: 404 | 409 | 503 = 404) => {
      if (res.destroyed) return;
      if (post && action && code !== 404) {
        const href = action === 'invite.accept' ? inbox : action === spaceAction ? `${spaces}/${encodeURIComponent(id!)}` :
          action === preferencesAction ? preferencesPath : manage;
        const title = code === 409 ? '表单已过期' : '暂时无法确认结果';
        return send(res, code, { title, body: `<section class="panel status stack" role="alert"><h1 tabindex="-1">${title}</h1>
<p>请先重新读取当前记录，不要重复提交。</p><a class="retry" data-read href="${href}">重新读取当前记录</a></section>` });
      }
      send(res, code, statusPage(code === 404 ? 'missing' : code === 409 ? 'stale' : 'unavailable'));
    };
    const path = req.url ?? '';
    const post = req.method === 'POST';
    const preferences = path === preferencesPath;
    const admin = !preferences && path !== inbox && path !== actions['invite.accept'];
    let id: string | undefined, space = false;
    let action: Action | undefined;
    let purposes: readonly Action[] = [];
    if (path === spaces && !post) space = true;
    else if (path.startsWith(spaces + '/')) {
      const suffix = path.slice(spaces.length + 1);
      try { id = decodeURIComponent(suffix); } catch { return fail(); }
      if (id.length > 2048 || !channel.test(id) || encodeURIComponent(id) !== suffix) return fail();
      space = true; purposes = [spaceAction]; if (post) action = spaceAction;
    } else if (path === manage && !post) purposes = ['member.invite', 'invite.revoke'];
    else if (preferences) { purposes = [preferencesAction]; if (post) action = preferencesAction; }
    else if (path === inbox && !post) purposes = ['invite.accept'];
    else if (post) action = inviteActions.find(a => actions[a] === path);
    else return fail();
    if (post ? !action : req.method !== 'GET') return fail();
    const headers = req.headersDistinct;
    const cookie = headers.cookie?.length === 1 && namedCookie(headers.cookie[0], deskSessionCookie);
    const token = cookie && !cookie.ambiguous && cookie.value;
    if (!token || headers.host?.length !== 1 || headers.host[0] !== host) return fail();
    if (post && (headers.origin?.length !== 1 || headers.origin[0] !== owner.origin || headers['content-encoding'] ||
      headers['content-type']?.length !== 1 || !/^application\/x-www-form-urlencoded(?:\s*;\s*charset=utf-8)?$/iu.test(headers['content-type'][0]!) ||
      Number(req.headers['content-length']) > 65536)) return fail();

    let session: StoredSessionContext | undefined;
    try { session = await owner.read(token); } catch { return fail(owner.active() ? 503 : 404); }
    if (!session || res.destroyed) return fail();
    const original = session;
    const admit = () => {
      const grant = owner.admit(original, admin);
      return grant && (!preferences || authorizeInstallationRead(grant.config, grant.caller).allowed) ? grant : undefined;
    };
    const opening = admit();
    if (!opening) return fail();
    let expected = opening.token;
    const same = () => !res.destroyed && admit()?.token === expected && owner.active() === expected;
    let submitted: Map<string, string> | undefined, version: string | undefined, csrf: string | undefined;
    const mac = (parts: readonly string[]) => createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');
    // An inbox version reveals nothing about other recipients' pending invitations.
    const stamp = (purpose: string, selected: MembershipAdmission) => mac(purpose === 'invite.accept'
      ? ['inbox', invites.recipientVersion(selected.caller.identity)]
      : purpose === preferencesAction ? ['preferences', owner.preferences.version(selected.caller.identity)]
        : [selected.revision.toString(), space ? '' : invites.revision.toString()]);
    const signature = (purpose: string, value: string) => mac(['form', token, purpose, id ?? '', value]);
    if (post && action) {
      const raw = await body(req);
      if (!(raw instanceof Map) || !req.complete || res.destroyed) return fail();
      submitted = raw as Map<string, string>;
      version = submitted.get('version'); csrf = submitted.get('csrf');
      submitted.delete('version'); submitted.delete('csrf');
      if (!csrf || !version || !/^[a-f0-9]{128}(?![^])/u.test(version) ||
          !timingSafeEqual(Buffer.from(signature(action, version.slice(0, 64)), 'hex'), Buffer.from(version.slice(64), 'hex'))) return fail();
    }
    const refreshed = admit();
    if (!refreshed) return fail();
    if (refreshed.token !== expected) return fail(post ? 409 : 503);
    const fence = space ? await spaceReader(opening, id, same) : noSpace;
    const inconclusive = (): 404 | 503 => {
      const latest = admit();
      return !latest || fence.receipt?.(latest) === 404 || fence.check() === 404 ? 404 : 503;
    };
    const tokens: Record<string, string> = {};
    if (!post) for (const purpose of purposes) {
      if (!same()) return fail(admit() ? 503 : 404);
      let issued: string | undefined;
      try { issued = await owner.csrf(token, purpose); } catch { return fail(admit() ? 503 : 404); }
      if (issued) tokens[purpose] = issued;
    }
    // This is the last await before either rendering protected data or committing an edit.
    let final: StoredSessionContext | undefined;
    try { final = action ? await owner.mutation(token, action, csrf!) : await owner.read(token); }
    catch { return fail(inconclusive()); }
    const admitted = admit();
    if (!admitted || final !== session || res.destroyed) return fail();
    if (admitted.token !== expected) return fail(fence.receipt?.(admitted) === 404 ? 404 : post ? 409 : 503);
    if (!post && purposes.some(p => !tokens[p])) return fail(503);
    const state = fence.check();
    if (state !== 200) return fail(state);
    if (!same()) return fail(admit() ? 503 : 404);
    if (action && version!.slice(0, 64) !== stamp(action, admitted)) return fail(409);
    const current = () => fence.check() === 200 && same();
    const ctx: MembershipFormContext = {
      config: admitted.config, caller: admitted.caller, issuer: owner.issuer,
      get now() { return owner.now(); },
      get version() { return this.versionFor(action ?? purposes[0] ?? ''); },
      versionFor(purpose) { const value = stamp(purpose, admitted); return value + signature(purpose, value); },
      // A secondary person's uncertain directory result must not strand an authorized editor.
      eligible(person) { try { return owner.eligible(person) === true; } catch { return false; } },
      current, access: id => fence.access(id),
      change(next, permitted) {
        if (!post || !current()) return 'stale';
        if (permitted && !permitted()) return 'denied';
        if (res.destroyed || owner.active() !== expected) return 'stale';
        const successor = owner.change(expected, next);
        if (!successor) return 'stale';
        expected = successor;
        return 'committed';
      },
    };
    let result: MembershipFormResult;
    if (path === manage) result = invites.manage(ctx, tokens);
    else if (path === inbox) result = invites.inbox(ctx, tokens);
    else if (path === spaces) result = spaceMembershipIndex(ctx);
    else if (id !== undefined) result = post ? editSpaceMembership(ctx, submitted!, id) : spaceMembershipPage(ctx, tokens, id);
    else if (preferences) result = post ? owner.preferences.save(ctx, submitted!) : owner.preferences.page(ctx, tokens);
    else if (action === 'member.invite') result = invites.issue(ctx, submitted!);
    else if (action === 'invite.revoke') result = invites.revoke(ctx, submitted!);
    else result = invites.accept(ctx, submitted!);
    if ('redirect' in result) {
      // A committed edit earns only a same-origin navigation. The destination reads its own authority and facts.
      let receipt: StoredSessionContext | undefined;
      try { receipt = await owner.read(token); } catch { return fail(inconclusive()); }
      const holder = admit();
      if (!holder || receipt !== session) return fail();
      const state = fence.receipt?.(holder);
      if (state && state !== 200) return fail(state);
      if (!same()) return fail(503);
      if (result.redirect !== manage && result.redirect !== '/entry' && result.redirect !== path) return fail(503);
      res.writeHead(303, { ...deskHtmlHeaders, 'Content-Length': '0', Location: result.redirect }).end();
    } else if (!current()) return fail(admit() ? 503 : 404);
    else send(res, result.status ?? 200, result.page);
  };
}
