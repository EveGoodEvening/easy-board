import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import type { Browser, Locator, Page } from 'playwright';
import { deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const blockedTitle = '确认结算修复范围';
const finishedTitle = '检查导出，补充移动端验证';
const resultText = '已用真实导出文件验证中文正常。';
const pendingText = '正在读取…';
const limit = 4_000;
type ReadTrace = { id: number; path: string; kind: string; method: string; status?: number; forwarding?: string };
type ReadFixture = {
  origin: string;
  urls: { blocked: string; finished: string };
  values: { reason: string; noteText: string };
  spaces: { shared: { title: string } };
  requests: readonly ReadTrace[];
  changeFault(fault: 'unavailable' | 'throttled' | undefined): void;
  holdPage(select: (request: ReadTrace) => boolean, phase: 'headers'): {
    entered: Promise<{ request: ReadTrace; wire: { status: number } }>;
    release(): void;
  };
};
type Traffic = { url: string; method: string; type: string; at: number; status?: number };
type Case = { t: TestContext; f: ReadFixture; page: Page; width: number; id: string; touch: boolean; traffic: Traffic[] };

function report(c: Case, label: string, data: unknown) {
  c.t.diagnostic(`${c.id}/${c.width} ${label} ${JSON.stringify(data)}`);
}

async function shot(c: Case, label: string) {
  const dir = process.env.DESK_READ_ARTIFACTS;
  if (dir) await c.page.screenshot({ path: join(dir, `${c.id}-${c.width}-${label}.png`) });
}

async function within<T>(work: Promise<T>, label: string): Promise<T> {
  const timer = new AbortController();
  try {
    return await Promise.race([work, delay(limit, undefined, { signal: timer.signal }).then(() => {
      throw new Error(`${label}: missing observation after ${limit} ms`);
    })]);
  } finally { timer.abort(); }
}

async function geometry(c: Case, target: Locator, label: string,
  options: { focus?: boolean; control?: boolean; viewport?: boolean; viewportFailures?: string[] } = {}) {
  const sample = await target.evaluate((el) => {
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    const css = getComputedStyle(el);
    const overflow = (node: Element) => ({ x: getComputedStyle(node).overflowX, y: getComputedStyle(node).overflowY });
    const clipped = [el, ...el.querySelectorAll('h1,h2,h3,p,dd,a,summary')].some((child) => {
      if (!child.getClientRects().length) return false;
      const box = child.getBoundingClientRect();
      if (box.left < -0.5 || box.right > innerWidth + 0.5) return true;
      for (let ancestor: Element | null = child; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
        const { x, y } = overflow(ancestor);
        const clip = ancestor.getBoundingClientRect();
        if ((/hidden|clip/u.test(x) && (box.left < clip.left - 0.5 || box.right > clip.right + 0.5 ||
            (ancestor === child && child.scrollWidth > child.clientWidth))) ||
            (/hidden|clip/u.test(y) && (box.top < clip.top - 0.5 || box.bottom > clip.bottom + 0.5 ||
            (ancestor === child && child.scrollHeight > child.clientHeight)))) return true;
      }
      return false;
    });
    return { left, right, top, bottom, width, height, viewport: [innerWidth, innerHeight],
      scrollWidth: document.documentElement.scrollWidth, clipped, visibility: css.visibility, clipPath: css.clipPath,
      focus: document.activeElement === el, focusVisible: el.matches(':focus-visible'),
      outline: css.outlineStyle, outlineWidth: parseFloat(css.outlineWidth), outlineOffset: parseFloat(css.outlineOffset),
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, animation: css.animationName,
      transition: css.transitionProperty, scroll: css.scrollBehavior, rootScroll: getComputedStyle(document.documentElement).scrollBehavior,
      activeAnimations: document.getAnimations().length };
  });
  report(c, label, sample);
  assert.deepEqual(sample.viewport, [c.width, 844]);
  assert.equal(sample.scrollWidth, c.width, `${label}: document overflows horizontally`);
  assert.equal(sample.clipped, false, `${label}: clipped content`);
  assert(sample.width > 0 && sample.height > 0 && sample.visibility === 'visible' && sample.clipPath === 'none', `${label}: not visible`);
  assert(sample.reduced);
  assert.deepEqual([sample.animation, sample.transition, sample.scroll, sample.rootScroll, sample.activeAnimations], ['none', 'none', 'auto', 'auto', 0]);
  if (options.control) assert(sample.height >= 44, `${label}: target under 44px high`);
  if (options.focus) assert(sample.focus && sample.focusVisible && sample.outline !== 'none' && sample.outlineWidth > 0, `${label}: no visible keyboard focus`);
  if (options.viewport || options.focus) {
    const margin = options.focus ? sample.outlineWidth + Math.max(0, sample.outlineOffset) : 0;
    const inside = sample.left >= margin && sample.right + margin <= c.width && sample.top >= margin && sample.bottom + margin <= 844;
    const failure = `${label}: target or focus outline outside viewport`;
    if (!inside && options.viewportFailures) options.viewportFailures.push(failure);
    else assert(inside, failure);
  }
}

async function focusByTab(c: Case, target: Locator, backwards = false) {
  await target.waitFor({ state: 'visible' });
  const traversal: { tag: string; label: string }[] = [];
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate(el => el === document.activeElement)) {
      report(c, backwards ? 'Shift+Tab traversal' : 'Tab traversal', traversal);
      return;
    }
    await c.page.keyboard.press(backwards ? 'Shift+Tab' : 'Tab');
    traversal.push(await c.page.evaluate(() => ({ tag: document.activeElement?.tagName ?? '',
      label: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim().slice(0, 48) ?? '' })));
  }
  report(c, 'unreached target traversal', traversal);
  assert.fail('target unreachable via native Tab traversal');
}

async function skip(c: Case, label: string) {
  const link = c.page.getByRole('link', { name: '跳到主要内容', exact: true });
  await c.page.keyboard.press('Tab');
  await geometry(c, link, `${label} skip focus`, { focus: true });
  await shot(c, `${label}-skip`);
  await c.page.keyboard.press('Enter');
  assert(await c.page.getByRole('main').evaluate(el => el === document.activeElement));
  report(c, `${label} skip activated`, await c.page.evaluate(() => ({ hash: location.hash, focus: document.activeElement?.id })));
}

function inbox(c: Case) {
  return c.page.getByRole('region', { name: /^等你处理 \d+$/u }).getByRole('link', { name: blockedTitle, exact: true });
}

async function ready(c: Case) {
  await c.page.locator('#home-surface[data-state="ready"]').waitFor({ state: 'visible' });
  assert.equal(await c.page.locator('html').getAttribute('lang'), 'zh-CN');
  await inbox(c).waitFor();
}

const identity = (page: Page) => page.evaluate(() => performance.timeOrigin);

function responseFor(c: Case, path: string, timeout = limit) {
  return c.page.waitForResponse((response) => {
    const request = response.request();
    return response.url() === c.f.origin + path && request.method() === 'GET' &&
      request.isNavigationRequest() && request.frame() === c.page.mainFrame();
  }, { timeout });
}

async function arrived(c: Case, label: string, path: string, before: number, status: number, actual: number) {
  assert.equal(actual, status, `${label}: response status`);
  await c.page.waitForURL(c.f.origin + path, { waitUntil: 'load', timeout: limit });
  if (status === 200) {
    // pageshow is queued after load; wait for the actual settled destination.
    await c.page.waitForFunction(() => document.querySelector('#loading')?.textContent === '' &&
      !document.querySelector('#content')?.hasAttribute('aria-busy'), undefined, { timeout: limit });
  } else {
    await c.page.getByRole('alert').waitFor();
    assert.equal(await c.page.locator('#content, #loading, #home-surface').count(), 0);
  }
  const after = await identity(c.page);
  assert.notEqual(after, before, `${label}: no new document`);
  report(c, label, { url: c.page.url(), method: 'GET', status: actual, before, after });
  return after;
}

async function navigate(c: Case, label: string, path: string, status: number, action: () => Promise<void>, before = undefined as number | undefined) {
  const previous = before ?? await identity(c.page);
  const [response] = await Promise.all([responseFor(c, path), action()]);
  return arrived(c, label, path, previous, status, response.status());
}

async function prepareLink(c: Case, link: Locator, path: string, name: string, label: string, backwards = false, viewportFailures?: string[]) {
  assert.equal(await link.evaluate(el => (el as HTMLAnchorElement).href), c.f.origin + path);
  const ax = await link.ariaSnapshot();
  assert(ax.includes(`link "${name}"`), `${label}: accessible link name missing`);
  report(c, `${label} AX`, ax);
  if (c.touch) await link.scrollIntoViewIfNeeded();
  else await focusByTab(c, link, backwards);
  await geometry(c, link, label, { focus: !c.touch, control: true, viewport: true, ...(viewportFailures && { viewportFailures }) });
  await shot(c, label);
}

async function blocked(c: Case, label: string) {
  const main = c.page.getByRole('main');
  const heading = main.getByRole('heading', { name: blockedTitle, exact: true });
  await heading.waitFor();
  const reason = main.getByText(c.f.values.reason, { exact: true });
  await reason.waitFor();
  const work = main.locator('section').filter({ has: c.page.getByRole('heading', { name: '工作记录', exact: true }) });
  await work.getByText(blockedTitle, { exact: true }).waitFor();
  const background = main.getByRole('complementary', { name: '请求背景' });
  await background.getByText(c.f.spaces.shared.title, { exact: true }).waitFor();
  const ax = await main.ariaSnapshot();
  for (const text of [blockedTitle, '等待原因', c.f.values.reason, '工作记录', '需求', '请求背景', c.f.spaces.shared.title]) assert(ax.includes(text), `${label}: AX missing ${text}`);
  report(c, `${label} AX`, ax);
  await geometry(c, main, label);
  await reason.scrollIntoViewIfNeeded();
  await geometry(c, reason, `${label} reason`, { viewport: true });
  await shot(c, label);
}

async function disclosure(c: Case, viewportFailures: string[]) {
  const { page, f } = c;
  const main = page.getByRole('main');
  const summary = main.locator('details > summary').filter({ hasText: /^1 条工作笔记$/u });
  const note = main.getByText(f.values.noteText, { exact: true });
  const cdp = await page.context().newCDPSession(page);
  const assertExpanded = async (expanded: boolean) => {
    assert.equal(await summary.evaluate(el => (el.parentElement as HTMLDetailsElement).open), expanded);
    assert.equal(await note.isVisible(), expanded);
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'main details > summary' });
    assert(nodeId, 'missing native summary DOM identity');
    const { nodes: [node] } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const ax = { ignored: node?.ignored, role: node?.role?.value, name: node?.name?.value,
      expanded: node?.properties?.find(p => p.name === 'expanded')?.value.value };
    report(c, 'disclosure AX', ax);
    assert.equal(ax.ignored, false);
    assert.match(String(ax.role), /^(?:DisclosureTriangle|button)$/u);
    assert.equal(ax.name, '1 条工作笔记');
    assert.equal(ax.expanded, expanded);
  };
  try {
    await assertExpanded(false);
    if (c.touch) await summary.scrollIntoViewIfNeeded();
    else await focusByTab(c, summary);
    await geometry(c, summary, 'notes summary', { control: true, focus: !c.touch, viewport: true, viewportFailures });
    await shot(c, 'notes-collapsed');
    if (c.touch) await summary.tap();
    else await page.keyboard.press('Space');
    await assertExpanded(true);
    await geometry(c, summary, 'expanded summary', { control: true, focus: !c.touch, viewport: true, viewportFailures });
    await geometry(c, main, 'expanded detail');
    await note.scrollIntoViewIfNeeded();
    await geometry(c, note, 'revealed note', { viewport: true });
    await shot(c, 'notes-expanded');
    if (c.touch) {
      // Use native pointer input on the actual first line of revealed text.
      const box = await note.boundingBox();
      assert(box, 'revealed note must have a rendered box');
      await page.mouse.dblclick(box.x + 10, box.y + Math.min(10, box.height / 2));
      const selection = await note.evaluate(el => {
        const s = getSelection();
        return { text: s?.toString() ?? '', anchorInNote: !!s?.anchorNode && el.contains(s.anchorNode),
          focusInNote: !!s?.focusNode && el.contains(s.focusNode), anchor: s?.anchorOffset, focus: s?.focusOffset };
      });
      report(c, 'native mouse selection in touch-emulated context', selection);
      assert(selection.text.trim() && f.values.noteText.includes(selection.text) && selection.anchorInNote && selection.focusInNote,
        'native selection must arise inside the revealed note');
      await shot(c, 'notes-selected');
      await summary.tap();
    } else {
      assert(await summary.evaluate(el => el === document.activeElement));
      await page.keyboard.press('Enter');
    }
    await assertExpanded(false);
    if (!c.touch) await geometry(c, summary, 'reclosed summary focus', { focus: true, control: true, viewportFailures });
  } finally { await cdp.detach(); }
}

async function journey(c: Case) {
  const { page, f } = c;
  const waiting = inbox(c);
  const enterOrTap = (target: Locator) => () => c.touch ? target.tap() : page.keyboard.press('Enter');
  if (!c.touch) await skip(c, 'home');
  await prepareLink(c, waiting, f.urls.blocked, blockedTitle, 'inbox');
  await navigate(c, 'inbox → waiting request', f.urls.blocked, 200, enterOrTap(waiting));
  if (!c.touch) await skip(c, 'waiting');
  await blocked(c, 'waiting-detail');
  const home = page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '首页', exact: true });
  await prepareLink(c, home, '/', '首页', 'main-nav-home', true);
  await navigate(c, 'main navigation → Home', '/', 200, enterOrTap(home));
  await ready(c);
  const finished = page.getByRole('region', { name: /^看板 \d+$/u }).getByRole('link', { name: finishedTitle, exact: true });
  if (!c.touch) await skip(c, 'return-home');
  const viewportFailures: string[] = [];
  // Preserve the focus-cropping failure without losing subsequent read/disclosure evidence.
  await prepareLink(c, finished, f.urls.finished, finishedTitle, 'completed-card', false, viewportFailures);
  await navigate(c, 'board → completed request', f.urls.finished, 200, enterOrTap(finished));
  await page.getByRole('heading', { name: finishedTitle, exact: true }).waitFor();
  const result = page.getByText(resultText, { exact: true });
  await result.waitFor();
  const main = page.getByRole('main');
  const ax = await main.ariaSnapshot();
  report(c, 'finished detail AX', ax);
  assert(ax.includes(resultText) && ax.indexOf(resultText) < ax.indexOf('工作记录'));
  assert(await result.evaluate(el => el.closest('section')!.getBoundingClientRect().bottom <=
    el.closest('section')!.nextElementSibling!.getBoundingClientRect().top));
  await geometry(c, main, 'finished detail');
  await result.scrollIntoViewIfNeeded();
  await geometry(c, result, 'settlement', { viewport: true });
  await shot(c, 'settlement');
  try { await disclosure(c, viewportFailures); }
  finally { report(c, 'viewport failures on native focus/scroll', viewportFailures); }
  assert.deepEqual(viewportFailures, [], 'exercised controls and focus indicators must fit the viewport');
}

async function heldStatus(c: Case) {
  const { f, page } = c;
  const path = f.urls.blocked;
  // During a pending native navigation Chrome can defer all new renderer commands.
  // Observe the original document passively, and request a fresh browser-process AX
  // dump through a separate tab, as in the prerequisite history test.
  const inspector = await page.context().newPage();
  inspector.setDefaultTimeout(limit);
  try {
    await inspector.goto('chrome://accessibility/');
    assert.equal(await inspector.locator('#apiType').inputValue(), 'blink');
    const web = inspector.locator('#web');
    if (!await web.isChecked()) await web.check();
    await page.bringToFront();
    await skip(c, 'home');
    await prepareLink(c, inbox(c), path, blockedTitle, 'inbox');
    const original = page.url();
    const origin = await identity(page);
    const readTree = async () => {
      await inspector.reload({ waitUntil: 'domcontentloaded' });
      const row = inspector.locator('#pages .row').filter({ has: inspector.getByText(original, { exact: true }) });
      const host = await row.getAttribute('id');
      assert(host && /^page_\d+_\d+$/u.test(host));
      const tree = row.locator('pre');
      assert.equal(await tree.count(), 0);
      await row.locator('[id$="-showOrRefreshTree"]').press('Enter');
      await tree.waitFor();
      const lines = await tree.locator(':scope > div').allTextContents();
      const root = lines[0] ?? '';
      const id = /^id#=(\d+) rootWebArea\b/u.exec(root)?.[1];
      if (!id) return; // A newly enabled browser accessibility tree can still be empty.
      assert(root.includes(` url='${original}'`), root);
      return { host, id, lines };
    };
    const axView = async () => {
      const deadline = performance.now() + limit;
      while (performance.now() < deadline) {
        const view = await readTree();
        if (view) return view;
        await delay(50);
      }
      assert.fail('Chrome did not expose a populated accessibility tree for the original Home');
    };
    const initial = await axView();
    assert(initial.lines.some(line => line.includes(blockedTitle)));
    assert(!initial.lines.some(line => line.includes(pendingText)));
    const prefix = 'Desk held Home ';
    const start = await page.evaluate(({ path, prefix }) => {
      const status = document.getElementById('loading')!;
      const shell = document.getElementById('home-surface')!;
      const read = () => {
        const box = status.getBoundingClientRect();
        return { at: Date.now(), timeOrigin: performance.timeOrigin, text: status.textContent,
          role: status.getAttribute('role'), live: status.getAttribute('aria-live'),
          busy: document.getElementById('content')!.getAttribute('aria-busy'),
          hidden: !!status.closest('[hidden]'), inert: !!status.closest('[inert]'),
          visible: document.visibilityState === 'visible' && status.checkVisibility({ visibilityProperty: true,
            opacityProperty: true }) && getComputedStyle(status).clipPath === 'none',
          rect: [box.left, box.top, box.right, box.bottom] as const, viewport: [innerWidth, innerHeight],
          cloaked: shell.hidden && shell.inert && !shell.checkVisibility(), focusInsideShell: shell.contains(document.activeElement) };
      };
      document.addEventListener('click', event => {
        const link = event.target instanceof Element && event.target.closest('a[data-read]');
        if (!event.isTrusted || !link || link.getAttribute('href') !== path) return;
        const sample = () => console.debug(prefix + JSON.stringify(read()));
        sample();
        const timer = setInterval(sample, 50);
        addEventListener('pagehide', () => clearInterval(timer), { once: true });
      }, { once: true });
      return read();
    }, { path, prefix });
    assert(start.timeOrigin === origin && !start.cloaked && !start.text && !start.busy && start.focusInsideShell);
    const samples: (typeof start)[] = [];
    page.on('console', message => {
      if (message.text().startsWith(prefix)) samples.push(JSON.parse(message.text().slice(prefix.length)) as typeof start);
    });
    const barrier = f.holdPage(r => r.method === 'GET' && r.kind === 'navigation' && r.path === path, 'headers');
    // The response remains pending until all bounded diagnostic queries have returned or timed out.
    const arrival = Promise.allSettled([responseFor(c, path, 26_000), page.keyboard.press('Enter')]);
    const failures: unknown[] = [];
    try {
      const { request, wire } = await within(barrier.entered, 'exact held GET');
      report(c, 'headers held', { id: request.id, path: request.path, method: request.method, kind: request.kind, wireStatus: wire.status });
      assert.deepEqual([request.path, request.method, request.kind, wire.status], [path, 'GET', 'navigation', 200]);
      const heldAt = Date.now();
      const deadline = performance.now() + limit;
      while (!samples.some(sample => sample.at > heldAt) && performance.now() < deadline) await delay(25);
      const held = samples.find(sample => sample.at > heldAt);
      report(c, 'old-document loading DOM', { click: samples[0], held });
      assert(held && samples.length >= 2, 'missing fresh original-document sample during held GET');
      for (const sample of samples) {
        assert.equal(sample.timeOrigin, origin);
        assert.deepEqual([sample.text, sample.role, sample.live, sample.busy], [pendingText, 'status', 'polite', 'true']);
        assert.deepEqual(sample.viewport, [c.width, 844]);
        assert(sample.cloaked && !sample.focusInsideShell && !sample.hidden && !sample.inert && sample.visible);
        const [left, top, right, bottom] = sample.rect;
        assert(left >= 0 && top >= 0 && right > left && bottom > top && right <= c.width && bottom <= 844);
      }
      const ax = await axView();
      assert.deepEqual([ax.host, ax.id], [initial.host, initial.id]);
      const index = ax.lines.findIndex(line => /^\+*id#=\d+ status /u.test(line));
      assert(index > 0);
      const status = ax.lines[index]!, text = ax.lines[index + 1]!;
      report(c, 'held status AX', { host: ax.host, id: ax.id, status, text });
      assert(status.includes("liveStatus='polite'") && text.includes(` name='${pendingText}'`));
      assert(text.startsWith(status.slice(0, status.indexOf('id#')) + '++id#=') && /\bstaticText /u.test(text));
      for (const line of [status, text]) assert.doesNotMatch(line, /\b(?:ignored|invisible|offscreen)\b/u);
      assert(!ax.lines.some(line => line.includes(blockedTitle)), 'old Home must remain hidden during navigation');
    } catch (error) { failures.push(error); }
    finally { barrier.release(); }
    try {
      const [response, input] = await arrival;
      if (input.status === 'rejected') throw input.reason;
      if (response.status === 'rejected') throw response.reason;
      await arrived(c, 'released → settled waiting detail', path, origin, 200, response.value.status());
      await blocked(c, 'settled-detail');
    } catch (error) { failures.push(error); }
    for (const failure of failures) report(c, 'diagnostic failure', String(failure));
    if (failures.length === 1) throw failures[0];
    if (failures.length) throw new AggregateError(failures, 'held observation and destination failed');
  } finally { await inspector.close(); }
}

const errors = {
  unavailable: { status: 503, title: '暂时无法读取', copy: 'Board 暂时不可用。请稍后重试。' },
  throttled: { status: 429, title: 'Board 让我们稍等一下', copy: '读取太频繁，暂时被限流了。请稍后重试。' },
} as const;

async function recover(c: Case, fault: keyof typeof errors) {
  const { f, page } = c;
  const path = f.urls.blocked;
  const { status, title, copy } = errors[fault];
  await skip(c, 'home');
  await prepareLink(c, inbox(c), path, blockedTitle, 'inbox');
  const before = await identity(page);
  const trafficStart = c.traffic.length;
  const fixtureStart = f.requests.length;
  try {
    const marked = path + '?desk-read-retry=1';
    const [automatic, first] = await Promise.all([
      responseFor(c, marked, 6500),
      navigate(c, `inbox → local ${fault}`, path, status, async () => {
        assert(!f.requests.some(r => r.kind === 'fetch' && r.forwarding !== 'settled'), 'competing fixture read already in flight');
        f.changeFault(fault);
        await page.keyboard.press('Enter');
      }, before),
    ]);
    await arrived(c, 'one automatic retry → manual recovery', marked, first, status, automatic.status());
    const competing = c.traffic.slice(trafficStart).filter(r => r.type === 'fetch' || r.type === 'xhr');
    const fixtureCompeting = f.requests.slice(fixtureStart).filter(r => r.kind === 'fetch');
    report(c, 'fault causality', { competing, fixtureCompeting: fixtureCompeting.map(({ id, path, status }) => ({ id, path, status })) });
    assert.equal(competing.length + fixtureCompeting.length, 0, 'competing Home read contaminated fault window');
    const alert = page.getByRole('alert');
    await alert.getByRole('heading', { name: title, exact: true }).waitFor();
    await alert.getByText(copy, { exact: true }).waitFor();
    const ax = await alert.ariaSnapshot();
    for (const text of ['alert', title, copy, '稍后可用浏览器刷新', 'link "回到首页"']) assert(ax.includes(text), `error AX missing ${text}`);
    report(c, 'error AX', ax);
    await geometry(c, alert, 'ordinary error', { viewport: true });
    await shot(c, 'error');
    const home = alert.getByRole('link', { name: '回到首页', exact: true });
    await prepareLink(c, home, '/', '回到首页', 'error-home-link');
    assert.equal(await page.locator('script').count(), 0, 'marked failure must not arm a second retry');
    const navigations = () => c.traffic.slice(trafficStart).filter(r => r.type === 'document')
      .map(r => [r.method, r.url, r.status]);
    const failed = [['GET', f.origin + path, status], ['GET', f.origin + marked, status]];
    assert.deepEqual(navigations(), failed);
    f.changeFault(undefined);
    await delay(1050); // Let the real one-second fallback hold expire on a throttled read.
    assert.deepEqual(navigations(), failed, 'unexpected additional automatic retry');
    assert(await home.evaluate(el => el === document.activeElement));
    await navigate(c, 'browser reload → waiting request', marked, 200, async () => { await page.reload(); });
    assert.deepEqual(navigations(), [...failed, ['GET', f.origin + marked, 200]]);
    assert.equal(await page.getByRole('alert').count(), 0);
    await blocked(c, 'recovered-detail');
  } finally { f.changeFault(undefined); }
}

async function run(t: TestContext, browser: Browser, width: number, id: string, body: (c: Case) => Promise<void>) {
  const f = await deskLoopback(t);
  const touch = id === 'N2';
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'zh-CN', reducedMotion: 'reduce', hasTouch: touch });
  const traffic: Traffic[] = [];
  try {
    await useDeskCookie(context, f.tokens.reader);
    const page = await context.newPage();
    const c = { t, f, page, width, id, touch, traffic };
    const requestEntries = new Map<unknown, Traffic>();
    context.on('request', request => {
      // Only the separate Chrome inspector tab may fetch its internal resources.
      if (id === 'N3' && request.url().startsWith('chrome://') && request.frame().page() !== page) return;
      const info = { url: request.url(), method: request.method(), type: request.resourceType(), at: performance.now() };
      traffic.push(info);
      requestEntries.set(request, info);
    });
    context.on('response', response => {
      const entry = requestEntries.get(response.request());
      if (entry) entry.status = response.status();
    });
    page.setDefaultTimeout(limit);
    page.setDefaultNavigationTimeout(limit);
    report(c, 'configuration and fixture', { viewport: [width, 844], input: touch ? 'emulated touch + native mouse selection' : 'keyboard',
      locale: 'zh-CN', reducedMotion: 'reduce', chrome: browser.version(), node: process.version, blocked: [f.urls.blocked, blockedTitle, f.values.reason],
      finished: [f.urls.finished, finishedTitle, resultText, f.values.noteText] });
    const response = await page.goto(f.origin + '/', { waitUntil: 'load' });
    assert(response && response.url() === f.origin + '/' && response.request().method() === 'GET' && response.status() === 200);
    report(c, 'setup only', { url: response.url(), method: 'GET', status: 200, document: await identity(page) });
    await ready(c);
    await geometry(c, page.getByRole('main'), 'Home geometry');
    await body(c);
  } finally {
    try { await context.close(); await f.joinPages(); }
    finally {
      t.diagnostic(`${id}/${width} browser requests ${JSON.stringify(traffic)}`);
      t.diagnostic(`${id}/${width} fixture requests ${JSON.stringify(f.requests.map(({ id, path, kind, method, status, forwarding }) =>
        ({ id, path, kind, method, status, forwarding })))}`);
      assert(traffic.every(r => r.method === 'GET' && new URL(r.url).origin === f.origin), 'non-loopback or non-GET browser traffic');
    }
  }
}

test('W.design: authorized narrow Desk reads', async t => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    for (const width of [390, 320]) {
      for (const [id, body] of [
        ['N1', journey], ['N2', journey], ['N3', heldStatus],
        ['N4-unavailable', (c: Case) => recover(c, 'unavailable')], ['N4-throttled', (c: Case) => recover(c, 'throttled')],
      ] as const) {
        await t.test(`${id} ${width}×844`, { timeout: 30_000 }, sub => run(sub, browser, width, id, body));
      }
    }
  } finally { await browser.close(); }
});
