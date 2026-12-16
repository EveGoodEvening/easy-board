import { authorizeInstallationRead } from './access.js';
import type { AccessConfig, SubjectId } from './config.js';
import { statusPage } from './desk-html.js';
import { h, type MembershipFormContext, type MembershipFormFields, type MembershipFormResult } from './membership-forms.js';

const path = '/account/notifications';
const action = 'preferences.self';
const hour = 3_600_000;
const day = 24 * hour;
const defaultTimezone = 'UTC';
const zoneName = /^[a-z][a-z0-9_+-]*(?:\/[a-z0-9_+-]+)*$/iu;

interface Preferences {
  readonly dm: boolean;
  readonly email: boolean;
  readonly digest: boolean;
  readonly timezone: string;
}

interface Entry {
  readonly revision: string;
  readonly preferences?: Preferences;
}

function key({ issuer, subject }: SubjectId) {
  return JSON.stringify([issuer, subject]);
}

function formatter(timeZone: string) {
  return new Intl.DateTimeFormat('en', { timeZone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function parseSave(fields: MembershipFormFields): Preferences | undefined {
  const timezone = fields.get('timezone');
  if (!timezone || timezone.length > 128 || !zoneName.test(timezone)) return;
  for (const [field, value] of fields) {
    if (field !== 'intent' && field !== 'timezone' &&
        ((field !== 'dm' && field !== 'email' && field !== 'digest') || value !== 'yes')) return;
  }
  const dm = fields.has('dm');
  const email = fields.has('email');
  if (!dm && !email) return;
  try {
    return { dm, email, digest: fields.has('digest'), timezone: formatter(timezone).resolvedOptions().timeZone };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
}

/** Interpret the zoned wall clock as UTC to compare civil times and calculate offsets. */
function civilTime(clock: Intl.DateTimeFormat, instant: number) {
  const parts = clock.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(item => item.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
}

function digestPreview(nowSeconds: number, timezone: string) {
  const now = nowSeconds * 1000;
  const clock = formatter(timezone);
  const localMidnight = Math.floor(civilTime(clock, now) / day) * day;
  for (let delta = 0; delta < 3; delta++) {
    const wall = localMidnight + delta * day + 9 * hour;
    // Try offsets on both sides of a transition. A skipped 09:00 has no candidate;
    // a repeated 09:00 uses its first occurrence, once per local calendar date.
    let first = Infinity;
    for (const probe of [wall - day, wall, wall + day]) {
      const candidate = wall - (civilTime(clock, probe) - probe);
      if (candidate < first && civilTime(clock, candidate) === wall) first = candidate;
    }
    if (Number.isFinite(first) && first > now) {
      return `<time datetime="${new Date(first).toISOString()}">${new Date(wall).toISOString().slice(0, 16).replace('T', ' ')} ${h(timezone)}</time>`;
    }
  }
  return '当前无法预览';
}

function allowed(ctx: MembershipFormContext) {
  return authorizeInstallationRead(ctx.config, ctx.caller).allowed && ctx.current();
}

function missing(): MembershipFormResult {
  return { status: 404, page: statusPage('missing') };
}

function invalid(): MembershipFormResult {
  const title = '无法保存通知偏好';
  return { status: 400, page: { title, body: `<section class="panel status stack" role="alert"><h1 tabindex="-1">${title}</h1>
<p>保存时请选择至少一个渠道，并填写有效的 IANA 时区；要关闭所有通知偏好，请使用单独的按钮。</p>
<a class="back" href="${path}">重新读取通知偏好</a></section>` } };
}

function check(name: string, label: string, enabled: boolean | undefined) {
  return `<label><input type="checkbox" name="${name}" value="yes"${enabled ? ' checked' : ''}> ${label}</label>`;
}

/** Local to one registered installation. Keep a revision for each current roster member, even at defaults. */
export function createNotificationPreferences() {
  const entries = new Map<string, Entry>();
  let revision = 0n;
  const nextRevision = () => (++revision).toString();

  return {
    version(who: SubjectId): string { return entries.get(key(who))?.revision ?? ''; },
    prune(config: AccessConfig): void {
      const current = new Set<string>();
      for (const { identity } of config.roster) {
        const person = key(identity);
        current.add(person);
        if (!entries.has(person)) entries.set(person, { revision: nextRevision() });
      }
      for (const person of entries.keys()) if (!current.has(person)) entries.delete(person);
    },
    clear(): void { entries.clear(); },
    page(ctx: MembershipFormContext, tokens: Readonly<Record<string, string>>): MembershipFormResult {
      const csrf = tokens[action];
      if (!csrf || !allowed(ctx)) return missing();
      const preferences = entries.get(key(ctx.caller.identity))?.preferences;
      const timezone = preferences?.timezone ?? defaultTimezone;
      const title = '通知偏好';
      const form = `<form method="post" action="${path}" class="stack">
<input type="hidden" name="csrf" value="${h(csrf)}">
<input type="hidden" name="version" value="${h(ctx.version)}">`;
      return { page: { title, protected: true, privateForm: true, spaces: [], body: `<section class="panel stack">
<h1 tabindex="-1">${title}</h1>
<p>本地偏好：${preferences ? '已选择通知渠道' : '所有通知均关闭'}。仅适用于当前登录身份，不是服务商订阅状态。</p>
<p>偏好仅保存在当前服务进程，重启后恢复默认关闭。未安装调度、经授权的投递或回执功能，也不会更改服务商订阅。</p>
${form}
${check('dm', '私信（DM）', preferences?.dm)}
${check('email', '电子邮件', preferences?.email)}
${check('digest', '每日摘要', preferences?.digest)}
<label>IANA 时区 <input type="text" name="timezone" value="${h(timezone)}" maxlength="128" required autocomplete="off" spellcheck="false" placeholder="Asia/Kathmandu"></label>
<button class="retry" type="submit" name="intent" value="save">保存通知偏好</button>
</form>
<p>每日摘要按所选时区的本地日期 09:00 计算，只预览晚于当前时刻的下一次；跳过不存在的 09:00，重复时取第一次。这不是投递计划或回执。</p>
<p>下次摘要时间预览：${preferences?.digest ? digestPreview(ctx.now, timezone) : '未启用每日摘要'}。</p>
${form}
<button class="retry" type="submit" name="intent" value="unsubscribe">关闭所有通知偏好</button>
</form>
<a class="back" href="/entry">返回 Desk 入口</a></section>` } };
    },
    save(ctx: MembershipFormContext, fields: MembershipFormFields): MembershipFormResult {
      let preferences: Preferences | undefined;
      const intent = fields.get('intent');
      if (!allowed(ctx)) return missing();
      if (intent === 'save') {
        preferences = parseSave(fields);
        if (!preferences) return invalid();
      } else if (intent !== 'unsubscribe' || fields.size !== 1) {
        return invalid();
      }
      // No await between the original caller/version fence and the local commit.
      if (!ctx.current()) return missing();
      entries.set(key(ctx.caller.identity), preferences ? { revision: nextRevision(), preferences } : { revision: nextRevision() });
      return { redirect: path };
    },
  };
}
