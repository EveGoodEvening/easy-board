import { randomUUID } from 'node:crypto';
import { authorizeInvitationAcceptance, authorizeMembershipEdit, type VerifiedInvitation } from './access.js';
import type { AccessConfig, MembershipRole, SubjectId } from './config.js';
import { statusPage } from './desk-html.js';
import { h, type MembershipFormContext, type MembershipFormFields, type MembershipFormResult } from './membership-forms.js';

const managerPath = '/members/invitations';
const inboxPath = '/invitations';
const lifetime = 60 * 60; // The installation clock uses Unix seconds.
const pendingLimit = 128;
const subjectPattern = /^[\x20-\x7e]{1,255}$/u;
const roleName = { member: '成员', admin: '管理员' } satisfies Record<MembershipRole, string>;

type Action = 'member.invite' | 'invite.revoke' | 'invite.accept';
type Tokens = Readonly<Record<string, string>>;
type Pending = Omit<VerifiedInvitation, 'active'> & { readonly id: string; readonly expiresAt: number };

function sameSubject(a: SubjectId, b: SubjectId) {
  return a.issuer === b.issuer && a.subject === b.subject;
}

function recipientKey({ issuer, subject }: SubjectId) {
  return JSON.stringify([issuer, subject]);
}

function isAdmin(config: AccessConfig, who: SubjectId) {
  return config.roster.some(row => row.role === 'admin' && sameSubject(row.identity, who));
}

function currentTeam({ config, caller, now }: MembershipFormContext) {
  return Number.isFinite(now) && caller.teamMember &&
    caller.tenantId === config.tenantId && caller.installationId === config.installationId;
}

function canManage(ctx: MembershipFormContext) {
  return currentTeam(ctx) && isAdmin(ctx.config, ctx.caller.identity);
}

function form(ctx: MembershipFormContext, tokens: Tokens, action: Action, path: string, controls: string) {
  return `<form method="post" action="${path}" class="stack">
<input type="hidden" name="csrf" value="${h(tokens[action]!)}">
<input type="hidden" name="version" value="${h(ctx.versionFor(action))}">
${controls}</form>`;
}

function invitationField(id: string) {
  return `<input type="hidden" name="invitation" value="${h(id)}">`;
}

function invitationId(fields: MembershipFormFields, intent: 'accept' | 'revoke') {
  return fields.size === 2 && fields.get('intent') === intent ? fields.get('invitation') : undefined;
}

function page(title: string, body: string): MembershipFormResult {
  return { page: { title, body: `<section class="panel stack"><h1 tabindex="-1">${title}</h1>${body}</section>`,
    protected: true, privateForm: true, spaces: [] } };
}

function missing(): MembershipFormResult {
  return { status: 404, page: statusPage('missing') };
}

function failure(status: 409 | 503, path: string): MembershipFormResult {
  const title = status === 409 ? '当前无法保存邀请' : '暂时无法保存邀请';
  return { status, page: { title, body: `<section class="panel status stack" role="alert"><h1 tabindex="-1">${title}</h1><a class="back" href="${path}">重新读取邀请</a></section>` } };
}

/** Pending offers are local to this installation's registered handler, not credentials or membership. */
export function createMemberInvitations() {
  const pending = new Map<string, Pending>();
  let revision = 0n;

  function deleteMatching(discard: (invitation: Pending) => boolean) {
    let changed = false;
    for (const [key, invitation] of pending) {
      if (discard(invitation)) changed = pending.delete(key) || changed;
    }
    return changed;
  }

  function verified(ctx: MembershipFormContext, invite: Pending) {
    return { ...invite, active: ctx.eligible(invite.inviter) && invite.expiresAt > ctx.now };
  }

  return {
    get revision() { return revision; },
    recipientVersion(who: SubjectId) { return pending.get(recipientKey(who))?.id ?? ''; },
    clear() {
      if (pending.size === 0) return;
      pending.clear();
      revision++;
    },
    pruneAdmins(next: AccessConfig) {
      if (deleteMatching(invite => next.installationId !== invite.installationId || next.tenantId !== invite.tenantId ||
        !isAdmin(next, invite.inviter) || next.roster.some(row => sameSubject(row.identity, invite.recipient)))) revision++;
    },
    manage(ctx: MembershipFormContext, tokens: Tokens): MembershipFormResult {
      if (!canManage(ctx) || !ctx.current()) return missing();
      if (deleteMatching(invite => invite.expiresAt <= ctx.now)) revision++;
      return page('管理 Desk 邀请', `<p>只按此签发者和完整身份标识邀请，不按邮箱或姓名查找。</p>
<p>签发者：<code>${h(ctx.issuer)}</code></p>
<p>邀请一小时内有效，最多保留 ${pendingLimit} 份待接受邀请。再次邀请同一身份会替换此前的邀请。</p>
<p>邀请不发送邮件，不授予空间、审批或 Board 权限。请通过已有团队渠道请对方登录 Desk 查看邀请。</p>
${form(ctx, tokens, 'member.invite', `${managerPath}/issue`, `<label>身份标识 <input name="subject" type="text" required maxlength="255" autocomplete="off" spellcheck="false"></label>
<label>Desk 角色 <select name="role"><option value="member">成员</option><option value="admin">管理员</option></select></label>
<button class="retry" type="submit" name="intent" value="issue">创建邀请</button>`)}
<h2>待接受邀请</h2>
${pending.size === 0 ? '<p>没有待接受的邀请。</p>' : `<ul class="checks">${Array.from(pending.values(), ({ id, recipient, role, expiresAt }) => `<li>
<p>身份标识：<code class="copy">${h(JSON.stringify(recipient.subject))}</code> · Desk 角色：${roleName[role]}</p>
<p>到期时间：${new Date(expiresAt * 1000).toISOString()}</p>
${form(ctx, tokens, 'invite.revoke', `${managerPath}/revoke`, `${invitationField(id)}
<button class="retry" type="submit" name="intent" value="revoke" aria-label="撤销邀请：${h(recipient.subject)}">撤销邀请</button>`)}</li>`).join('')}</ul>`}
<a class="back" href="/members">返回成员与角色</a>`);
    },
    inbox(ctx: MembershipFormContext, tokens: Tokens): MembershipFormResult {
      if (!currentTeam(ctx) || ctx.caller.identity.issuer !== ctx.issuer || !ctx.current()) return missing();
      if (deleteMatching(invite => invite.expiresAt <= ctx.now)) revision++;
      const key = recipientKey(ctx.caller.identity);
      const invite = pending.get(key);
      if (invite && authorizeInvitationAcceptance(ctx.config, ctx.caller, verified(ctx, invite)).allowed) {
        if (!ctx.current() || pending.get(key) !== invite || !(invite.expiresAt > ctx.now)) return missing();
        return page('Desk 邀请', `<p>此邀请仅适用于你当前登录的身份。Desk 角色：${roleName[invite.role]}。</p>
<p>接受邀请不会授予任何空间、审批或 Board 权限。</p>
${form(ctx, tokens, 'invite.accept', `${inboxPath}/accept`, `${invitationField(invite.id)}
<button class="retry" type="submit" name="intent" value="accept">接受邀请</button>`)}
<a class="back" href="/entry">返回 Desk 入口</a>`);
      }
      if (!ctx.current()) return missing();
      return page('Desk 邀请', '<p>没有可接受的邀请。</p><a class="back" href="/entry">返回 Desk 入口</a>');
    },
    issue(ctx: MembershipFormContext, fields: MembershipFormFields): MembershipFormResult {
      if (!canManage(ctx)) return missing();
      const subject = fields.get('subject');
      const role = fields.get('role') ?? 'member';
      if (fields.size !== (fields.has('role') ? 3 : 2) || fields.get('intent') !== 'issue' ||
          !subject || !subjectPattern.test(subject) || (role !== 'admin' && role !== 'member')) return missing();
      const recipient = { issuer: ctx.issuer, subject };
      if (!authorizeMembershipEdit(ctx.config, ctx.caller, { kind: 'invite', target: recipient, role }).allowed)
        return failure(409, managerPath);
      const observedAt = ctx.now;
      let live = 0;
      for (const invite of pending.values()) {
        if (invite.expiresAt > observedAt && !sameSubject(invite.recipient, recipient)) live++;
      }
      if (live >= pendingLimit) return failure(409, managerPath);
      const id = randomUUID();
      if (!ctx.current()) return missing();
      const at = ctx.now;
      if (!Number.isFinite(at)) return failure(503, managerPath);
      deleteMatching(invite => invite.expiresAt <= at);
      const { tenantId, installationId } = ctx.config;
      pending.set(recipientKey(recipient), { id, tenantId, installationId, inviter: ctx.caller.identity,
        recipient, role, expiresAt: at + lifetime });
      revision++;
      return { redirect: managerPath };
    },
    revoke(ctx: MembershipFormContext, fields: MembershipFormFields): MembershipFormResult {
      if (!canManage(ctx)) return missing();
      const id = invitationId(fields, 'revoke');
      if (id === undefined) return missing();
      for (const [key, invite] of pending) {
        if (invite.id !== id) continue;
        if (invite.expiresAt <= ctx.now || !ctx.current()) return missing();
        pending.delete(key);
        revision++;
        return { redirect: managerPath };
      }
      return missing();
    },
    accept(ctx: MembershipFormContext, fields: MembershipFormFields): MembershipFormResult {
      if (!currentTeam(ctx) || ctx.caller.identity.issuer !== ctx.issuer) return missing();
      const id = invitationId(fields, 'accept');
      const key = recipientKey(ctx.caller.identity);
      const invite = pending.get(key);
      if (!invite || invite.id !== id ||
          !authorizeInvitationAcceptance(ctx.config, ctx.caller, verified(ctx, invite)).allowed) return missing();
      const { recipient, role } = invite;
      const spaces = ctx.config.spaces.map(space => {
        const audience = space.audience.filter(who => !sameSubject(who, recipient));
        const approvers = space.approvers.filter(who => !sameSubject(who, recipient));
        return audience.length === space.audience.length && approvers.length === space.approvers.length ? space :
          { ...space, audience, approvers };
      });
      // Directory evidence and the offer must still belong to this edit after preparing the new roster.
      const outcome = ctx.change({ ...ctx.config, roster: [...ctx.config.roster, { identity: recipient, role }], spaces },
        () => ctx.eligible(invite.inviter) && invite.expiresAt > ctx.now && pending.get(key) === invite);
      if (outcome !== 'committed') return outcome === 'denied' ? missing() : failure(503, inboxPath);
      // A publication hook can already have pruned the newly rostered recipient.
      if (pending.delete(key)) revision++;
      return { redirect: '/entry' };
    },
  };
}
