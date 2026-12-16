import { authorizeInstallationRead } from './access.js';
import type { ApprovedSpace, SubjectId } from './config.js';
import { statusPage } from './desk-html.js';
import { h, type MembershipFormContext, type MembershipFormFields, type MembershipFormResult } from './membership-forms.js';

const action = 'space.manage-access';
const indexPath = '/members/space-access';
const spacePath = (id: string) => `${indexPath}/${encodeURIComponent(id)}`;
const boundary = 'Desk 受众和可批准指定不是 Board 权限，也不是 Slack 受众。实际读取和批准仍须独立核验权限；此处不会批准决定或解除阻塞。';
const persistence = '更改只保存在这个本地 Desk 进程中；重启后不会保留。';
const modes = {
  'add-audience': ['加入受众', '允许此成员进入 Desk 空间，但仍须独立满足 Board 读取条件。不会同时指定可批准。'],
  'remove-audience': ['移出受众', '取消此成员对 Desk 空间的后续访问，同时取消该成员在此空间的可批准指定。'],
  'add-approver': ['指定可批准', '仅将此受众成员指定为 Desk 可批准；实际批准仍需独立的 Board 权限。'],
  'remove-approver': ['取消可批准', '取消此成员在 Desk 的可批准指定，保留受众身份。'],
} as const;
type Mode = keyof typeof modes;

function same(a: SubjectId, b: SubjectId): boolean {
  return a.issuer === b.issuer && a.subject === b.subject;
}

function admin(ctx: MembershipFormContext): boolean {
  return authorizeInstallationRead(ctx.config, ctx.caller).allowed &&
    ctx.config.roster.some(({ identity, role }) => role === 'admin' && same(identity, ctx.caller.identity));
}

function accessible(ctx: MembershipFormContext, id: string): ApprovedSpace | undefined {
  return admin(ctx) && ctx.access(id) ? ctx.config.spaces.find(space => space.id === id) : undefined;
}

function missing(): MembershipFormResult {
  return { status: 404, page: statusPage('missing') };
}

function page(title: string, body: string): MembershipFormResult {
  return { page: { title, body, protected: true, privateForm: true, spaces: [] } };
}

function rejected(status: 400 | 409): MembershipFormResult {
  const title = status === 400 ? '不支持此更改' : '暂时无法确认更改';
  return { status, page: { title, body: `<section class="panel status stack"><h1 tabindex="-1">${title}</h1>
<p>请重新读取并确认当前设置。</p><a class="back" href="${indexPath}">重新读取空间访问</a></section>` } };
}

function quoted(value: string): string {
  return h(JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    c => Array.from({ length: c.length }, (_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join('')));
}

function identityLabel(person: SubjectId): string {
  return `签发者 <code>${quoted(person.issuer)}</code> · 标识 <code>${quoted(person.subject)}</code>`;
}

function available(audience: boolean, approver: boolean, eligible: boolean): readonly Mode[] {
  if (!audience) return eligible ? ['add-audience'] : [];
  if (approver) return ['remove-audience', 'remove-approver'];
  return eligible ? ['remove-audience', 'add-approver'] : ['remove-audience'];
}

function hidden(name: string, value: string): string {
  return `<input type="hidden" name="${name}" value="${h(value)}">`;
}

function editForm(path: string, space: string, person: SubjectId, csrf: string, version: string, mode: Mode): string {
  const [label, consequence] = modes[mode];
  // JSON-quote opaque coordinates so HTML and native form newline normalization cannot change them.
  return `<details><summary>${label}</summary><form class="stack" method="post" action="${h(path)}">
<p>空间 <code>${h(space)}</code> · ${identityLabel(person)}</p><p>${consequence}</p>
${hidden('csrf', csrf)}${hidden('version', version)}${hidden('issuer', JSON.stringify(person.issuer))}${hidden('subject', JSON.stringify(person.subject))}${hidden('mode', mode)}
<button type="submit" name="confirm" value="1">确认${label}</button></form></details>`;
}

export function spaceMembershipIndex(ctx: MembershipFormContext): MembershipFormResult {
  if (!admin(ctx)) return missing();
  const spaces = ctx.config.spaces.filter(({ id }) => ctx.access(id));
  return page('空间访问', `<section class="panel stack"><h1 tabindex="-1">空间访问</h1><p>${boundary}</p><p>${persistence}</p>
${spaces.length ? `<ul class="checks">${spaces.map(({ id }) => `<li><a href="${h(spacePath(id))}">${h(id)}</a></li>`).join('')}</ul>` :
    '<p>当前没有可管理的空间。</p>'}<a class="back" href="/members">返回成员与角色</a></section>`);
}

export function spaceMembershipPage(ctx: MembershipFormContext, tokens: Readonly<Record<string, string>>, id: string): MembershipFormResult {
  const space = accessible(ctx, id);
  const csrf = tokens[action];
  const version = ctx.versionFor(action);
  if (!space || !csrf || !version) return missing();
  const path = spacePath(id);
  const rows = ctx.config.roster.filter(({ identity }) => identity.issuer && identity.subject).map(({ identity }) => {
    const audience = space.audience.some(person => same(person, identity));
    const approver = audience && space.approvers.some(person => same(person, identity));
    const eligible = ctx.eligible(identity);
    return `<li class="stack"><div class="desk-member-identity invite-command">${identityLabel(identity)}</div>
<p>Desk 受众：${audience ? '是' : '否'} · Desk 可批准：${approver ? '是' : '否'}</p>
${eligible ? '' : '<p>当前无法确认团队资格；不能新增访问或可批准指定。</p>'}
${same(identity, ctx.caller.identity) ? '<p>不能在此更改自己的空间访问或可批准指定；本地验证不提供自行恢复访问的入口。</p>' :
    available(audience, approver, eligible).map(mode => editForm(path, id, identity, csrf, version, mode)).join('')}</li>`;
  });
  return page('管理空间访问', `<section class="panel stack"><h1 tabindex="-1">管理空间访问</h1><p>空间 <code>${h(id)}</code></p>
<p>${boundary}</p><p>${persistence}</p>${rows.length ? `<ul class="checks" id="desk-space-members">${rows.join('')}</ul>` :
    '<p>当前没有可管理的成员。</p>'}<a class="back" href="${indexPath}">返回空间访问</a></section>`);
}

function coordinate(value: string | undefined): string | undefined {
  if (value === undefined) return;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === 'string' && parsed !== '' && JSON.stringify(parsed) === value) return parsed;
  } catch { /* Invalid coordinate. */ }
}

function isMode(value: string | undefined): value is Mode {
  return value !== undefined && Object.hasOwn(modes, value);
}

export function editSpaceMembership(ctx: MembershipFormContext, fields: MembershipFormFields, id: string): MembershipFormResult {
  const space = accessible(ctx, id);
  if (!space) return missing();
  const mode = fields.get('mode');
  const issuer = coordinate(fields.get('issuer'));
  const subject = coordinate(fields.get('subject'));
  if (fields.size !== 4 || fields.get('confirm') !== '1' || !isMode(mode) || issuer === undefined || subject === undefined)
    return rejected(400);
  const target = ctx.config.roster.find(({ identity }) => identity.issuer === issuer && identity.subject === subject)?.identity;
  if (!target || same(target, ctx.caller.identity)) return missing();
  const adding = mode === 'add-audience' || mode === 'add-approver';
  if (adding && !ctx.eligible(target)) return missing();

  const audience = space.audience.some(person => same(person, target));
  const approver = audience && space.approvers.some(person => same(person, target));
  if (!available(audience, approver, true).includes(mode)) return rejected(409);
  const keep = (person: SubjectId) => !same(person, target);
  const edited: ApprovedSpace = mode === 'add-audience' ? {
    ...space, audience: [...space.audience, target], approvers: space.approvers.filter(keep),
  } : mode === 'remove-audience' ? {
    ...space, audience: space.audience.filter(keep), approvers: space.approvers.filter(keep),
  } : {
    ...space, approvers: mode === 'add-approver' ? [...space.approvers, target] : space.approvers.filter(keep),
  };
  const outcome = ctx.change({ ...ctx.config, spaces: ctx.config.spaces.map(row => row === space ? edited : row) },
    adding ? () => ctx.eligible(target) : undefined);
  return outcome === 'committed' ? { redirect: spacePath(id) } : outcome === 'denied' ? missing() : rejected(409);
}
