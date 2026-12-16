import { createHash } from 'node:crypto';
import type { presentLocalAgentPresence, presentLocalOwnAgentGuide, presentLocalTechnicalDetails } from '../domain/agent-local.js';
import type { ConnectGuideView } from '../domain/connect-guide.js';
import type { RequestBoardView, RequestCard, RequestDetailView, TimelineEntry } from '../domain/request-view.js';
import type { RequestFilters } from '../domain/setup.js';
import { commandFileScript } from './board/local-requests.js';
import type { ObservedRequeue } from './board/events.js';
import type { ApprovedBoardSpace, CurrentClaim } from './board/read-model.js';
import type { SpaceSettings } from '../domain/space-settings.js';
import type { MembershipRole, SubjectId } from './config.js';

const css = `
:root{color:#14171c;background:#f4f5f7;font:15px/1.55 system-ui,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif}
*{box-sizing:border-box}body{margin:0}h1,h2,h3,p{margin:0}h1{font-size:1.7rem;line-height:1.3}h2{font-size:1.05rem}h3{font-size:1rem}
a{color:#1746b1;text-underline-offset:3px}button,textarea{font:inherit;color:inherit}button,summary{cursor:pointer}p,li,a,dd,h1,h2,h3{overflow-wrap:anywhere}
:focus-visible{outline:3px solid #1d4ed8;outline-offset:3px}.skip{position:absolute;left:12px;top:12px;z-index:1;background:white;padding:10px}.skip:not(:focus){clip-path:inset(50%)}
.shell{display:grid;grid-template-columns:220px minmax(0,1fr);min-height:100vh}.nav{background:#fff;border-right:1px solid #e3e6eb;padding:22px 16px;display:flex;flex-direction:column;gap:18px}.brand{display:flex;align-items:center;gap:9px;font-size:16px}.brand::before{content:"";width:20px;height:20px;background:#14171c;border-radius:6px}
.nav ul{list-style:none;margin:0;padding:0}.nav-label,.meta,time{color:#4a5160;font-size:.87rem}.nav a,.retry{display:flex;align-items:center;min-height:44px;padding:6px 10px;border-radius:8px}.nav a[aria-current=page]{background:#eceef2;color:inherit;font-weight:650;text-decoration:none}
main{width:100%;max-width:1430px;margin:0 auto;padding:28px;display:grid;align-content:start;gap:20px;min-width:0}.stack{display:grid;gap:10px}.heading{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.panel,.card{background:#fff;border:1px solid #e3e6eb;border-radius:12px;padding:16px;min-width:0}.inbox .card,.hold{background:#fff7ec;border-color:#f0c9a0}.count,.chip{display:inline-block;padding:1px 9px;border-radius:999px;background:#eceef2;color:#394151;font-size:.85rem;line-height:1.65}.inbox .count,.blocked .chip{background:#fff1e0;color:#8a3a06}
.lanes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;align-items:start}.lane{min-width:0;background:#eceef2;border-radius:12px;padding:12px;align-content:start}
.lanes > .lane > h3{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.lanes > .lane > h3::before{content:"";box-sizing:border-box;width:10px;height:10px;flex-shrink:0;border:2px solid #5f6878;border-radius:50%}
.lanes > .lane.active > h3::before{background:#1d4ed8;border:0}
.lanes > .lane.blocked > h3::before{background:#c2410c;border:0;border-radius:2px}
.lanes > .lane.ended > h3::before{background:#0f6b4f;border:0}
.card{display:grid;gap:5px}.card a{font-weight:650;display:flex;align-items:center;min-height:44px}.card p,.copy{white-space:pre-wrap}.detail-grid{display:grid;grid-template-columns:minmax(0,2fr) minmax(190px,1fr);gap:16px;align-items:start}.detail-grid>*{min-width:0}.timeline{list-style:none;padding:0;margin:0}.timeline li+li{border-top:1px solid #e3e6eb;padding-top:10px}.timeline li p{margin-top:4px}.result{background:#f0faf5;border-color:#a1cebc}.issue{background:#fff5f2;border-color:#eec4bc}dl{display:grid;gap:10px;margin:0}dd{margin:0}summary{min-height:44px;align-content:center;font-weight:600}.back{display:flex;align-items:center;min-height:44px;width:fit-content}.status{max-width:520px;margin:clamp(28px,12vh,130px) auto 0}.retry{width:fit-content;background:#eceef2}
.content{display:grid;align-content:start;gap:20px}#loading:empty{position:absolute;clip-path:inset(50%);padding:0}#loading{padding:8px 14px;background:#e8f0ff;border-radius:8px}textarea{resize:vertical;width:100%;min-height:80px;border:1px solid #8791a0;border-radius:8px;padding:10px}button{min-height:44px;background:#fff;border:1px solid #8791a0;border-radius:8px;padding:6px 10px}.examples{display:flex;gap:8px;flex-wrap:wrap}
.draft-error{color:#9a251a}.draft-announcement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(max-width:1050px){.lanes{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:700px){.shell,.detail-grid{display:block}.nav{border-right:0;border-bottom:1px solid #e3e6eb;padding:12px 16px;gap:6px}.nav ul{display:flex;flex-wrap:wrap;gap:4px}.nav a{padding-inline:8px}main{padding:20px 16px}.lanes{grid-template-columns:minmax(0,1fr)}.detail-grid aside{margin-top:12px}.status{margin-top:34px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
.connect-nav{display:flex;gap:8px 18px;flex-wrap:wrap}.connect-warning{border-inline-start:4px solid #b54708;padding:10px 12px;background:#fff7ec}
.checks{margin:0;padding-inline-start:24px}.checks li+li{margin-top:8px}.invite-command{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
dialog.panel{width:min(540px,calc(100% - 32px));max-height:calc(100% - 32px);overflow:auto}dialog::backdrop{background:#14171c99}
.filters{display:flex;gap:10px 16px;flex-wrap:wrap;align-items:end}.filters label{display:grid;gap:4px;min-width:0;max-width:100%}.filters select{min-height:44px;max-width:100%;font:inherit}.filters .mine{display:flex;align-items:center;min-height:44px}.modes{display:flex;gap:16px}.modes a{display:flex;align-items:center;min-height:44px}.modes a[aria-current]{font-weight:700}
.agent-facts{grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}.agent-instruction{margin:0}.agent-tech[open]>summary{margin-bottom:10px}
.agent-tech textarea:is(#technical-read,#technical-ordinary-help,#technical-reopen)[readonly]{field-sizing:content;min-width:0;max-width:100%;white-space:pre-wrap;overflow-wrap:anywhere}
@supports not (field-sizing:content){
/* Budget 52 full-width glyphs at 15px, plus sidebar, page/panel padding, field chrome and scrollbar. */
@media(max-width:1150px){
.agent-tech #technical-read{--recipe-lines:18}
.agent-tech #technical-ordinary-help{--recipe-lines:12}
.agent-tech #technical-reopen{--recipe-lines:30}
.agent-tech textarea:is(#technical-read,#technical-ordinary-help,#technical-reopen)[readonly]{min-height:calc(var(--recipe-lines)*1.55rem + 22px)}
}}
.file-link{display:flex;align-items:center;min-height:44px;width:fit-content}
.dependencies{padding-inline-start:1.25em;margin:0}.dependencies a{font-weight:650;white-space:pre-wrap}
.home-status{margin:0}.home-actions{display:flex;flex-wrap:wrap;gap:8px 16px}
#create-options{min-width:0;margin:0;border:0;padding:0}#create-options select{display:block;width:100%;min-height:44px;font:inherit}
[data-command-files]{min-width:0;margin:0;border:0;padding:0}[data-command-files] input,[data-command-files] select{width:100%;min-height:44px;font:inherit}
#home-nav>.nav{height:100%}
[hidden]{display:none!important}
@media(max-width:700px){form:has(input[name="noSync"]) :is(label:has(input[name="noSync"]),a[data-read]){display:flex;align-items:center;min-height:44px}}
@media(max-width:700px){.card a,form textarea[name="text"]{scroll-margin-block:8px}}
body>#loading:not(:empty){position:fixed;inset-block-start:16px;inset-inline:16px}
`;

const js = `
const loading = document.getElementById('loading');
const content = document.getElementById('content');
const home = document.getElementById('home-surface');
const protectedShell = home || document.getElementById('protected-surface');
let disposeHome;
let disposeCommand;
let homeCommand;
function depart() {
  content.setAttribute('aria-busy', 'true');
  disposeHome?.();
  disposeCommand?.();
  // Keep the generic live region visible while the old Home stays hidden and inert.
  if (home) {
    if (home.parentNode !== document.body || !home.hidden || !home.inert) return;
    home.before(loading);
  }
  loading.textContent = '正在读取…';
}
function cloak() {
  if (protectedShell.inert && protectedShell.hidden) return;
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && protectedShell.contains(focused)) focused.blur();
  protectedShell.inert = true;
  protectedShell.hidden = true;
}
if (protectedShell) window.addEventListener('pagehide', cloak);
if (home) {
  window.addEventListener('pagehide', () => { loading.textContent = ''; });
  home.addEventListener('change', (event) => {
    const controls = event.target.closest('#home-filters');
    if (!controls) return;
    const params = [];
    if (controls.dataset.view === 'list') params.push('view=list');
    for (const control of controls.querySelectorAll('select, input')) {
      if (control.value && (control.type !== 'checkbox' || control.checked)) {
        params.push(control.name + '=' + encodeURIComponent(control.value));
      }
    }
    // The browser can restore live control values to this history entry after a fresh GET.
    // Keep its saved controls aligned with this document, not the destination's predicates.
    const changed = event.target;
    if (changed instanceof HTMLSelectElement) {
      changed.selectedIndex = Math.max(0, Array.from(changed.options).findIndex((option) => option.defaultSelected));
    } else if (changed instanceof HTMLInputElement) {
      changed.checked = changed.defaultChecked;
    }
    depart();
    location.assign(params.length ? '/?' + params.join('&') : '/');
  });
}
const sharing = document.getElementById('sharing-dialog');
if (sharing) {
  const close = document.getElementById('sharing-close');
  const returnToSpace = () => location.assign(sharing.dataset.returnTo);
  close.addEventListener('click', returnToSpace);
  sharing.addEventListener('cancel', (event) => { event.preventDefault(); returnToSpace(); });
  sharing.showModal();
  close.focus();
}
for (const [controlId, sourceId, noticeId] of [
  ['invite-copy', 'invite-command', 'copy-notice'],
  ['agent-copy', 'agent-instruction', 'agent-copy-notice'],
]) {
  const copy = document.getElementById(controlId);
  if (!copy) continue;
  const command = document.getElementById(sourceId);
  const notice = document.getElementById(noticeId);
  let clearNotice;
  let pending = false;
  copy.addEventListener('click', async () => {
    if (pending) return;
    clearTimeout(clearNotice);
    notice.textContent = '';
    if (!navigator.clipboard?.writeText) return;
    pending = true;
    try {
      const writing = navigator.clipboard.writeText(command.textContent);
      await writing;
      notice.textContent = '已复制';
      clearNotice = setTimeout(() => { notice.textContent = ''; }, 2500);
    } catch {
      // The command stays selectable; a failed write must not announce success.
    } finally {
      pending = false;
    }
  });
}
document.addEventListener('click', (event) => {
  const example = event.target.closest('button[data-example]');
  if (example) {
    const draft = document.getElementById('draft');
    if (!draft || draft.readOnly || draft.form?.inert) return;
    draft.value = example.textContent;
    if (draft.form) draft.dispatchEvent(new Event('input', { bubbles: true }));
    draft.focus();
    return;
  }
  const link = event.target.closest('a[data-read]');
  if (!link || (link.target && link.target !== '_self') || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  // Clearing a create receipt removes its href; capture the admitted GET before retirement.
  if (link.closest('#desk-create')) {
    const url = link.href;
    event.preventDefault();
    depart();
    location.assign(url);
    return;
  }
  depart();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) { if (protectedShell) cloak(); location.reload(); return; }
  loading.textContent = '';
  content.removeAttribute('aria-busy');
  if (location.hash === '#desk-sharing-return') {
    (document.getElementById('sharing-opener') || content.querySelector('h1[tabindex="-1"]'))?.focus();
  }
});
`;
const hash = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
const csp = `default-src 'none'; style-src ${hash(css)}; script-src ${hash(js)}; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`;
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const text = (s: string) => s.replace(/[&<>"']/g, (c) => entities[c]!);
export { text as escapeDeskHtml };
const spacePath = (id: string) => `/spaces/${encodeURIComponent(id)}`;
const settingsPath = (id: string) => `${spacePath(id)}/settings`;
const environmentPath = (id: string) => `${spacePath(id)}/environment`;

export const entryDestination = (id: string, diagnostic: boolean) => diagnostic ? environmentPath(id) : spacePath(id);
export const requestPath = (spaceId: string, rootId: string) => `${spacePath(spaceId)}/requests/${encodeURIComponent(rootId)}`;
const detailPath = (card: RequestCard) => requestPath(card.space.id, card.id);

export type ReplyForm = Readonly<{ path: string; context: string; csrf: string }>;
export type CreateForm = Readonly<{
  csrf: string;
  ownerContext: string;
  targets: readonly (Omit<ReplyForm, 'csrf'> & { id: string; title: string })[];
  needs: readonly { id: string; spaceId: string; label: string }[];
}>;

const draftLimit = 10_000;
function draftField(id: string, label: string, rows?: number) {
  return `<h2><label for="${id}">${label}</label></h2><textarea id="${id}" name="text"${rows ? ` rows="${rows}"` : ''} required aria-describedby="${id}-count ${id}-error"></textarea>
<p class="meta"><span id="${id}-count">0 / ${draftLimit} 个文本单位</span> <span class="draft-error" id="${id}-error"></span></p>
<p class="draft-announcement" id="${id}-limit-status" aria-live="polite" aria-atomic="true"></p>`;
}

const fileMarkup = `<fieldset class="stack" data-command-files>
<legend>附件</legend><label>选择附件<input name="files" type="file" multiple aria-describedby="file-selection-status"></label>
<p id="file-selection-status" aria-live="polite">最多 10 个，每个 1 字节至 4 MiB。</p>
<label>已选附件顺序<select name="fileOrder" size="4"></select></label>
<div class="home-actions"><button name="fileUp" type="button" disabled>上移附件</button>
<button name="fileDown" type="button" disabled>下移附件</button><button name="fileRemove" type="button" disabled>移除附件</button>
<button name="fileClear" type="button" disabled>清空附件</button></div></fieldset>
<ol data-file-effects hidden aria-label="原提交附件状态"></ol>`;

const replyMarkup = `<form id="desk-reply" class="panel stack" hidden inert autocomplete="off" method="post">
${draftField('reply-text', '补充说明')}
<label><input type="checkbox" name="noSync" checked> 不同步这条补充说明</label>
${fileMarkup}
<div class="home-actions"><button name="submitDraft" type="submit" disabled>提交补充说明</button><button name="checkDraft" type="button" disabled>检查原提交</button>
<button name="firstSend" type="button" hidden disabled>首次发送原提交</button></div>
<p role="status" aria-live="polite"></p><a data-read hidden>重新读取工作记录</a></form>`;

const createMarkup = `<form id="desk-create" class="panel stack" hidden inert autocomplete="off" method="post">
${draftField('draft', '新建请求', 3)}
<label><input type="checkbox" name="noSync" checked> 不同步此请求</label>
${fileMarkup}
<div class="examples"><button type="button" data-example>登录页在手机上按钮被遮住了</button>
<button type="button" data-example>导出 CSV 时中文乱码</button></div>
<fieldset id="create-options" class="stack">
<label>创建空间<select name="target" required><option value="">选择空间</option></select></label>
<label>可读前置请求<select name="need"><option value="">选择前置请求</option></select></label>
<button name="addNeed" type="button">添加前置请求</button>
<label>前置请求顺序<select name="order" size="4"></select></label>
<div class="home-actions"><button name="up" type="button">上移</button><button name="down" type="button">下移</button>
<button name="removeNeed" type="button">移除前置请求</button></div>
</fieldset>
<div class="home-actions"><button name="submitDraft" type="submit" disabled>创建请求</button>
<button name="checkDraft" type="button" disabled>检查原提交</button>
<button name="firstSend" type="button" hidden disabled>首次发送原提交</button></div>
<p role="status" aria-live="polite"></p><a data-read hidden>读取已创建的请求</a>
<p class="meta" data-create-readback-help hidden>打开这条请求，查看接单状态和结果。</p></form>`;

function createForm({ csrf, ownerContext, targets, needs }: CreateForm) {
  return createMarkup.replace('method="post"', `method="post" data-csrf="${text(csrf)}" data-owner-context="${text(ownerContext)}"`)
    .replace('选择空间</option>', () => '选择空间</option>' + targets.map(({ id, title, path, context }) =>
      `<option value="${text(id)}" data-path="${text(path)}" data-context="${text(context)}">${text(title)}（${text(id)}）</option>`).join(''))
    .replace('选择前置请求</option>', () => '选择前置请求</option>' + needs.map(({ id, spaceId, label }) =>
      `<option value="${id}" data-space="${text(spaceId)}">${text(label)}</option>`).join(''));
}

const commandOnly = 'form,[form],[data-csrf],[data-owner-context],[data-path],[data-context]:not(#home-surface),[data-space],' +
  '[data-create-readback-help],#create-options,#desk-create,#desk-reply,' +
  '[name="target"],[name="need"],[name="order"],[name="noSync"],[name="addNeed"],[name="removeNeed"],' +
  '[name="up"],[name="down"],[name="submitDraft"],[name="checkDraft"],[name="firstSend"],' +
  '[data-command-files],[data-file-effects],#file-selection-status,input[type="file"],[name="files"],[name="fileOrder"],' +
  '[name="fileUp"],[name="fileDown"],[name="fileRemove"],[name="fileClear"]';

const commandScript = String.raw`
(() => {
  const creating = !!home;
  ${commandFileScript()}
  let form, draft, privacy, submit, check, firstSend, status, readback, readbackHelp, count, correction, announcement;
  let controls;
  let fileControls;
  const selectedFiles = [];
  let selectionError = '';
  const fileLimitCopy = '最多 10 个，每个 1 字节至 4 MiB。';
  const fileErrorCopy = '所选附件不符合本地限制，未添加。请调整后重新选择。';
  const unreadableCopy = '无法读取原始附件，不能发送。';
  let targets, options;
  let ownerContext;
  let selected = '';
  const ordered = [];
  const canonical = /^\/spaces\/([^/]+)\/requests\/([1-9]\d{0,15})\/replies$/;
  const channel = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*(?![^])/;
  const ref = /^[1-9]\d{0,15}(?![^])/;
  const csrfValue = /^[A-Za-z0-9_-]+(?![^])/;
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const hex = /^[a-f0-9]{64}$/;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const complete = ',"complete":"desk-command:v1"}\n';
  const prepareKinds = { prepared: true, invalid: true, unsupported: true };
  const attemptKinds = { busy: true, changed: true, 'idle-dispatchable': true, 'terminal-not-entered': true,
    unsettled: true, 'terminal-receipt-contradiction': true, confirmed: true,
    'remaining-dispatchable': true, 'files-unresolved': true };
  const labels = {
    invalid: '请输入 1–10,000 个文本单位。',
    unsupported: '不能发送此文本；请修改后再提交。',
    busy: '原提交仍在处理中，结果未确认。',
    changed: '内容与原提交不一致，结果未确认。',
    'idle-dispatchable': '原提交尚可首次发送。检查没有发送任何内容。',
    'remaining-dispatchable': '已有附件存储。可继续原提交，只处理剩余步骤。',
    'files-unresolved': '附件存储结果未确认。请检查原提交，不要重新发送。',
    'terminal-not-entered': '原提交已停止，未调用发送。',
    unsettled: '结果未确认。请检查原提交，不要重新发送。',
    'terminal-receipt-contradiction': '回执不一致；无法确认发送结果。',
    confirmed: creating ? '已确认创建请求。' : '已确认补充说明。',
  };
  let grant;
  let epoch = 0;
  let owner;
  let original;
  let state = 'editing';
  let disposed = false;
  let overflowing = false;
  let blank = true;
  const limit = ${draftLimit};

  function paintDraft(announce = true) {
    const length = draft.value.length;
    const over = length > limit;
    blank = !over && !draft.value.trim();
    const error = over ? '超出上限，请删减。' : length && blank ? '请输入非空白文本。' : '';
    count.textContent = length + ' / ' + limit + ' 个文本单位';
    if (correction.textContent !== error) correction.textContent = error;
    if (error) draft.setAttribute('aria-invalid', 'true');
    else draft.removeAttribute('aria-invalid');
    if (!announce) announcement.textContent = '';
    else if (overflowing !== over) announcement.textContent = over ? error : '已回到文本上限内。';
    overflowing = over;
  }

  function resetDraft(event) {
    if (owner || original) { event.preventDefault(); return; }
    const node = form;
    queueMicrotask(() => {
      if (form !== node || event.defaultPrevented) return;
      paintDraft();
      if (creating) {
        selected = controls.target.value;
        selectGrant();
      } else update();
    });
  }

  function dispatchable() {
    return (state === 'idle-dispatchable' || state === 'remaining-dispatchable') && !original?.intent.unusable;
  }

  function paintFiles(index = -1) {
    const { order, feedback } = fileControls;
    order.replaceChildren(...selectedFiles.map(({ name, size }, slot) => new Option(
      (slot + 1) + '. ' + name + ' · ' + size + ' 字节', String(slot))));
    order.selectedIndex = index;
    feedback.textContent = selectionError || selectedFiles.length + ' 个附件。' + fileLimitCopy;
    update();
  }

  function paintEffects(facts) {
    const list = fileControls.effects;
    const descriptions = { 'not-invoked': '未调用存储', invoked: '正在存储', uncertain: '存储结果未确认',
      acknowledged: '已确认存储' };
    list.replaceChildren(...(facts || []).map(({ slot, state, attachment }) => {
      const row = document.createElement('li');
      row.textContent = (attachment?.name ?? original.intent.files[slot].name) + ' · ' + descriptions[state];
      return row;
    }));
    list.hidden = !facts;
  }

  function update() {
    if (!form) return;
    const active = !!grant && !disposed;
    draft.readOnly = !!owner || !!original;
    privacy.disabled = (!creating && !active) || !!owner || !!original;
    submit.disabled = !active || !!owner || !!original || overflowing || !!selectionError;
    check.disabled = !active || !!owner || !original;
    firstSend.hidden = !dispatchable() || !active;
    firstSend.textContent = state === 'remaining-dispatchable' ? '继续原提交' : '首次发送原提交';
    firstSend.disabled = !active || !!owner || firstSend.hidden;
    readback.hidden = state !== 'confirmed' || !active;
    if (readbackHelp) readbackHelp.hidden = readback.hidden;
    const { input, order, up, down, remove, clear } = fileControls;
    const lockedFiles = !!owner || !!original || (!creating && !active);
    const at = order.selectedIndex;
    input.disabled = order.disabled = lockedFiles;
    up.disabled = lockedFiles || at <= 0;
    down.disabled = lockedFiles || at < 0 || at >= selectedFiles.length - 1;
    remove.disabled = lockedFiles || at < 0;
    clear.disabled = lockedFiles || (!selectedFiles.length && !selectionError);
    if (controls) {
      const { fieldset, target, need, order, add, up, down, remove } = controls;
      const locked = !!owner || !!original || !targets;
      fieldset.hidden = fieldset.inert = !targets;
      target.disabled = need.disabled = order.disabled = locked;
      add.disabled = locked || ordered.length >= 20 || !need.value || ordered.some((item) => item.id === need.value);
      const index = order.selectedIndex;
      up.disabled = locked || index <= 0;
      down.disabled = locked || index < 0 || index >= ordered.length - 1;
      remove.disabled = locked || index < 0;
    }
  }
  function withdraw() {
    if (!form) return;
    if (grant || targets) {
      epoch++;
      grant = undefined;
      targets = options = undefined;
      owner?.abort?.abort();
    }
    delete form.dataset.csrf;
    if (controls) {
      controls.target.replaceChildren(controls.target.firstElementChild);
      controls.need.replaceChildren(controls.need.firstElementChild);
      controls.order.replaceChildren();
      readback.removeAttribute('href');
    }
    paintEffects(undefined);
    state = original ? 'unknown' : 'editing';
    status.textContent = '暂时无法提交；请等待当前授权。';
    update();
  }
  function clear() {
    withdraw();
    original = undefined;
    ownerContext = undefined;
    if (owner) owner.intent = undefined;
    selected = '';
    ordered.length = 0;
    if (!form) return;
    form.removeEventListener('reset', resetDraft);
    form.reset();
    selectedFiles.length = 0;
    selectionError = '';
    paintFiles();
    draft.value = '';
    paintDraft(false);
    delete form.dataset.context;
    delete form.dataset.path;
    status.textContent = '';
    form.inert = form.hidden = true;
    update();
    form = draft = privacy = submit = check = firstSend = status = readback = readbackHelp = controls = fileControls = undefined;
    count = correction = announcement = undefined;
  }
  disposeCommand = () => {
    if (disposed) return;
    cloak();
    disposed = true;
    clear();
  };
  addEventListener('pagehide', disposeCommand);

  function validate(raw, phase, flight, binding, attemptId, files) {
    if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== 11 ||
        raw.version !== 1 || raw.complete !== 'desk-command:v1' || raw.operation !== (creating ? 'create' : 'reply') ||
        raw.path !== binding.path || raw.spaceId !== binding.space || raw.rootId !== binding.root ||
        raw.phase !== phase || raw.flight !== flight || raw.context !== binding.context) return;
    const result = raw.result;
    if (!record(result)) return;
    const { kind } = result;
    const id = raw.submissionId;
    if (typeof kind !== 'string' || (phase === 'prepare' ? !Object.hasOwn(prepareKinds, kind) || (kind === 'prepared'
        ? typeof id !== 'string' || !uuid.test(id) : id !== null) : !Object.hasOwn(attemptKinds, kind) || id !== attemptId ||
        (phase === 'send' && (kind === 'idle-dispatchable' || kind === 'remaining-dispatchable')))) return;
    if (kind === 'confirmed' && (typeof result.id !== 'string' || !ref.test(result.id) ||
        !Number.isSafeInteger(Number(result.id)) || (!creating && Number(result.id) <= Number(binding.root)))) return;
    const fileResult = files.length && kind !== 'invalid' && kind !== 'unsupported';
    if (fileResult ? !validFileResult(result, phase, files,
      (file) => ({ name: storedName(file.name), type: storedType({ name: file.name, dataMime: file.dataMime.toLowerCase() }) }))
      : kind === 'files-unresolved' || kind === 'remaining-dispatchable' ||
        Object.keys(result).length !== (kind === 'confirmed' ? 2 : 1)) return;
    return { kind, id, root: result.id, facts: result.fileEffects };
  }

  async function readFiles(intent, signal, current) {
    for (const { file, size } of intent.files) {
      for (let at = 0; at < size; at += 65536) {
        if (!current()) return false;
        const end = Math.min(at + 65536, size);
        const { promise, resolve } = Promise.withResolvers();
        const reader = new FileReader();
        let loaded = false;
        const stop = () => { if (reader.readyState === FileReader.LOADING) reader.abort(); };
        const settle = (ok) => {
          signal.removeEventListener('abort', stop);
          reader.onload = reader.onerror = reader.onloadend = null;
          resolve(ok);
        };
        reader.onload = (event) => { loaded = event.isTrusted && reader.result?.byteLength === end - at; };
        reader.onerror = (event) => {
          if (event.isTrusted && current() && ['NotFoundError', 'NotReadableError', 'SecurityError'].includes(reader.error?.name))
            intent.unusable = true;
        };
        reader.onloadend = (event) => { if (event.isTrusted) settle(loaded); };
        signal.addEventListener('abort', stop);
        try { reader.readAsArrayBuffer(Blob.prototype.slice.call(file, at, end)); }
        catch { settle(false); }
        const ok = await promise;
        if (!ok || !current()) return false;
      }
    }
    return true;
  }

  async function transport(call, phase, attemptId) {
    const binding = grant;
    const abort = call.abort = new AbortController();
    const until = call.until = performance.now() + 10000;
    let valid = true;
    function expire() {
      valid = false;
      if (owner === call && call.epoch === epoch) {
        state = 'unknown';
        status.textContent = original ? labels.unsettled : '准备结果未确认；未开始发送。';
        update();
      }
      abort.abort();
    }
    const timeout = setTimeout(expire, 10000);
    const current = () => valid && !abort.signal.aborted && owner === call && call.epoch === epoch &&
      grant === binding && performance.now() < until;
    try {
      const flight = crypto.randomUUID().replaceAll('-', '');
      const payload = { version: 1, phase, flight, context: binding.context };
      if (phase !== 'prepare') payload.submissionId = attemptId;
      const intent = call.intent;
      let contentType = 'application/json', framedBody;
      if (phase !== 'reconcile') {
        const { text, noSync, needs, files } = intent;
        Object.assign(payload, { text, noSync, ...(needs && { needs }) });
        if (files.length) {
          if (intent.unusable || !await readFiles(intent, abort.signal, current) || !current()) return;
          payload.files = files.map(({ name, dataMime, size }) => ({ name, dataMime, size }));
          const metadata = new TextEncoder().encode(JSON.stringify(payload));
          if (!metadata.length || metadata.length > 131072) return;
          const prefix = new Uint8Array(4);
          new DataView(prefix.buffer).setUint32(0, metadata.length);
          framedBody = new Blob([prefix, metadata, ...files.map(({ file }) => file)]);
          contentType = 'application/octet-stream';
        }
      }
      if (!current()) return;
      const url = location.origin + binding.path;
      const response = await fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        redirect: 'error', signal: abort.signal, headers: { 'Content-Type': contentType,
          'X-Desk-CSRF': binding.csrf }, body: framedBody ?? JSON.stringify(payload) });
      if (!current()) return;
      const length = response.headers.get('content-length');
      if (response.url !== url || response.redirected || !/^[1-9]\d{0,5}$/.test(length || '') || Number(length) > 262144 ||
          response.headers.get('content-type') !== 'application/json; charset=utf-8' || response.headers.has('content-encoding') ||
          response.headers.get('cache-control') !== 'private, no-store' ||
          response.headers.get('x-content-type-options') !== 'nosniff' ||
          response.headers.get('referrer-policy') !== 'no-referrer') return;
      const body = await response.arrayBuffer();
      if (!current() || body.byteLength !== Number(length) || body.byteLength < complete.length) return;
      const bytes = new Uint8Array(body);
      for (let i = 0; i < complete.length; i++)
        if (bytes[bytes.length - complete.length + i] !== complete.charCodeAt(i)) return;
      const decoded = decoder.decode(bytes);
      if (!current()) return;
      if (response.status === 404 && decoded === '{"kind":"denied","complete":"desk-command:v1"}\n') {
        if (creating) {
          cloak();
          clear();
          document.getElementById('home-trial').replaceChildren();
        } else disposeCommand();
        return;
      }
      if (response.status !== 200) return;
      const result = validate(JSON.parse(decoded), phase, flight, binding, attemptId, intent.files);
      if (current()) return result;
    } catch {
      // Transport failure says nothing about a send that may already have entered.
    } finally {
      clearTimeout(timeout);
      abort.abort();
      call.abort = undefined;
    }
  }

  async function run(phase) {
    if (!grant || disposed || owner) return;
    if ((phase === 'prepare' && (original || selectionError)) || (phase !== 'prepare' && !original) ||
        (phase === 'send' && !dispatchable())) return;
    if (phase === 'prepare') {
      paintDraft();
      if (overflowing || blank) { update(); return; }
    }
    const call = owner = { epoch, intent: original?.intent ?? { text: draft.value, noSync: privacy.checked,
      files: selectedFiles.slice(), unusable: false, ...(creating ? { needs: ordered.map(({ id }) => id) } : {}) } };
    const current = () => owner === call && call.epoch === epoch && !!grant;
    state = 'pending';
    status.textContent = phase === 'prepare' ? '正在准备…' : phase === 'send' ? '正在发送…' : '正在检查原提交…';
    update();
    try {
      let result = await transport(call, phase, original?.id);
      if (!current()) return;
      if (performance.now() >= call.until) result = undefined;
      if (phase === 'prepare' && result?.kind === 'prepared') {
        original = { id: result.id, intent: call.intent };
        status.textContent = '正在发送…';
        result = await transport(call, 'send', original.id);
        if (!current()) return;
        if (performance.now() >= call.until) result = undefined;
      }
      state = result?.kind ?? 'unknown';
      if (creating && state === 'confirmed') readback.href = grant.path + '/' + result.root;
      if (result?.facts) paintEffects(result.facts);
      status.textContent = labels[state] ?? (original ? labels.unsettled : '准备结果未确认；未开始发送。');
      if (call.intent.unusable) {
        status.textContent = state === 'idle-dispatchable' ? '原提交尚未发送。 ' + unreadableCopy :
          state === 'remaining-dispatchable' ? '已有附件存储。 ' + unreadableCopy : status.textContent + ' ' + unreadableCopy;
        if (!original) {
          selectionError = unreadableCopy;
          paintFiles(fileControls.order.selectedIndex);
        }
      }
    } finally {
      if (owner === call) {
        owner = undefined;
        update();
      }
    }
  }

  function mount(node) {
    form = node;
    draft = form.querySelector('textarea');
    count = form.querySelector('#' + draft.id + '-count');
    correction = form.querySelector('#' + draft.id + '-error');
    announcement = form.querySelector('#' + draft.id + '-limit-status');
    privacy = form.elements.noSync;
    ({ submitDraft: submit, checkDraft: check, firstSend } = form.elements);
    const { files: input, fileOrder, fileUp, fileDown, fileRemove, fileClear } = form.elements;
    fileControls = { input, order: fileOrder, up: fileUp, down: fileDown, remove: fileRemove, clear: fileClear,
      feedback: form.querySelector('#file-selection-status'), effects: form.querySelector('[data-file-effects]') };
    input.addEventListener('change', () => {
      if (input.disabled) return;
      const native = input.files;
      if (!native.length) return;
      const batch = [];
      if (native.length <= 10 - selectedFiles.length) {
        for (const file of native) {
          const entry = { file, name: file.name, dataMime: file.type, size: file.size };
          if (!commandFile({ name: entry.name, dataMime: entry.dataMime, size: entry.size })) break;
          batch.push(entry);
        }
      }
      if (batch.length === native.length) {
        selectedFiles.push(...batch);
        selectionError = '';
      } else selectionError = fileErrorCopy;
      input.value = '';
      paintFiles(selectedFiles.length - 1);
    });
    fileOrder.addEventListener('change', update);
    for (const [button, delta] of [[fileUp, -1], [fileDown, 1], [fileRemove, 0], [fileClear, null]]) {
      button.addEventListener('click', () => {
        if (button.disabled) return;
        const at = fileOrder.selectedIndex;
        if (delta === null) selectedFiles.length = 0;
        else {
          const [entry] = selectedFiles.splice(at, 1);
          if (delta) selectedFiles.splice(at + delta, 0, entry);
        }
        if (!delta) selectionError = '';
        paintFiles(delta ? at + delta : Math.min(at, selectedFiles.length - 1));
      });
    }
    if (creating) {
      const { target, need, order, addNeed, removeNeed, up, down } = form.elements;
      controls = { fieldset: form.querySelector('#create-options'), target, need, order, add: addNeed, remove: removeNeed, up, down };
      readbackHelp = form.querySelector('[data-create-readback-help]');
      target.addEventListener('change', () => { selected = target.value; selectGrant(); });
      need.addEventListener('change', update);
      order.addEventListener('change', update);
      addNeed.addEventListener('click', () => {
        const entry = options?.get(need.value);
        if (!entry || addNeed.disabled) return;
        ordered.push({ id: entry.id, space: entry.space });
        paintOrder(entry.id);
        selectGrant();
      });
      for (const [button, delta] of [[up, -1], [down, 1], [removeNeed, 0]]) button.addEventListener('click', () => {
        if (button.disabled) return;
        const index = order.selectedIndex;
        const [entry] = ordered.splice(index, 1);
        if (delta) ordered.splice(index + delta, 0, entry);
        paintOrder(delta ? entry.id : ordered[Math.min(index, ordered.length - 1)]?.id);
        selectGrant();
      });
    }
    status = form.querySelector('[role=status]');
    readback = form.querySelector('a[data-read]');
    form.reset();
    draft.value = '';
    paintDraft(false);
    form.addEventListener('reset', resetDraft);
    draft.addEventListener('input', () => {
      if (form !== node || owner || original) return;
      paintDraft();
      update();
    });
    form.addEventListener('submit', (event) => { event.preventDefault(); void run('prepare'); });
    check.addEventListener('click', () => void run('reconcile'));
    firstSend.addEventListener('click', () => void run('send'));
  }

  function paintOrder(active) {
    const select = controls.order;
    select.replaceChildren(...ordered.map(({ id, space }) => {
      const current = options?.get(id);
      return new Option(current?.space === space ? current.label : '不可用 · #' + id, id);
    }));
    select.value = active ?? '';
  }
  function selectGrant() {
    const target = targets?.get(selected);
    const next = target && ordered.every(({ id, space }) => options?.get(id)?.space === space) ? target : undefined;
    if (grant && (!next || next.context !== grant.context || next.csrf !== grant.csrf || next.path !== grant.path)) {
      epoch++;
      grant = undefined;
      readback.removeAttribute('href');
      state = original ? 'unknown' : 'editing';
      paintEffects(undefined);
      owner?.abort?.abort();
    }
    if (!grant) {
      grant = next;
      status.textContent = grant ? (original ? labels.unsettled : '') :
        selected ? '创建空间或前置请求不再可用。' : '请选择创建空间。';
    }
    update();
  }

  if (creating) {
    const template = document.createElement('template');
    const implementation = document.currentScript.textContent;
    template.innerHTML = ${JSON.stringify(createMarkup).replaceAll('<', '\\u003c')};
    homeCommand = {
      candidate(doc, slot) {
        const scripts = doc.querySelectorAll('[data-desk-command]');
        if (scripts.length > 1 || (scripts.length === 1 && (!scripts[0].matches('script[data-desk-command="v1"]') ||
          scripts[0].parentElement !== doc.body || scripts[0].attributes.length !== 1 ||
          scripts[0].textContent !== implementation))) return null;
        const node = slot.firstElementChild;
        if (!node?.matches('form#desk-create')) return doc.querySelector(${JSON.stringify(commandOnly)}) ? null : undefined;
        if (scripts.length !== 1) return null;
        if (slot.childNodes.length !== 1 || Array.from(doc.querySelectorAll(${JSON.stringify(commandOnly)}))
          .some((element) => !node.contains(element)) || doc.querySelectorAll('#draft').length !== 1 ||
          Array.from(node.elements).some((element) => !node.contains(element))) return null;
        const { csrf, ownerContext } = node.dataset;
        if (!csrfValue.test(csrf ?? '') || !hex.test(ownerContext ?? '')) return null;
        const copy = node.cloneNode(true);
        const admittedTargets = new Map(), admittedNeeds = new Map();
        const choices = copy.querySelectorAll('select[name="target"],select[name="need"]');
        if (choices.length !== 2) return null;
        const [target, need] = choices;
        for (const option of Array.from(target.children).slice(1)) {
          const space = option.getAttribute('value'), { path, context } = option.dataset;
          if (!option.matches('option') || option.attributes.length !== 3 || option.children.length ||
            !space || !channel.test(space) || path !== '/spaces/' + encodeURIComponent(space) + '/requests' ||
            !hex.test(context ?? '') || admittedTargets.has(space)) return null;
          admittedTargets.set(space, { path, context, csrf, space, root: null, label: option.textContent });
          option.remove();
        }
        if (!admittedTargets.size) return null;
        for (const option of Array.from(need.children).slice(1)) {
          const id = option.getAttribute('value'), space = option.dataset.space;
          if (!option.matches('option') || option.attributes.length !== 2 || option.children.length || !id ||
            !ref.test(id) || !Number.isSafeInteger(Number(id)) || !channel.test(space ?? '') || admittedNeeds.has(id)) return null;
          admittedNeeds.set(id, { id, space, label: option.textContent });
          option.remove();
        }
        delete copy.dataset.csrf;
        delete copy.dataset.ownerContext;
        if (!copy.isEqualNode(template.content.firstElementChild)) return null;
        return { node, csrf, ownerContext, targets: admittedTargets, needs: admittedNeeds };
      },
      replace(candidate) {
        return !!form && ownerContext !== candidate?.ownerContext;
      },
      present(candidate, slot) {
        if (!candidate || disposed) return;
        if (!form) {
          if (slot.firstElementChild !== candidate.node) slot.replaceChildren(candidate.node);
          mount(candidate.node);
        }
        ownerContext = candidate.ownerContext;
        targets = candidate.targets;
        options = candidate.needs;
        form.dataset.csrf = candidate.csrf;
        const { target, need, order } = controls;
        const choice = need.value;
        const sortChoice = order.value;
        target.replaceChildren(target.firstElementChild, ...Array.from(targets, ([id, entry]) => {
          const choice = new Option(entry.label, id);
          choice.dataset.path = entry.path;
          choice.dataset.context = entry.context;
          return choice;
        }));
        need.replaceChildren(need.firstElementChild, ...Array.from(options, ([id, entry]) =>
          new Option(entry.label, id)));
        if (selected && !targets.has(selected)) target.add(new Option('空间不可用', selected));
        target.value = selected;
        need.value = options.has(choice) ? choice : '';
        paintOrder(sortChoice);
        selectGrant();
        form.hidden = form.inert = false;
      },
      withdraw, clear,
    };
  } else {
    const node = document.getElementById('desk-reply');
    if (!node || document.querySelectorAll('#desk-reply').length !== 1 ||
        Array.from(node.elements).some((element) => !node.contains(element))) return;
    const template = document.createElement('template');
    template.innerHTML = ${JSON.stringify(replyMarkup).replaceAll('<', '\\u003c')};
    const copy = node.cloneNode(true);
    delete copy.dataset.path;
    delete copy.dataset.context;
    delete copy.dataset.csrf;
    const link = copy.querySelector('a[data-read]');
    if (link?.getAttribute('href') !== location.pathname) return;
    link.removeAttribute('href');
    if (!copy.isEqualNode(template.content.firstElementChild)) return;
    mount(node);
  }
  addEventListener('pageshow', (event) => {
    if (!event.isTrusted || event.persisted || disposed || creating) return;
    const { path, context, csrf } = form.dataset;
    const target = canonical.exec(path ?? '');
    if (!target || path !== location.pathname + '/replies' || !hex.test(context ?? '') || !csrfValue.test(csrf ?? '') ||
        !Number.isSafeInteger(Number(target[2]))) return;
    grant = { path, context, csrf, root: target[2], space: decodeURIComponent(target[1]) };
    form.reset();
    draft.value = '';
    paintDraft(false);
    update();
    form.hidden = form.inert = false;
  });
})();
`;
const replyCsp = csp.replace('script-src ', `connect-src 'self'; script-src ${hash(commandScript)} `);

export interface DeskPage {
  title: string; body: string; spaces?: readonly ApprovedBoardSpace[]; active?: string; protected?: boolean;
  home?: HomeEnvelope; trial?: string; reply?: ReplyForm; homeCommands?: boolean;
  settings?: boolean;
  members?: boolean;
  privateForm?: boolean; sessionLink?: boolean; preferencesLink?: boolean;
  signInOrigin?: string;
}

type HomeEnvelope = Readonly<{
  state: 'ready' | 'stale' | 'throttled' | 'unavailable';
  context: string;
  url: string;
  retryAfter?: number;
}>;

export function document({ title, body, spaces, active, home, trial, protected: protect, reply, homeCommands, settings, members, signInOrigin, privateForm, sessionLink, preferencesLink }: DeskPage) {
  const shell = home ? `<div id="home-surface" data-state="${home.state}" data-context="${text(home.context)}" data-url="${text(home.url)}" data-denial="${fixedDenial}"${home.retryAfter === undefined ? '' : ` data-retry-after="${home.retryAfter}"`}>` :
    protect ? '<div id="protected-surface">' : '';
  const nav = spaces === undefined ? '' : `<nav class="nav" aria-label="主导航"><strong class="brand">Board Desk</strong>
<ul><li><a data-read href="/"${active === '/' ? ' aria-current="page"' : ''}>首页</a></li></ul>
${spaces.length === 0 ? '' : `<div><p class="nav-label">空间</p><ul>${spaces.map(({ id, title }) => {
    const href = spacePath(id);
    return `<li><a data-read href="${href}"${active === href ? ' aria-current="page"' : ''}>${text(title)}</a></li>`;
  }).join('')}</ul></div>`}${sessionLink ? '<a class="back" data-read href="/account/session">会话管理</a>' : ''}${preferencesLink ? '<a class="back" data-read href="/account/notifications">我的通知偏好</a>' : ''}<p class="meta">按页读取 · 不实时更新</p></nav>`;
  const status = home ? homeStatus(home.state) : '';
  const command = reply || homeCommands ? `<script${homeCommands ? ' data-desk-command="v1"' : ''}>${commandScript}</script>` : '';
  const policy = members ? membersCsp : settings ? settingsCsp : home ? homeCommands ? createCsp : homeCsp : reply ? replyCsp : csp;
  const pageCsp = signInOrigin !== undefined ? policy.replace("form-action 'none'", `form-action 'self' ${signInOrigin}`) :
    privateForm ? policy.replace("form-action 'none'", "form-action 'self'") : policy;
  return { csp: pageCsp, html: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${text(title)} · Board Desk</title><style>${css}</style>${settings ? `<style>${settingsCss}</style>` : ''}</head>
<body>${shell}<a class="skip" href="#main">跳到主要内容</a><div${nav || home ? ' class="shell"' : ''}>${home ? `<div id="home-nav">${nav}</div>` : nav}
<main id="main" tabindex="-1"><div id="loading" role="status" aria-live="polite"></div>${status}<div class="content" id="content">${body}</div>${home ? `<div id="home-trial">${trial ?? ''}</div>` : ''}</main>
</div>${shell ? '</div>' : ''}${settings ? '<section id="desk-space-name-denied" class="panel status stack" hidden><h1 tabindex="-1">找不到这个页面</h1><p>页面可能已不存在，也可能未分享给你。</p><a class="back" href="/">回到首页</a></section>' : ''}${members ? `<div id="desk-members-denied" hidden>${statusPage('missing').body}</div>` : ''}<script>${js}</script>${command}${settings ? `<script>${settingsScript}</script>` : ''}${members ? `<script>${membersScript}</script>` : ''}${home ? `<script>${homeScript}</script>${homeEnd}` : '</body></html>'}` };
}

export type ReadStatus = 'missing' | 'method' | 'stale' | 'throttled' | 'unavailable';

const statusCopy: Record<ReadStatus, readonly [string, string]> = {
  missing: ['找不到这个页面', '页面可能已不存在，也可能未分享给你。'],
  method: ['不支持此操作', '此页面只用于查看。'],
  stale: ['暂时无法确认最新内容', '读取期间数据发生变化，或更新尚未完成。为避免显示过时内容，此次未显示请求。'],
  throttled: ['Board 让我们稍等一下', '读取太频繁，暂时被限流了。请稍后重试。'],
  unavailable: ['暂时无法读取', 'Board 暂时不可用。请稍后重试。'],
};

export function statusPage(state: ReadStatus): DeskPage {
  const [title, detail] = statusCopy[state];
  const retry = state !== 'missing' && state !== 'method';
  return { title, body: `<section class="panel status stack" ${retry ? 'role="alert"' : ''}>
<p class="brand">Board Desk</p><h1 tabindex="-1">${title}</h1><p>${detail}</p>
${retry ? '<a class="retry" data-read href="">重新读取</a>' : ''}
<a class="back" data-read href="/">回到首页</a></section>` };
}

export const readRetryMarker = '?desk-read-retry=1';
const readRetryScript = `
(() => {
  const nav = window.navigation;
  if (!nav?.currentEntry || window !== window.top || typeof performance.now !== 'function' ||
      performance.getEntriesByType('navigation')[0]?.type !== 'navigate') return;
  const { path, seconds } = document.getElementById('desk-read-retry').dataset;
  const delay = Number(seconds);
  if (!Number.isSafeInteger(delay) || delay < 1 || delay > 999999 || location.pathname !== path ||
      location.search || location.hash) return;
  let consumed = false;
  let timer;
  function cancel() {
    consumed = true;
    clearTimeout(timer);
  }
  nav.addEventListener('navigate', cancel, { once: true });
  window.addEventListener('pagehide', cancel, { once: true });
  window.addEventListener('pageshow', (event) => {
    if (consumed || event.persisted || !document.getElementById('desk-read-retry-complete')) return;
    const start = performance.now();
    if (!Number.isFinite(start)) return;
    const deadline = start + delay * 1000;
    function wait() {
      if (consumed) return;
      const remaining = deadline - performance.now();
      if (!Number.isFinite(remaining)) { cancel(); return; }
      if (remaining > 0) { timer = setTimeout(wait, Math.ceil(remaining)); return; }
      cancel();
      location.replace(path + '${readRetryMarker}');
    }
    wait();
  }, { once: true });
})();
`;
const readRetryCsp = csp.replace(hash(js), hash(readRetryScript));
const readManualCsp = csp.replace(`script-src ${hash(js)}`, "script-src 'none'");

/** Only the selected ordinary read acquisition can issue this status-only document. */
export function readRetryDocument(state: 'throttled' | 'unavailable', path: string, delay?: number) {
  const [title, detail] = statusCopy[state];
  return { csp: delay === undefined ? readManualCsp : readRetryCsp, html: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Board Desk</title><style>${css}</style></head>
<body><main id="main"><div class="content"><section class="panel status stack" role="alert">
<p class="brand">Board Desk</p><h1>${title}</h1><p>${detail}</p>
<p>请稍等。如果页面没有重新读取，稍后可用浏览器刷新，或返回首页。</p>
<a class="back" href="/">回到首页</a></section></div></main>
${delay === undefined ? '' : `<script id="desk-read-retry" data-path="${text(path)}" data-seconds="${delay}">${readRetryScript}</script><hr hidden id="desk-read-retry-complete">`}</body></html>` };
}

const entryHelp = '请通过已有团队渠道联系 Desk 管理员，确认团队资格、邀请和空间范围。';
const entryIdentity = '登录只确认身份，不会授予访问权限。Desk 会分别核实你的团队资格、你是否在管理员批准的 Desk 名单上，以及所选空间是否对你开放。能否写入，还取决于 Desk 在所选空间是否有执行该操作所需的 Board 写入权限。';
const entryWriter = '本地运行时，Board 将写入记在配置的写入身份名下；这不代表已验证部署版的项目身份。部署后，只有在所选空间允许 Desk 项目执行该操作时，才由该项目将你明确请求且 Desk 支持的操作写入 Board。两种署名都不是你的个人签名。';
const entryRetry = '<a class="retry" data-read href="/entry">重新检查入口</a>';

export function entryStatusPage(state: 'help' | 'denied' | 'unavailable', authorizeOrigin?: string,
  invitations = false, session = false): DeskPage {
  const signInOrigin = state === 'help' ? authorizeOrigin : undefined;
  const [heading, detail] = state === 'help' ? ['Desk 访问帮助', signInOrigin === undefined ?
    '此入口未提供托管登录，请通过已有团队渠道获取访问帮助。' : entryHelp] :
    state === 'denied' ? ['当前无法进入此 Desk', entryHelp] : ['入口暂时不可用', '暂时无法确认访问，请稍后重新检查。'];
  const consent = signInOrigin === undefined ? '' : '<p>使用 Vercel 登录只请求 openid 权限，仅用于确认你的身份。</p>';
  const form = signInOrigin === undefined ? '' : '<form method="post" action="/login/start"><button class="retry" type="submit">使用 Vercel 登录</button></form>';
  return { title: 'Desk 入口', ...(signInOrigin !== undefined && { signInOrigin }), body: `<section class="panel status stack">
<p class="brand">Board Desk</p><h1 tabindex="-1">${heading}</h1><p>${detail}</p>${consent}<p>${entryIdentity}</p><p>${entryWriter}</p>${form}${entryRetry}
${invitations ? '<a class="back" data-read href="/invitations">查看我的 Desk 邀请</a>' : ''}${session ? '<a class="back" data-read href="/account/session">会话管理</a>' : ''}</section>` };
}

export function signInStatusPage(status: 200 | 400 | 503): DeskPage {
  const title = status === 200 ? '未完成登录' : status === 400 ? '登录未完成或已过期' : '登录暂时不可用';
  return { title, body: `<section class="panel status stack">
<p class="brand">Board Desk</p><h1 tabindex="-1">${title}</h1>${entryRetry}</section>` };
}

export function entrySpacesPage(spaces: readonly ApprovedBoardSpace[], admin: boolean, diagnostic: boolean): DeskPage {
  const title = spaces.length ? '选择空间' : '当前没有可访问的空间';
  return { title: 'Desk 入口', protected: true, spaces: [], body: `<section class="panel stack">
<h1 tabindex="-1">${title}</h1><p>${entryIdentity}</p><p>${entryWriter}</p>${spaces.length ? `
${admin && !diagnostic ? '<p>环境自检暂不可用</p>' : ''}
<ul class="checks">${spaces.map(({ id, title }) => `<li><a class="back" data-read href="${entryDestination(id, diagnostic)}">${text(title)}</a></li>`).join('')}</ul>` :
    `<p>${entryHelp}</p>`}</section>` };
}

export const deskHtmlHeaders = {
  'cache-control': 'private, no-store',
  'content-type': 'text/html; charset=utf-8',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
} as const;

// Home omits the optional body/html end tags. EOF can emit an unfinished comment,
// but cannot emit the terminal void element before consuming its closing '>'.
const homeRecord = '<hr hidden id="desk-home-complete-v1">';
const homeEnd = '\n' + homeRecord;
const fixedDenial: string = createHash('sha256').update(document(statusPage('missing')).html).digest('hex');

const settingsScript = String.raw`
{
  const form = document.getElementById('desk-space-name');
  const input = form.elements.displayName;
  const save = form.querySelector('button');
  const status = document.getElementById('desk-space-name-status');
  const reload = document.getElementById('desk-space-name-reload');
  let grant = { ...form.dataset };
  for (const key of Object.keys(form.dataset)) delete form.dataset[key];
  let flight;
  let departed = false;
  function retire() {
    departed = true;
    grant = undefined;
    flight?.abort();
    input.value = input.defaultValue = '';
    form.remove();
  }
  window.addEventListener('pagehide', retire, { once: true });
  disposeCommand = retire;

  async function readWire(response) {
    const denial = response.status === 404;
    const limit = denial ? 16384 : 256;
    const type = denial ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8';
    if (response.redirected || response.headers.get('content-type') !== type || !response.body) throw Error();
    const reader = response.body.getReader();
    const bytes = new Uint8Array(limit);
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.length > limit) throw Error();
      bytes.set(value, size);
      size += value.length;
    }
    const body = bytes.subarray(0, size);
    if (denial) {
      const digest = await crypto.subtle.digest('SHA-256', body);
      const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      if (fingerprint === formDenial) return 'denied';
      throw Error();
    }
    const wire = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    for (const [kind, code] of [['saved', 200], ['conflict', 409], ['invalid', 400], ['unavailable', 503], ['unknown', 503]]) {
      if (response.status === code && wire === JSON.stringify({ kind, complete: 'desk-space-name:v1' }) + '\n') return kind;
    }
    throw Error();
  }

  const formDenial = grant.denial;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!grant || departed || !form.reportValidity()) return;
    const { path, csrf, settingsId, revision } = grant;
    grant = undefined;
    const body = JSON.stringify({ settingsId, revision, displayName: input.value });
    flight = new AbortController();
    const deadline = performance.now() + 12000;
    const timer = setTimeout(() => flight?.abort(), 12000);
    input.readOnly = true;
    save.disabled = true;
    form.setAttribute('aria-busy', 'true');
    status.textContent = '正在保存…';
    let kind = 'unknown';
    try {
      const result = await readWire(await fetch(path, {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-desk-csrf': csrf }, body, signal: flight.signal,
      }));
      if (performance.now() < deadline && !flight.signal.aborted) kind = result;
    } catch { /* A transport error cannot prove non-effect. */ }
    finally {
      clearTimeout(timer);
      flight.abort();
      flight = undefined;
    }
    if (departed) return;
    if (kind === 'denied') {
      retire();
      const notice = document.getElementById('desk-space-name-denied');
      protectedShell.replaceChildren();
      notice.hidden = false;
      notice.querySelector('h1').focus();
      return;
    }
    form.removeAttribute('aria-busy');
    status.textContent = {
      saved: '名称已保存',
      conflict: '空间设置已更改，请重新读取并核对名称。',
      invalid: '名称无效，请重新读取后输入非空的单行名称。',
      unavailable: '未能保存名称，请重新读取。',
      unknown: '保存结果未确认，请重新读取；不要重复提交。',
    }[kind];
    if (kind === 'saved') form.remove();
    reload.hidden = false;
  });
  form.inert = form.hidden = input.disabled = save.disabled = false;
}
`;
const settingsCss = `#desk-space-name-input{width:min(100%,36rem);min-height:44px;font:inherit;color:inherit;border:1px solid #8791a0;border-radius:8px;padding:8px 10px}`;
const settingsCsp = csp.replace('style-src ', `style-src ${hash(settingsCss)} `)
  .replace('script-src ', `connect-src 'self'; script-src ${hash(settingsScript)} `);

export function settingsPage(spaces: readonly ApprovedBoardSpace[], row: SpaceSettings, csrf: string): DeskPage {
  const { spaceId, displayName, settingsId, revision } = row;
  const path = settingsPath(spaceId);
  const singleLine = !/[\r\n\0]/u.test(displayName) && displayName.isWellFormed();
  return { title: '空间设置', protected: true, settings: true, spaces, active: spacePath(spaceId), body: `
<header class="stack"><a class="back" data-read href="${spacePath(spaceId)}">返回空间</a><h1 tabindex="-1">空间设置</h1></header>
<form id="desk-space-name" class="panel stack" method="post" autocomplete="off" hidden inert
 data-path="${path}" data-csrf="${text(csrf)}" data-settings-id="${text(settingsId)}" data-revision="${revision}" data-denial="${fixedDenial}">
${singleLine ? '' : '<p>当前名称无法在单行输入框中编辑。请输入新的单行名称。</p>'}
<label for="desk-space-name-input">空间名称</label>
<input id="desk-space-name-input" type="text" name="displayName" value="${text(singleLine ? displayName : '')}" required disabled>
<div><button type="submit" disabled>保存名称</button></div></form>
<p id="desk-space-name-status" role="status" aria-live="polite"></p>
<a id="desk-space-name-reload" class="back" data-read href="${path}" hidden>重新读取空间设置</a>` };
}

const membersScript = String.raw`
{
  const list = document.getElementById('desk-members');
  const modal = document.getElementById('desk-member-confirmation');
  const title = document.getElementById('desk-member-title');
  const explanation = document.getElementById('desk-member-explanation');
  const removalExplanation = explanation.textContent;
  const selected = document.getElementById('desk-member-selected');
  const cancel = document.getElementById('desk-member-cancel');
  const confirm = document.getElementById('desk-member-confirm');
  const status = document.getElementById('desk-members-status');
  const reload = document.getElementById('desk-members-reload');
  let csrf = list.dataset.csrf;
  let roleCsrf = list.dataset.roleCsrf;
  const denialHash = list.dataset.denial;
  delete list.dataset.csrf;
  delete list.dataset.roleCsrf;
  delete list.dataset.denial;
  const grants = new Map();
  let opener;
  let flight;
  let departed = false;
  for (const button of list.querySelectorAll('button[data-member],button[data-member-role]')) {
    const changingRole = button.hasAttribute('data-member-role');
    const body = decodeURIComponent(changingRole ? button.dataset.memberRole : button.dataset.member);
    const role = changingRole ? JSON.parse(body).role : undefined;
    grants.set(button, { body, role });
    delete button.dataset.member;
    delete button.dataset.memberRole;
    button.addEventListener('click', () => {
      if (!grants.has(button) || flight || departed) return;
      opener = button;
      selected.textContent = button.closest('li').querySelector('.desk-member-identity').textContent;
      title.textContent = changingRole ? '更改 Desk 角色' : '移除 Desk 成员';
      explanation.textContent = changingRole
        ? (role === 'admin'
          ? '设为管理员后，此人通过团队资格核验即可管理 Desk 成员，也可重命名已获设置权限的空间。'
          : '设为成员后，此人将不能管理 Desk 成员或重命名空间。') +
          ' 不更改 Vercel 团队成员或 Board 权限，也不改变可进入的空间或审批人名单。'
        : removalExplanation;
      confirm.textContent = changingRole ? '确认更改' : '确认移除';
      modal.showModal();
      cancel.focus();
    });
    button.disabled = false;
  }
  function close(restore) {
    if (modal.open) modal.close();
    if (restore) opener?.focus();
    opener = undefined;
    selected.textContent = '';
  }
  function discard() {
    csrf = undefined;
    roleCsrf = undefined;
    for (const button of grants.keys()) button.remove();
    grants.clear();
    close(false);
  }
  function departMembers() {
    departed = true;
    flight?.abort();
    discard();
  }
  disposeCommand = departMembers;
  window.addEventListener('pagehide', departMembers, { once: true });
  cancel.addEventListener('click', () => close(true));
  modal.addEventListener('cancel', (event) => {
    event.preventDefault();
    close(true);
  });

  async function readWire(response, successKind) {
    const denial = response.status === 404;
    const limit = denial ? 16384 : 128;
    const type = denial ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8';
    if (response.redirected || response.headers.get('content-type') !== type || !response.body) throw Error();
    const reader = response.body.getReader();
    const bytes = new Uint8Array(limit);
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.length > limit) throw Error();
      bytes.set(value, size);
      size += value.length;
    }
    const body = bytes.subarray(0, size);
    if (denial) {
      const digest = await crypto.subtle.digest('SHA-256', body);
      const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      if (fingerprint === denialHash) return 'denied';
      throw Error();
    }
    const wire = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    for (const [kind, code] of [[successKind, 200], ['conflict', 409], ['blocked', 409], ['unavailable', 503], ['unknown', 503]]) {
      if (response.status === code && wire === JSON.stringify({ kind, complete: 'desk-members:v1' }) + '\n') return kind;
    }
    throw Error();
  }

  confirm.addEventListener('click', async () => {
    const grant = grants.get(opener);
    if (!grant || flight || departed) return;
    const { body, role } = grant;
    const changingRole = role !== undefined;
    const token = changingRole ? roleCsrf : csrf;
    if (!token) return;
    const headers = { 'content-type': 'application/json', 'x-desk-csrf': token };
    discard();
    status.textContent = changingRole ? '正在更改角色…' : '正在移除…';
    const request = flight = new AbortController();
    const deadline = performance.now() + 12000;
    const timer = setTimeout(() => request.abort(), 12000);
    let kind = 'unknown';
    try {
      const result = await readWire(await fetch(changingRole ? '/members/set-role' : '/members/remove', {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        headers, body, signal: request.signal,
      }), changingRole ? 'role-changed' : 'removed');
      if (!request.signal.aborted && performance.now() < deadline) kind = result;
    } catch { /* Lost delivery cannot establish either effect or non-effect. */ }
    finally { clearTimeout(timer); request.abort(); flight = undefined; }
    if (departed) return;
    if (kind === 'denied') {
      cloak();
      protectedShell.replaceChildren();
      const notice = document.getElementById('desk-members-denied');
      notice.hidden = false;
      notice.querySelector('h1').focus();
      return;
    }
    status.textContent = {
      removed: '已移除。请重新读取成员名单。',
      'role-changed': '已更改 Desk 角色。请重新读取成员名单。',
      conflict: '成员名单已变化，请重新读取后确认。',
      blocked: changingRole ? '不能执行此次角色更改。请重新读取成员名单。' : '不能移除自己；Desk 名单须保留一个管理员角色。',
      unavailable: '暂时无法更改成员名单。请重新读取后再试。',
      unknown: '尚不能确认结果，请重新读取成员名单；不要重复提交。',
    }[kind];
    reload.hidden = false;
    reload.focus();
  });
}
`;
const membersCsp = csp.replace('script-src ', `connect-src 'self'; script-src ${hash(membersScript)} `);
type MemberGrant = { target: SubjectId; context: string };

export function membersPage(rows: readonly { identity: SubjectId; role: MembershipRole;
  grants?: { remove: MemberGrant; setRole: MemberGrant & { role: MembershipRole } } }[], csrf: string, roleCsrf: string): DeskPage {
  const quoted = (value: string) => JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    c => Array.from({ length: c.length }, (_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));
  const encoded = (grant: MemberGrant) => text(encodeURIComponent(JSON.stringify(grant)));
  return { title: 'Desk 管理', protected: true, members: true, spaces: [], body: `
<header class="stack"><h1 tabindex="-1">成员与角色</h1><p>本地验证：名单更改仅在当前运行期间有效，重启不保留。</p>
<p>Desk 没有独立的当前数据来源来确认 Vercel 团队角色或最近活动。</p></header>
<nav aria-label="成员管理"><a class="back" data-read href="/members/invitations">管理 Desk 邀请</a><a class="back" data-read href="/members/space-access">空间访问与审批人</a><a class="back" data-read href="/account/notifications">我的通知偏好</a></nav>
<ul class="panel checks" id="desk-members" data-csrf="${text(csrf)}" data-role-csrf="${text(roleCsrf)}" data-denial="${fixedDenial}">
${rows.map(({ identity, role, grants }) => `<li><div class="desk-member-identity invite-command">签发者 <code>${text(quoted(identity.issuer))}</code> · 标识 <code>${text(quoted(identity.subject))}</code></div>
<p>Desk 角色：${role === 'admin' ? '管理员' : '成员'}</p>
<p>Vercel 团队角色：未确认</p><p>最近活动：未确认</p>${grants ? `<div class="examples">
<button type="button" disabled data-member-role="${encoded(grants.setRole)}">${grants.setRole.role === 'admin' ? '设为管理员' : '设为成员'}</button>
<button type="button" disabled data-member="${encoded(grants.remove)}">移除</button></div>` : ''}</li>`).join('\n')}
</ul>
<dialog class="panel" id="desk-member-confirmation" aria-labelledby="desk-member-title">
<div class="stack"><h2 id="desk-member-title">移除 Desk 成员</h2><p><code class="invite-command" id="desk-member-selected"></code></p>
<p id="desk-member-explanation">仅移除此 Desk 的访问，不更改 Vercel 团队成员或 Board 权限。此人的后续 Desk 访问和操作将被拒绝；已查看的内容和已发送的操作不会撤回。</p>
<div class="examples"><button type="button" id="desk-member-cancel">取消</button>
<button type="button" id="desk-member-confirm">确认移除</button></div></div></dialog>
<p id="desk-members-status" role="status" aria-live="polite"></p>
<a id="desk-members-reload" class="back" data-read href="/members" hidden>重新读取成员名单</a>` };
}

const readFailures = { stale: statusCopy.stale, throttled: statusCopy.throttled, unavailable: statusCopy.unavailable };

function homeStatus(state: HomeEnvelope['state']) {
  const [title, detail] = state === 'ready' ? ['', '本页定期读取本地 Board；内容是上次读取时的观察。'] : readFailures[state];
  return `<section class="panel home-status stack" id="home-status">
<div role="status" aria-live="polite"><strong id="home-state">${title}</strong><p id="home-explanation">${detail}</p></div>
<p id="home-pending" hidden>正在读取本地 Board…</p>
<p class="meta" id="home-last">尚未完成读取</p>
<div class="home-actions"${state === 'ready' ? ' hidden' : ''}><button type="button" id="home-retry">重试读取</button>
<a class="retry" data-read href="">重新加载页面</a></div></section>`;
}

export function homeStatusPage(selection: HomeSelection, state: keyof typeof readFailures, context: string, retryAfter?: number,
  homeCommands = false): DeskPage {
  return { title: readFailures[state][0], body: '', homeCommands, home: { state, context, url: homePath(selection),
    ...(retryAfter !== undefined && { retryAfter }) } };
}

const homeScript = `
document.addEventListener('DOMContentLoaded', () => {
  const record = ${JSON.stringify(homeRecord).replace('<', '\\u003c')};
  const suffix = new TextEncoder().encode('\\n' + record);
  function complete(doc) {
    const end = doc.body.lastChild;
    return end?.matches?.('hr[hidden]#desk-home-complete-v1') &&
      doc.querySelectorAll('#desk-home-complete-v1').length === 1;
  }
  if (!complete(document)) return;
  const readyCopy = '本页定期读取本地 Board；内容是上次读取时的观察。';
  const failures = ${JSON.stringify(readFailures)};
  const fixedHeaders = ${JSON.stringify({ ...deskHtmlHeaders, 'content-security-policy': csp })};
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const nav = document.getElementById('home-nav');
  const trial = document.getElementById('home-trial');
  const stateLabel = document.getElementById('home-state');
  const explanation = document.getElementById('home-explanation');
  const pending = document.getElementById('home-pending');
  const last = document.getElementById('home-last');
  const actions = home.querySelector('.home-actions');
  const initial = envelope(document);
  const initialRegions = initial && projection(document, initial.state);
  if (!initialRegions) return;
  let context = initial.context;
  let url = initial.url;
  let lastSuccess;
  let failuresSeen = 0;
  let providerNotBefore = 0;
  let nextAttemptAt;
  let timer;
  let owner;
  let disposed = false;

  function readUrl(value) {
    if (!value || (value !== '/' && !value.startsWith('/?'))) return;
    const parsed = new URL(value, location.origin);
    if (parsed.origin === location.origin && parsed.pathname === '/' && !parsed.hash &&
        parsed.pathname + parsed.search === value) return parsed;
  }
  function envelope(doc) {
    if (doc.querySelectorAll('#home-surface').length !== 1) return;
    const data = doc.getElementById('home-surface').dataset;
    const target = readUrl(data?.url);
    if (!target || !/^[a-f0-9]{64}$/.test(data.context) ||
        (data.state !== 'ready' && !Object.hasOwn(failures, data.state))) return;
    return { state: data.state, context: data.context, url: target.href };
  }
  function owned(doc, parent, selector) {
    const nodes = doc.querySelectorAll(selector);
    if (nodes.length === 1 && nodes[0].parentElement === parent) return nodes[0];
  }
  function projection(doc, state) {
    const surface = owned(doc, doc.body, 'div#home-surface');
    const shell = surface?.querySelector(':scope > div.shell');
    if (!shell || surface.children.length !== 2) return;
    const main = owned(doc, shell, '#main');
    const navigation = owned(doc, shell, '#home-nav');
    const results = main && owned(doc, main, '#content');
    const draft = main && owned(doc, main, '#home-trial');
    if (!main?.matches('main') || !navigation?.matches('div') ||
        !results?.matches('div.content') || !draft?.matches('div') || shell.children.length !== 2) return;
    const [loadingRegion, statusRegion, resultsRegion, trialRegion] = main.childNodes;
    if (main.childNodes.length !== 4 ||
        loadingRegion !== owned(doc, main, '#loading') || !loadingRegion.matches('div') ||
        statusRegion !== owned(doc, main, '#home-status') || !statusRegion.matches('section') ||
        resultsRegion !== results || trialRegion !== draft || surface.querySelector('script')) return;
    const candidate = homeCommand?.candidate(doc, draft);
    if (candidate === null) return;
    const drafts = doc.querySelectorAll('#draft');
    let readTrial = draft;
    if (!homeCommand) {
      const bootstrap = owned(doc, doc.body, '[data-desk-command]');
      if (doc.querySelector('[data-desk-command]') &&
          (!bootstrap?.matches('script[data-desk-command="v1"]') || bootstrap.attributes.length !== 1)) return;
      if (state === 'ready' && bootstrap && draft.childNodes.length === 1 &&
          draft.firstElementChild?.matches('form#desk-create[hidden][inert]')) {
        // A read-only document keeps its CSP. Adopt only the read regions, never this form or bootstrap.
        if (Array.from(doc.querySelectorAll(${JSON.stringify(commandOnly)} + ',#draft'))
            .some((element) => !draft.contains(element) || element === draft)) return;
        readTrial = null;
      } else if (doc.querySelector(${JSON.stringify(commandOnly)})) return;
    }
    if (state !== 'ready') {
      if (drafts.length === 0 && [navigation, results, draft].every((region) => !region.hasChildNodes())) return {};
      return;
    }
    if (!navigation.firstElementChild?.matches('nav.nav') || navigation.children.length !== 1) return;
    const [header, inbox, panel, board] = results.children;
    if (results.children.length !== 4 || !header?.matches('header') ||
        !inbox.matches('section.inbox[aria-labelledby="inbox-title"]') ||
        !board.matches('section[aria-labelledby="board-title"]') ||
        !owned(doc, inbox, '#inbox-title')?.matches('h2') ||
        !owned(doc, board, '#board-title')?.matches('h2') ||
        !panel.matches('div.panel') || panel.children.length !== 2) return;
    const filters = owned(doc, panel, '#home-filters');
    const modes = panel.lastElementChild;
    if (filters !== panel.firstElementChild || !filters.matches('div.filters[data-view="board"], div.filters[data-view="list"]') ||
        !modes.matches('div.modes') || panel.querySelectorAll('.modes').length !== 1 ||
        modes.children.length !== 2 || !Array.from(modes.children).every((link) => link.matches('a[data-read][href]'))) return;
    if (filters.children.length !== 4 || !['space', 'assistant', 'state', 'mine'].every((name, i) => {
      const label = filters.children[i];
      return label.matches('label') && label.children.length === 1 &&
        label.firstElementChild.matches(i === 3 ? 'input[type="checkbox"][name="mine"]' : 'select[name="' + name + '"]');
    })) return;
    if (!candidate && readTrial?.hasChildNodes()) {
      const section = draft.firstElementChild;
      if (draft.children.length !== 1 || !section.matches('section') ||
          drafts.length !== 1 || drafts[0].parentElement !== section || !drafts[0].matches('textarea')) return;
    } else if (!candidate && readTrial && drafts.length !== 0) return;
    return { navigation, results, draft: readTrial, filters, modes, candidate };
  }
  function clearProjection() {
    nav.replaceChildren();
    content.replaceChildren();
  }
  function clearContext() {
    homeCommand?.clear();
    clearProjection();
    trial.replaceChildren();
    lastSuccess = undefined;
    last.textContent = '尚未完成读取';
    delete last.dataset.observedAt;
  }
  function setBusy(busy) {
    pending.hidden = !busy;
    if (busy) content.setAttribute('aria-busy', 'true');
    else content.removeAttribute('aria-busy');
  }
  function show(state) {
    const [title, detail] = state === 'ready' ? ['', readyCopy] : failures[state];
    if (stateLabel.textContent !== title) stateLabel.textContent = title;
    const copy = state === 'ready' ? detail : detail + ' 到达等待时间后自动重试。';
    if (explanation.textContent !== copy) explanation.textContent = copy;
    actions.hidden = state === 'ready';
    home.dataset.state = state;
    setBusy(false);
  }
  function applied() {
    lastSuccess = new Date();
    last.dataset.observedAt = lastSuccess.toISOString();
    last.textContent = '上次成功读取：' + lastSuccess.toLocaleTimeString();
    failuresSeen = 0;
    providerNotBefore = 0;
    nextAttemptAt = performance.now() + 2000;
    show('ready');
  }
  function failed(state, retryAfter, now = performance.now()) {
    clearProjection();
    homeCommand?.withdraw();
    if (retryAfter !== null && /^[0-9]{1,6}$/.test(retryAfter)) {
      providerNotBefore = Math.max(providerNotBefore, now + Number(retryAfter) * 1000);
    }
    nextAttemptAt = Math.max(now + [1000, 2000, 4000, 8000, 16000, 30000][Math.min(failuresSeen++, 5)], providerNotBefore);
    show(state);
  }
  function arm(at) {
    clearTimeout(timer);
    timer = setTimeout(wake, Math.ceil(Math.max(0, at - performance.now())));
  }
  function expire(attempt) {
    attempt.expired = true;
    attempt.abort.abort();
    failed('unavailable', null);
    arm(nextAttemptAt);
  }
  function wake() {
    if (disposed) return;
    const now = performance.now();
    if (owner && !owner.expired) {
      if (now >= owner.deadline) expire(owner);
      else arm(owner.deadline);
      return;
    }
    if (now < nextAttemptAt) { arm(nextAttemptAt); return; }
    clearTimeout(timer);
    if (!owner) void refresh(now);
  }
  function current(attempt) {
    if (disposed || owner !== attempt || attempt.expired) return false;
    if (performance.now() < attempt.deadline) return true;
    expire(attempt);
    return false;
  }
  function replaceRegion(old, next) {
    if (!old.isEqualNode(next)) old.replaceChildren(...next.childNodes);
  }
  function replaceContent({ results, filters: updated, modes }) {
    // Preserve equal regions and controls; changed but surviving controls keep native focus.
    const focused = document.activeElement;
    const control = content.contains(focused) && focused.closest('select[name], input[name], .modes a');
    const key = control && (control.name || control.textContent);
    // The live busy attribute is not part of the projection.
    const regions = [...results.children];
    for (let i = 0; i < regions.length; i++) {
      const incoming = regions[i];
      const old = content.children[i];
      if (!old) { content.append(incoming); continue; }
      if (old.isEqualNode(incoming)) continue;
      if (i === 2) {
        const [filters, oldModes] = old.children;
        filters.dataset.view = updated.dataset.view;
        const controls = [...updated.children];
        for (let index = 0; index < controls.length; index++) {
          if (!filters.children[index].isEqualNode(controls[index])) filters.children[index].replaceWith(controls[index]);
        }
        replaceRegion(oldModes, modes);
      } else old.replaceWith(incoming);
    }
    while (content.children.length > regions.length) content.lastElementChild.remove();
    if (key && !control.isConnected) {
      Array.from(content.querySelectorAll('select[name], input[name], .modes a'))
        .find((node) => (node.name || node.textContent) === key)?.focus({ preventScroll: true });
    }
  }
  function applyReady(doc, next, regions) {
    const replacing = context !== next.context || homeCommand?.replace(regions.candidate);
    if (replacing) {
      cloak();
      clearContext();
    }
    history.replaceState(history.state, '', next.url);
    context = next.context;
    home.dataset.context = context;
    url = next.url;
    replaceRegion(nav, regions.navigation);
    replaceContent(regions);
    if (regions.candidate) homeCommand.present(regions.candidate, trial);
    else if (regions.draft && !trial.firstElementChild) replaceRegion(trial, regions.draft);
    document.title = doc.title;
    applied();
    home.hidden = home.inert = false;
  }
  async function refresh(now) {
    const attempt = { abort: new AbortController(), deadline: now + 10000, expired: false };
    owner = attempt;
    arm(attempt.deadline);
    setBusy(true);
    try {
      const response = await fetch(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: attempt.abort.signal });
      if (!current(attempt)) return;
      const bytes = await response.arrayBuffer();
      if (!current(attempt)) return;
      if (response.url !== url || response.redirected) throw new Error('Unexpected response URL');
      if (response.status === 404 && Object.entries(fixedHeaders).every(([key, value]) => response.headers.get(key) === value)) {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        if (!current(attempt)) return;
        if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== home.dataset.denial) throw new Error('Unconfirmed denial');
        const denied = new DOMParser().parseFromString(decoder.decode(bytes), 'text/html');
        if (!current(attempt)) return;
        disposeHome();
        disposeCommand?.();
        clearContext();
        document.title = denied.title;
        home.replaceWith(...denied.body.querySelectorAll(':scope > a, :scope > div'));
        context = url = undefined;
        delete home.dataset.context;
        return;
      }
      if (response.headers.get('content-type') !== fixedHeaders['content-type']) throw new Error('Unexpected response type');
      const raw = new Uint8Array(bytes);
      if (raw.length < suffix.length || !suffix.every((byte, i) => raw[raw.length - suffix.length + i] === byte)) throw new Error('Incomplete Home');
      const html = decoder.decode(bytes);
      if (html.indexOf(record) !== html.length - record.length) throw new Error('Invalid Home record');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (!complete(doc)) throw new Error('Invalid terminal record');
      const next = envelope(doc);
      const expected = new URL(url);
      // A ready response may resolve the accepted assistant predicate to the canonical no-match value.
      if (next?.state === 'ready' && expected.searchParams.has('assistant') &&
          new URL(next.url).searchParams.get('assistant') === '~none') {
        expected.search = expected.search.replace(/([?&]assistant=)[^&]+/, '$1~none');
      }
      if (!next || next.url !== expected.href ||
          response.status !== (next.state === 'ready' ? 200 : next.state === 'throttled' ? 429 : 503)) throw new Error('Invalid Home envelope');
      const regions = projection(doc, next.state);
      if (!regions) throw new Error('Invalid Home projection');
      if (!current(attempt)) return;
      if (next.state === 'ready') applyReady(doc, next, regions);
      else {
        if (next.context !== context) {
          cloak();
          clearContext();
        }
        context = next.context;
        home.dataset.context = context;
        failed(next.state, response.status === 429 ? response.headers.get('retry-after') : null);
        document.title = doc.title;
        home.hidden = home.inert = false;
      }
    } catch {
      if (current(attempt)) failed('unavailable', null);
    } finally {
      if (owner === attempt) {
        owner = undefined;
        if (!disposed) wake();
      }
    }
  }
  disposeHome = () => {
    if (disposed) return;
    cloak();
    disposed = true;
    clearTimeout(timer);
    owner?.abort.abort();
    window.removeEventListener('online', wake);
  };
  window.addEventListener('pagehide', disposeHome, { once: true });
  window.addEventListener('online', wake);
  document.getElementById('home-retry').addEventListener('click', wake);
  if (initial.state === 'ready') {
    history.replaceState(history.state, '', url);
    if (initialRegions.candidate) addEventListener('pageshow', (event) => {
      if (event.isTrusted && !event.persisted && !disposed) homeCommand.present(initialRegions.candidate, trial);
    }, { once: true });
    applied();
  } else {
    failed(initial.state, home.dataset.retryAfter ?? null);
  }
  wake();
}, { once: true });
`;
const homeCsp = csp.replace('script-src ', `connect-src 'self'; script-src ${hash(homeScript)} `);
const createCsp = homeCsp.replace('script-src ', `script-src ${hash(commandScript)} `);

type Summary = { id: string; spaceId: string; claimed: boolean; blockedReason: string | undefined; requeue: boolean };
const requeueCopy: Record<ObservedRequeue, string> = {
  ready: '上次接单租约已到期，已重新排队。',
  reclaimed: '上次接单租约已到期；本次读取已再次接单。',
};
type SpaceConnections = Readonly<{
  setupLink: boolean;
  connectionsLink: boolean;
  mappedAudience: ConnectGuideView['mappedAudience'];
}>;

function assistant(card: RequestCard, claimed: boolean | undefined) {
  return card.assistant?.name ?? (claimed ? '已接单，助手名称未确认' : '没有当前接单者');
}

function renderCard(card: RequestCard, summary: Summary | undefined, inbox = false) {
  const reason = inbox ? summary?.blockedReason : undefined;
  return `<article class="card ${card.status.lane ?? ''}"><a data-read href="${detailPath(card)}">${text(card.title)}</a>
<p class="meta">${text(card.space.title)} · ${text(assistant(card, summary?.claimed))}</p>
<p><span class="chip">${card.status.label}</span></p>
${!inbox && card.sourceStatus === 'ready' && card.status.lane === 'queue' &&
  summary?.spaceId === card.space.id && summary.requeue ? `<p class="meta">${requeueCopy.ready}</p>` : ''}
${reason ? `<p class="copy">${text(reason)}</p>` : ''}
${!inbox && card.latestProgress ? `<p>${text(card.latestProgress.text)}</p>` : ''}
${!inbox && card.dependency ? `<p class="meta">排在「${text(card.dependency.title)}」之后</p>` : ''}</article>`;
}

export const homeStates = [
  ['open', '未结束'], ['waiting', '等待依赖'], ['ready', '待接单'], ['claimed', '已接单'], ['blocked', '等人'],
  ['completed', '已完成'], ['failed', '失败'], ['canceled', '已取消'], ['unknown', '未知状态'],
] as const satisfies readonly [NonNullable<RequestFilters['state']>, string][];

export type HomeSelection = RequestFilters & { readonly view: 'board' | 'list' };
type HomeBoard = {
  selection: HomeSelection;
  assistants: ReadonlyMap<string, string>;
  inbox: RequestBoardView['inbox'];
  filtered: boolean;
  ids: readonly string[];
};

function homePath({ view, spaceId, assistantId, state, mine }: HomeSelection) {
  const query = [
    view === 'list' && 'view=list',
    spaceId && `space=${encodeURIComponent(spaceId)}`,
    assistantId && `assistant=${encodeURIComponent(assistantId)}`,
    state && `state=${encodeURIComponent(state)}`,
    mine && 'mine=1',
  ].filter(Boolean).join('&');
  return query ? `/?${query}` : '/';
}

function homeControls({ selection, assistants }: HomeBoard, spaces: readonly ApprovedBoardSpace[]) {
  const { view, spaceId, assistantId, state, mine } = selection;
  function dropdown(name: string, label: string, selected: string | undefined, options: Iterable<readonly [string, string]>) {
    let html = `<label>${label}<select name="${name}"><option value="">全部</option>`;
    for (const [value, title] of options) {
      html += `<option value="${text(value)}"${value === selected ? ' selected' : ''}>${text(title)}</option>`;
    }
    return `${html}</select></label>`;
  }
  return `<div class="panel stack">
<div id="home-filters" class="filters" data-view="${view}">
${dropdown('space', '空间', spaceId, spaces.map(({ id, title }) => [id, title]))}
${dropdown('assistant', '助手', assistantId, assistantId === '~none' ? [...assistants, ['~none', '无匹配助手']] : assistants)}
${dropdown('state', '状态', state, homeStates)}
<label class="mine"><input type="checkbox" name="mine" value="1"${mine ? ' checked' : ''}>我提的</label>
</div><div class="modes">${(['board', 'list'] as const).map((mode) =>
    `<a data-read href="${text(homePath({ ...selection, view: mode }))}"${view === mode ? ' aria-current="page"' : ''}>${mode === 'board' ? '看板' : '列表'}</a>`).join('')}</div></div>`;
}

export function boardPage(spaces: readonly ApprovedBoardSpace[], board: RequestBoardView,
  summaries: readonly Summary[], selected: ApprovedBoardSpace | undefined, connections?: SpaceConnections,
  home?: HomeBoard & { context: string; create?: CreateForm | undefined; membersEntry?: boolean }, assistantEntry = false, settingsEntry = false,
  environmentEntry = false, myAccess?: string, emptyCreateEntry = false): DeskPage {
  const title = selected?.title ?? '首页';
  const byId = new Map(summaries.map((row) => [row.id, row]));
  const card = (item: RequestCard) => renderCard(item, byId.get(item.id));
  const empty = home?.filtered ? '<h3>没有符合筛选条件的请求</h3><p>可以调整筛选条件。</p>' :
    selected ? `<h2>这个空间还没有请求</h2><p>这个空间目前没有可见请求。</p>${!home && emptyCreateEntry
      ? `<p>在首页的“创建空间”中选择“${text(selected.title)}（${text(selected.id)}）”，再填写并提交请求。跳转不会自动选择空间或发送请求。</p>
<a class="back" data-read href="/">去首页发一个请求</a>` : ''}` :
    '<h2>还没有请求</h2>';
  const trial = home?.create ? createForm(home.create) : home && board.isBoardEmpty && !home.filtered ? `<section class="panel stack">
<p>可以试写草稿；这个页面不会发送请求。</p>
<label for="draft">请求草稿（仅在此页）</label><textarea id="draft" rows="3"></textarea>
<div class="examples"><button type="button" data-example>登录页在手机上按钮被遮住了</button>
<button type="button" data-example>导出 CSV 时中文乱码</button></div></section>` : undefined;
  const inbox = home?.inbox ?? board.inbox;
  const list = home?.selection.view === 'list';
  let results: string;
  if (board.isBoardEmpty) {
    results = `<div class="panel stack">${empty}</div>`;
  } else if (list) {
    const cards = new Map<string, RequestCard>();
    for (const lane of board.lanes) for (const item of lane.cards) cards.set(item.id, item);
    for (const item of board.unclassified) cards.set(item.id, item);
    results = home.ids.map((id) => card(cards.get(id)!)).join('');
  } else {
    results = `<div class="lanes">${board.lanes.map((lane) =>
      `<section class="lane stack ${lane.id}"><h3>${lane.label} <span class="count">${lane.count}</span></h3>${lane.cards.map(card).join('')}</section>`).join('')}</div>
${board.unclassified.length ? `<section class="stack"><h3>未知状态 <span class="count">${board.unclassified.length}</span></h3>${board.unclassified.map(card).join('')}</section>` : ''}`;
  }
  const protect = selected !== undefined;
  return { title: protect ? '空间看板' : title, protected: protect, spaces, active: selected ? spacePath(selected.id) : '/',
    ...(home && { home: { state: 'ready', context: home.context, url: homePath(home.selection) }, homeCommands: !!home.create }),
    ...(trial && { trial }), body: `
<header class="stack"><h1 tabindex="-1">${text(title)}</h1><p class="meta">${selected ? '空间看板' : '请求看板与待处理事项'} · 助手在线状态未知</p>${home?.membersEntry ? '<div><a class="back" data-read href="/members">成员与角色</a></div>' : ''}</header>
${selected && settingsEntry ? `<a class="back" data-read href="${settingsPath(selected.id)}">空间设置</a>\n` : ''}${selected && connections ? spaceConnections(selected, connections) : ''}
${selected && assistantEntry ? `<a class="back" data-read href="${spacePath(selected.id)}/assistants">空间助手观察</a>` : ''}
${selected && environmentEntry ? `<a class="back" data-read href="${environmentPath(selected.id)}">环境自检（本地）</a>` : ''}
${selected && myAccess ? myAccess : ''}
${selected ? '' : `<section class="inbox stack" aria-labelledby="inbox-title"><h2 class="heading" id="inbox-title">等你处理 <span class="count">${inbox.count}</span></h2>
${inbox.count === 0 ? '<p class="meta">没有等你的事。</p>' : `<p class="meta">以下是可见的等待事项，可打开查看记录。</p>
${inbox.cards.map((item) => renderCard(item, byId.get(item.id), true)).join('')}`}</section>`}
${home ? homeControls(home, spaces) : ''}
<section class="stack" aria-labelledby="board-title"><h2 class="heading" id="board-title">${list ? '列表' : '看板'} <span class="count">${board.total}</span></h2>
${results}</section>` };
}

const entryLabels: Record<TimelineEntry['kind'], string> = {
  requirement: '需求', plan: '计划', progress: '进度', result: '结果', reply: '回复', 'work-note': '工作笔记',
};
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const preciseTimeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });

export const environmentPermissions = [['read', '读取'], ['post', '发言'], ['label', '加标签'], ['manage', '管理']] as const;

export type EnvironmentWriter = Readonly<{
  name: string; actor: string; principal: string; profile: string | null; permissions: readonly boolean[];
}>;

export function environmentPage(space: ApprovedBoardSpace, readAt: number, checkedAt: number, writer?: EnvironmentWriter): DeskPage {
  const title = '环境自检（本地）';
  const stamp = (at: number) => {
    const date = new Date(at);
    return Number.isFinite(date.getTime()) ? `<time datetime="${date.toISOString()}">${preciseTimeFormat.format(date)} UTC</time>` : '时间未确认';
  };
  const missing = environmentPermissions.flatMap(([key], index) =>
    (key === 'post' || key === 'label') && writer?.permissions[index] === false ? [key] : []);
  return { title, protected: true, body: `
<header class="stack"><h1 tabindex="-1">${title}</h1><p class="meta">本地观察 · 仅此空间；不是团队部署检查</p>
<p><strong>${text(space.title)}</strong> · <code>${text(space.id)}</code></p></header>
<nav class="connect-nav" aria-label="自检导航">
<a class="back" data-read href="${spacePath(space.id)}">返回此空间</a>
<a class="back" data-read href="/">回到首页</a>
<a class="retry" data-read href="${environmentPath(space.id)}">重新读取</a></nav>
<section class="panel stack" aria-labelledby="environment-read"><h2 id="environment-read">读取观察</h2>
<p>已完成此空间的 Board 读取 · ${stamp(readAt)}</p>
<p>当前登录身份通过了 Desk 管理员和此空间的读取检查；这不代表下面的 Board 写入身份。</p>
<p class="meta">空列表不证明空间存在；读取错误本身也不说明权限或空间是否存在。</p></section>
<section class="panel stack" aria-labelledby="environment-writer"><h2 id="environment-writer">注册的本地写入身份</h2>
<p>${writer ? text(writer.name) : '写入身份未确认'} · 检查时间 ${stamp(checkedAt)}</p>
<dl class="agent-facts">${environmentPermissions.map(([key, label], index) => {
    const can = writer?.permissions[index];
    return `<div data-permission="${key}"><dt>${label}</dt><dd>${can === undefined ? '未确认' : can ? '本次报告允许' : '本次报告不允许'}</dd></div>`;
  }).join('')}</dl>
<p class="meta">权限报告与读取结果是独立的观察，不保证后续操作。发言不等于创建成功；回复还需读取，加标签需标签权限，管理不等于所有权，也不验证审批或恢复执行的安全性。</p>
<details class="agent-tech"><summary>技术详情</summary>
${writer ? `<dl><div><dt>主体（principal）</dt><dd>${text(writer.principal)}</dd></div>
<div><dt>操作者（actor）</dt><dd>${text(writer.actor)}</dd></div>
<div><dt>档案（profile）</dt><dd>${writer.profile === null ? '未设置' : text(writer.profile)}</dd></div></dl>` : ''}
<p>SDK：<code>me()</code>，在 <code>${text(space.id)}</code> 上计算 <code>read / post / label / manage</code>。</p></details></section>
${missing.length ? `<section class="panel stack" aria-labelledby="environment-handoff"><h2 id="environment-handoff">交给部署维护者</h2>
<p>本次报告未说明缺少权限的原因；此页不会修改权限。</p>
<p class="invite-command">请把这条请求发给此 Desk 的部署维护者：请在此 Desk 注册的本地写入句柄配置中，仅为空间 ${text(space.id)} ${writer?.permissions[0] ? '保留现有读取并补上' : '补上'} ${missing.join('、')}。配置更新后，返回此页重新读取。</p></section>` : ''}
<section class="panel stack" aria-labelledby="environment-unverified"><h2 id="environment-unverified">本次未验证</h2>
<ul class="checks"><li>未验证事件监听或端到端延迟</li><li>未在此检查中验证在线状态（助手）</li>
<li>未验证托管安装、团队、连接或所有者同意</li></ul></section>` };
}

type MappedAudience = NonNullable<ConnectGuideView['mappedAudience']>;
type Candidate = NonNullable<ConnectGuideView['setup']>['candidates'][number];
type Bound = NonNullable<ConnectGuideView['bound']>;

function observed({ sourceClass, observedAt }: { sourceClass: string; observedAt: number },
  { precise = false, validUntil }: { precise?: boolean; validUntil?: number } = {}) {
  const format = precise ? preciseTimeFormat : timeFormat;
  function stamp(instant: number) {
    const date = new Date(instant);
    return Number.isFinite(date.getTime())
      ? `<time datetime="${date.toISOString()}">${format.format(date)} UTC</time>` : `${instant} ms UTC`;
  }
  return `<p class="meta">观察来源：${text(sourceClass)} · ${stamp(observedAt)}</p>${
    validUntil === undefined ? '' : `<p class="meta">有效期至：${stamp(validUntil)}</p>`}`;
}

function audienceInfo({ audience, warning }: Pick<Candidate, 'audience' | 'warning'>) {
  return `<p><strong>${text(audience.countText)}</strong>${audience.state === 'current'
    ? ` · ${text(audience.visibilityText)} · ${text(audience.sharedText)} · ${text(audience.externalText)}` : ''}</p>
${audience.state === 'current' ? observed(audience.observation) : ''}
<p class="connect-warning">${text(warning)}</p>`;
}

function mappedInfo(view: MappedAudience) {
  return view.state === 'no-current-binding' ? `<p>${text(view.text)}</p>` :
    `<p>当前频道：<strong>${text(view.channelName)}</strong></p>${audienceInfo(view)}`;
}

function spaceConnections(space: ApprovedBoardSpace, { setupLink, connectionsLink, mappedAudience }: SpaceConnections) {
  if (!setupLink && !connectionsLink && !mappedAudience) return '';
  const path = spacePath(space.id);
  return `<nav class="connect-nav" aria-label="空间连接">
${setupLink ? `<a class="back" data-read href="${path}/setup/slack">连接 Slack</a>` : ''}
${connectionsLink ? `<a class="back" data-read href="${path}/connections/slack">Slack 连接</a>` : ''}
${mappedAudience ? `<a class="back" id="sharing-opener" data-read href="${path}/sharing">分享与同步范围</a>` : ''}
</nav>
${mappedAudience ? `<section class="panel stack" aria-labelledby="connected-audience">
<h2 id="connected-audience">连接</h2>${mappedInfo(mappedAudience)}</section>` : ''}`;
}

function checkList(checks: Bound['checks']) {
  return `<ol class="checks">${checks.map(row =>
    `<li><strong>${text(row.title)}</strong> · ${text(row.label)}${'observation' in row ? observed(row.observation) : ''}</li>`,
  ).join('')}</ol>`;
}

function incidentInfo(incident: NonNullable<Bound['incident']>) {
  return `<section class="panel stack${incident.state === 'resolved' ? '' : ' hold'}" ${
    incident.state === 'resolved' ? '' : 'role="alert"'}><p><strong>${text(incident.text)}</strong></p>${
    observed(incident.state === 'resolved' ? incident.observation : incident.lastConfirmed)}</section>`;
}

export function setupPage(spaces: readonly ApprovedBoardSpace[], space: ApprovedBoardSpace,
  setup: NonNullable<ConnectGuideView['setup']>): DeskPage {
  const title = '连接 Slack';
  const path = spacePath(space.id);
  return { title, spaces, body: `<a class="back" data-read href="${path}">返回空间</a>
<header class="stack"><h1>${title}</h1><p>对应空间：${text(space.title)}</p></header>
<section class="panel stack"><h2>${text(setup.headline)}</h2>${checkList(setup.checks)}</section>
${setup.incident ? incidentInfo(setup.incident) : ''}
<section class="stack"><h2>候选频道</h2>${setup.candidates.map(candidate => `<article class="panel stack">
<h3>${text(candidate.channelName)}</h3>${audienceInfo(candidate)}
${candidate.hint ? `<p>${text(candidate.hint)}</p>` : ''}
${candidate.guidance ? `<p>${text(candidate.guidance)}</p>` : ''}</article>`).join('') ||
    '<p>暂无可确认的候选频道。</p>'}</section>` };
}

export function connectionsPage(spaces: readonly ApprovedBoardSpace[], space: ApprovedBoardSpace, bound: Bound): DeskPage {
  const title = 'Slack 连接';
  const path = spacePath(space.id);
  return { title, spaces, body: `<a class="back" data-read href="${path}">返回空间</a>
<header class="stack"><h1>${title}</h1><p>对应空间：${text(space.title)}</p><p>当前频道：<strong>${text(bound.channelName)}</strong></p></header>
${bound.incident ? incidentInfo(bound.incident) : ''}
${bound.repair ? `<section class="panel stack"><h2>邀请应用</h2><p>${text(bound.repair.text)}</p>
<code class="invite-command" id="invite-command">${text(bound.repair.command)}</code>
<div><button type="button" id="invite-copy">复制邀请命令</button></div><p id="copy-notice" role="status"></p></section>` : ''}
<section class="panel stack"><h2>连接观察</h2>${checkList(bound.checks)}
<a class="back" data-read href="${path}/connections/slack">重新读取观察</a></section>` };
}

export function sharingPage(spaces: readonly ApprovedBoardSpace[], space: ApprovedBoardSpace, audience: MappedAudience): DeskPage {
  const title = '分享与同步范围';
  const path = spacePath(space.id);
  return { title, spaces, body: `<header class="stack"><h1>${title}</h1><p>对应空间：${text(space.title)}</p>
<a class="back" data-read href="${path}">返回空间</a></header>
<dialog class="panel" id="sharing-dialog" aria-labelledby="sharing-title" data-return-to="${path}#desk-sharing-return">
<div class="stack"><h2 id="sharing-title">${title}</h2>${mappedInfo(audience)}
<div><button type="button" id="sharing-close">关闭</button></div></div></dialog>` };
}

type AgentPresence = ReturnType<typeof presentLocalAgentPresence>;
type AgentGuide = NonNullable<ReturnType<typeof presentLocalOwnAgentGuide>>;
type Technical = ReturnType<typeof presentLocalTechnicalDetails>;

function fact(label: string, value: string | null) {
  return `<div><dt class="meta">${label}</dt><dd class="copy">${value === null ? '未确认' : text(value)}</dd></div>`;
}

function agentTiming({ source, observedAt, validUntil }: Extract<AgentPresence['presence'], { observation: unknown }>['observation']) {
  return observed({ sourceClass: source, observedAt }, { precise: true, validUntil });
}

function agentIncidents(incidents: AgentPresence['incidents'] | undefined) {
  return (incidents ?? []).map(({ state, onset, lastConfirmed, resolution }) =>
    `<section class="panel stack${state === 'unresolved' ? ' hold" role="alert' : ''}"><h3>${state === 'unresolved' ?
      '离线事件尚未确认解除' : '历史离线事件已观察到解除'}</h3>
<p>起始观察</p>${agentTiming(onset)}<p>最近确认的离线观察</p>${agentTiming(lastConfirmed)}
${resolution ? `<p>解除观察</p>${agentTiming(resolution)}` : ''}</section>`).join('');
}

export function assistantsPage(spaces: readonly ApprovedBoardSpace[], space: ApprovedBoardSpace,
  rows: readonly { view: AgentPresence; guide: boolean }[]): DeskPage {
  const title = '空间助手观察';
  const body = rows.map(({ view, guide }) => {
    const { scope, presence, currentRequest } = view;
    const presenceLabel = { unknown: '在线状态未知', stale: '在线状态观察已过期',
      online: '在该时间观察到在线', offline: '在该时间观察到离线' }[presence.kind];
    const request = currentRequest.kind === 'observed' && requestPath(currentRequest.spaceId, currentRequest.rootId);
    return `<article class="panel stack"><h2>${text(view.actor ?? '助手观察')}</h2>
<dl class="agent-facts">${fact('观察到的归属', view.owner)}${fact('观察到的主体', view.principal)}${fact('观察到的本地配置档', view.profile)}</dl>
<section class="stack"><h3>作用域观察</h3><p>${text(scope.note)}</p>
${scope.spaces ? `<ul>${scope.spaces.map((id) => `<li><a data-read href="${spacePath(id)}">${text(id)}</a></li>`).join('')}</ul>` : ''}</section>
<section class="stack"><h3>在线状态观察</h3><p>${presenceLabel}</p>${'observation' in presence ? agentTiming(presence.observation) : ''}</section>
<section class="stack"><h3>当前请求</h3><p>${text(currentRequest.note)}</p>
${request ? `<a class="back" data-read href="${request}">查看观察到的请求</a>` : ''}
${request && guide ? `<a class="back" data-read href="${request}/connect-agent">连接自己的助手</a>` : ''}</section>
${agentIncidents(view.incidents)}</article>`;
  }).join('');
  return { title, spaces, protected: true, body: `<a class="back" data-read href="${spacePath(space.id)}">返回空间</a>
<header class="stack"><h1>${title}</h1><p>${text(space.title)} · local supplied observation · 按页读取，不实时更新</p></header>
${body || '<p>未提供可显示的助手观察；不代表此空间没有助手。</p>'}` };
}

export function agentGuidePage(spaces: readonly ApprovedBoardSpace[], space: ApprovedBoardSpace, rootId: string,
  { view, incidents }: { view: AgentGuide; incidents?: AgentPresence['incidents'] | undefined }): DeskPage {
  const title = '连接自己的助手';
  const { firstMessage } = view;
  return { title, spaces, protected: true, body: `<a class="back" data-read href="${requestPath(space.id, rootId)}">返回请求</a>
<header class="stack"><h1>${title}</h1><p>${text(space.title)} · 请求 ${text(rootId)} · 按页读取，不实时更新</p></header>
<section class="panel stack" aria-labelledby="agent-instruction-title"><h2 id="agent-instruction-title">本地只读说明</h2>
<p class="connect-warning">Desk 尚未建立到此 Board 的外部 CLI 连接。使用或转发前，必须独立确认接收者有权读取完整讨论串，且已获授权的客户端连接的是同一 Board；不能确认就停止。</p>
<pre class="invite-command agent-instruction" id="agent-instruction">${text(view.instruction)}</pre>
<div><button type="button" id="agent-copy">复制说明</button></div><p id="agent-copy-notice" role="status"></p></section>
<section class="panel stack"><h2>首次发言观察</h2><p>${text(firstMessage.note)}</p>
${firstMessage.kind === 'observed' ? `<p>观察空间：${text(firstMessage.spaceId)}</p>${
    observed({ sourceClass: 'local supplied observation', observedAt: firstMessage.observedAt }, { precise: true })}` : ''}</section>
${agentIncidents(incidents)}` };
}

function technicalDetails({ reference, source, owner, taskActor, claimant, rootAuthor, labels, readHint, reopen, parity }: Technical) {
  const sameBoard = '独立确认 CLI 连接同一个 Board，并使用调用者自己的现有凭据；无法确认就停止。';
  const wholeThread = '此读取可能返回整个讨论串和待处理计划；使用或转发前，独立确认读者有权访问全部内容；无法确认就停止。';
  const readAccess = 'Desk 不验证 CLI 连接、凭据或读取权限，也不授予读取完整讨论串或待处理计划的权限。';
  const actualOwner = '独立确认使用该凭据的调用者是此任务的实际所有者，并且确实有权重新打开这一个任务；无法确认就停止。';
  const reopenAccess = 'Desk 不验证 CLI 连接、凭据、所有者身份或有效权限，也不授予重新打开任务的权限。';
  const readAround = '变更前先重新读取，变更后再读取实际结果；本页状态只是一次观察。';
  const noRepeat = '结果不确定时不要重发；后续状态不能证明是哪次操作生效，也不能排除请求迟到。';
  const external = '这是外部 Board 变更，不是 Desk 重试、放行、开始工作的证明，也不能继续原提交。';
  const recipe = (id: string, label: string, warnings: string[], command: string) =>
    `<h3><label for="${id}">${label}（POSIX shell）</label></h3>
<textarea id="${id}" readonly wrap="soft" rows="${warnings.length + 1}">${text(`${warnings.map((line) => `# ${line}`).join('\n')}\n${command}`)}</textarea>`;
  return `<details class="panel agent-tech"><summary>技术详情</summary><div class="stack">
<dl class="agent-facts">${fact('消息 ID', reference?.rootId ?? null)}${fact('Board 空间', reference?.spaceId ?? null)}
${fact('任务所有者 (task.owner)', owner)}${fact('任务发起者 (task.by)', taskActor)}
${fact('根消息作者', rootAuthor)}${fact('当前接单者', claimant)}</dl>
${source ? observed({ sourceClass: source.mode, observedAt: source.observedAt }) : ''}
<section class="stack"><h3>标签（描述性）</h3>${labels === null ? '<p>未观察到标签</p>' : Object.keys(labels).length ?
    `<dl>${Object.entries(labels).map(([key, value]) => fact(text(key), value)).join('')}</dl>` : '<p>观察到空标签映射</p>'}</section>
${readHint ? `<section class="stack">${recipe('technical-read', '读取此请求', [sameBoard, wholeThread, readAccess], readHint.readCommand)}
<p>${text(readHint.scope)}</p><p>${text(readHint.transport)}</p><p>${sameBoard}</p><p>${wholeThread}</p><p>${readAccess}</p></section>` : ''}
${reference && readHint ? `<section class="stack" aria-labelledby="technical-ordinary-help-title">
<h3 id="technical-ordinary-help-title"><label for="technical-ordinary-help">另行新建或补充：官方 CLI 语法参考（0.57.0）</label></h3>
<p>另行发起，不是 Desk 的等价命令。已有提交或结果不确定时，请检查原提交，不要换一种方式重发。</p>
<textarea id="technical-ordinary-help" readonly wrap="soft" rows="4"># 0.57.0 官方 CLI 的静态帮助；这两行不会发送请求或回复。
# 不是 Desk 提交的转移、重试或恢复命令；不要删除 --help 后当作本次提交使用。
vb tasks create --help
vb reply --help</textarea>
<p>这两条命令只显示帮助。真正写入前，请用自己已获授权的客户端，独立确认是同一个 Board、有权在确切目标新建或回复，并有权读取每项选定的前置请求。使用或转发请求上下文前，也要独立确认接收者有权读取完整讨论串和待处理计划。不能确认就停止，不借用或共享凭据。</p>
<p>另行准备新文本，不复制本页历史或草稿。写入归实际 CLI 调用者，不是 Desk 项目代写，也不产生 Desk 受保护的人类归因记录。</p>
<dl>
<div><dt>新建文本请求：<code>tasks create</code></dt><dd>使用规范的频道名和一个新文本参数。已有消息 ID 用于转换，不是新建。<code>--file</code> 读取 JSON 任务计划，不是纯文本正文。</dd></div>
<div><dt>普通补充：<code>reply</code></dt><dd>使用独立核对的根消息 ID 和一个新文本参数，不用讨论串 ID 或提交 ID。普通回复不改变前置请求、所有权、审批或等待状态。</dd></div>
<div><dt><code>--no-sync</code></dt><dd>新建时不镜像新根消息所属的讨论串；回复时仅不镜像这条回复。省略不等于 Desk 默认选择。它不是 Board 访问控制，不撤回已有副本，也不是外部实际送达或未送达的证据。</dd></div>
<div><dt><code>--needs</code></dt><dd>仅新建时按这次完整选定的顺序重复指定。这里显示的前置请求经过筛选，即使为空也不代表没有依赖。</dd></div>
</dl></section>` : ''}
${reopen ? `<section class="stack">${recipe('technical-reopen', '失败任务：供 Board 所有者使用的外部命令',
    [sameBoard, actualOwner, reopenAccess, readAround, noRepeat, external], reopen.command)}
<p>观察到的任务所有者：<bdi class="copy">${text(reopen.owner)}</bdi></p>
<p>${sameBoard}</p><p>${actualOwner}</p><p>${reopenAccess}</p><p>${readAround}</p><p>${noRepeat}</p><p>${external}</p></section>` : ''}
<p>${text(parity)}</p></div></details>`;
}
export type DetailFiles = ReadonlyMap<string, readonly Readonly<{ name: string; size: number; href: string | undefined }>[]>;
export type DetailDependency = Readonly<{ spaceId: string; rootId: string; title: string; state: string }>;

// Translation only. The exact Board observation remains available in native disclosure.
const dependencyState: Readonly<Record<string, string>> = {
  waiting: '排队中', ready: '待接单', claimed: '进行中', blocked: '等人',
  completed: '已完成', failed: '没做成', canceled: '已取消',
};

function dependencySection(rows: readonly DetailDependency[]) {
  return `<section class="panel stack" aria-labelledby="dependency-heading"><h2 id="dependency-heading">前置请求</h2>
${rows.length ? `<ul class="dependencies stack">${rows.map(({ spaceId, rootId, title, state }) =>
    `<li><a data-read href="${requestPath(spaceId, rootId)}">${text(title)}</a>
<details><summary>${Object.hasOwn(dependencyState, state) ? dependencyState[state] : '未知状态'}</summary><p>Board 状态：${text(state)}</p></details></li>`).join('')}</ul>`
    : '<p>本次没有可显示的前置请求。</p>'}
<p class="meta">仅显示本次成功读取且获准显示的前置请求；未显示不代表没有依赖。状态来自本次 Board 读取，不表示请求已重新排队。</p></section>`;
}

function timeline(entries: readonly TimelineEntry[], files: DetailFiles | undefined) {
  return `<ol class="timeline stack">${entries.map((entry) => {
    const date = new Date(entry.instant);
    return `<li><strong>${entryLabels[entry.kind]}</strong> · <time datetime="${date.toISOString()}">${timeFormat.format(date)} UTC</time>
<p class="copy">${text(entry.text)}</p>${(files?.get(entry.id) ?? []).map(({ name, size, href }) =>
      `<p>${href ? `<a class="file-link" download href="${text(href)}">${text(name)}</a>` : text(name)}
<span class="meta">${size} 字节${href ? '' : ' · 本地下载仅支持 1–4,194,304 字节'}</span></p>`).join('')}</li>`;
  }).join('')}</ol>`;
}

export function detailPage(spaces: readonly ApprovedBoardSpace[], view: RequestDetailView,
  { currentClaim, result, blockedReason, technical, guide, files, reply, dependencies, requeue }: {
    currentClaim: CurrentClaim; result: string | null; blockedReason: string | undefined;
    technical?: Technical | undefined; guide?: boolean | undefined;
    files?: DetailFiles | undefined;
    reply?: ReplyForm | undefined;
    dependencies: readonly DetailDependency[];
    requeue?: ObservedRequeue | undefined;
  }): DeskPage {
  const { card, pinnedResult, failureReason, cancellationReason, workNotes } = view;
  const outcome = pinnedResult?.text ?? result;
  const claimCopy = currentClaim === 'observed' ? '已接单。'
    : currentClaim === 'unconfirmed' ? '当前接单情况未确认。' : '没有当前接单者。';
  const progress = card.latestProgress;
  let progressSection = '';
  if (progress) {
    const date = new Date(progress.instant);
    progressSection = `<section class="panel stack" aria-labelledby="progress-heading"><h2 id="progress-heading">最近记录的进度</h2>
<time datetime="${date.toISOString()}">${preciseTimeFormat.format(date)} UTC</time>
<p class="copy">${text(progress.text)}</p></section>`;
  }
  return { title: '请求详情', spaces, protected: true, ...(reply && { reply }), body: `
<header class="stack"><a class="back" data-read href="${spacePath(card.space.id)}">返回${text(card.space.title)}</a>
<div class="heading ${card.status.lane ?? ''}"><h1>${text(card.title)}</h1><span class="chip">${card.status.label}</span></div>
<p id="current-board-read" class="meta">本次从 Board 读取：${claimCopy}实际工作未确认。</p>
${((requeue === 'ready' && card.sourceStatus === 'ready') ||
  (requeue === 'reclaimed' && card.sourceStatus === 'claimed')) ? `<p class="meta">${requeueCopy[requeue]}</p>` : ''}
<div><a class="back" aria-describedby="detail-readback-note" href="${detailPath(card)}" target="_blank" rel="noopener noreferrer">重新读取请求（新标签页）</a>
<p id="detail-readback-note" class="meta">${reply ? '原标签页保持打开时，保留草稿和原提交，仍显示上次读取的内容。' : '原标签页仍显示本次读取的内容。'}</p></div></header>
${guide ? `<a class="back" data-read href="${detailPath(card)}/connect-agent">连接自己的助手</a>` : ''}
${technical ? technicalDetails(technical) : ''}
<div class="detail-grid"><div class="stack">
${card.status.lane === 'blocked' ? `<section class="panel hold stack"><h2>等待原因</h2><p class="copy">${blockedReason ? text(blockedReason) : '没有可显示的等待原因。'}</p><p class="meta">这里只显示等待记录，不能在此处理。</p></section>` : ''}
${card.sourceStatus === 'completed' ? `<section class="panel result stack"><h2>结果</h2><p class="copy">${outcome ? text(outcome) : '没有记录结果说明。'}</p></section>` : ''}
${card.sourceStatus === 'failed' ? `<section class="panel issue stack"><h2>没做成</h2><p class="copy">${failureReason ? text(failureReason) : '没有记录失败原因。'}</p></section>` : ''}
${card.sourceStatus === 'canceled' ? `<section class="panel issue stack" aria-labelledby="cancellation-heading"><h2 id="cancellation-heading">取消原因</h2><p class="copy">${cancellationReason?.trim() ? text(cancellationReason) : '没有记录取消原因。'}</p></section>` : ''}
${progressSection}
${dependencySection(dependencies)}
<section class="panel stack"><h2>工作记录</h2>${timeline(view.timeline, files)}
${workNotes.count ? `<details><summary>${workNotes.count} 条工作笔记</summary>${timeline(workNotes.entries, files)}</details>` : ''}</section>${reply
    ? replyMarkup.replace('method="post"', `method="post" data-path="${text(reply.path)}" data-context="${text(reply.context)}" data-csrf="${text(reply.csrf)}"`)
      .replace('<a data-read hidden>', `<a data-read hidden href="${detailPath(card)}">`) : ''}</div>
<aside class="panel stack" aria-label="请求背景"><h2>请求背景</h2><dl><div><dt class="meta">空间</dt><dd>${text(card.space.title)}</dd></div>
<div><dt class="meta">助手</dt><dd>${currentClaim === 'unconfirmed' ? '未确认' : text(assistant(card, currentClaim === 'observed'))}</dd></div></dl></aside></div>` };
}
