import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright';
import { deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const samplePrefix = 'Desk Space native restore ';
const genericTitle = '空间看板 · Board Desk';
const requestTitle = '修复手机按钮遮挡';
const disclosure = '#desk-my-space-access';
const createOffer = '去首页发一个请求';

type Sample = {
  phase: string; origin: number; persistedHide: boolean; foreground: boolean;
  concealed: boolean; focusable: boolean; title: string;
  offerConcealed?: boolean;
};

async function watchRestore(page: Page, path: string, title: string, requestPath: string, offerName?: string) {
  const samples: Sample[] = [];
  page.on('console', msg => {
    if (msg.text().startsWith(samplePrefix)) samples.push(JSON.parse(msg.text().slice(samplePrefix.length)) as Sample);
  });
  await page.context().addInitScript(({ path, title, requestPath, offerName, samplePrefix, disclosure, genericTitle }) => {
    if (location.pathname !== path || location.search) return;
    let persistedHide = false;
    let sample: ((phase: string) => void) | undefined;
    let originalOffer: HTMLAnchorElement | undefined;
    let offerPoint: { x: number; y: number } | undefined;
    addEventListener('pagehide', event => { if (event.isTrusted) persistedHide = event.persisted; }, { capture: true });
    addEventListener('pageshow', event => {
      if (!event.isTrusted || !event.persisted) return;
      const shell = document.getElementById('protected-surface');
      const heading = document.querySelector('h1');
      const access = document.querySelector(disclosure);
      const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')];
      const controls = [...document.querySelectorAll<HTMLElement>('a[href], summary, button, input, select, textarea, [tabindex]')];
      const privateNodes = [...controls, heading, access];
      const concealed = () => !!shell && shell.hidden && shell.inert && getComputedStyle(shell).display === 'none' &&
        heading?.textContent === title && links.some(link =>
          link.getAttribute('href') === requestPath && (offerName === undefined ||
            (link.textContent === offerName && !!link.closest('main .panel')))) &&
        !!access && privateNodes.every(node => node && shell.contains(node) && node.getClientRects().length === 0);
      const emit = (phase: string, focusable: boolean) => console.debug(samplePrefix + JSON.stringify({
        phase, origin: performance.timeOrigin, persistedHide, foreground: document.visibilityState === 'visible',
        concealed: concealed(), focusable, title: document.title,
        ...(offerName === undefined ? {} : { offerConcealed: !!originalOffer && !!offerPoint &&
          links.includes(originalOffer) && !!shell?.contains(originalOffer) &&
          originalOffer.getClientRects().length === 0 && !originalOffer.checkVisibility() &&
          !originalOffer.contains(document.elementFromPoint(offerPoint.x, offerPoint.y)) &&
          document.activeElement !== originalOffer }),
      }));
      const focused = () => !!shell?.contains(document.activeElement) || controls.some(el => el === document.activeElement);
      sample = phase => {
        const contained = focused();
        const reachable = controls.some(el => { el.focus({ preventScroll: true }); return el === document.activeElement; });
        emit(phase, contained || reachable);
      };
      const check = (phase: string) => {
        if (focused() || !concealed() || document.title !== genericTitle) emit(phase, focused());
      };
      const focus = () => emit('focus entered protected content', true);
      const changed = (records: MutationRecord[]) => {
        if (records.some(({ target, attributeName, oldValue }) => target === shell &&
            (attributeName === 'hidden' || attributeName === 'inert') && oldValue !== shell.getAttribute(attributeName)))
          emit('concealment changed', focused());
        check('mutation exposure');
      };
      shell?.addEventListener('focusin', focus, true);
      const observer = new MutationObserver(changed);
      observer.observe(document.documentElement, { subtree: true, attributes: true, attributeOldValue: true,
        childList: true, characterData: true });
      sample('entry');
      const timer = setInterval(() => sample?.('held'), 55);
      let frame: number;
      const nextFrame = () => { check('visible frame'); frame = requestAnimationFrame(nextFrame); };
      frame = requestAnimationFrame(nextFrame);
      addEventListener('pagehide', () => {
        changed(observer.takeRecords());
        observer.disconnect();
        shell?.removeEventListener('focusin', focus, true);
        cancelAnimationFrame(frame);
        clearInterval(timer);
      }, { once: true });
    }, { capture: true });
    addEventListener('DOMContentLoaded', () => {
      if (offerName !== undefined) {
        const link = [...document.querySelectorAll<HTMLAnchorElement>('main .panel a[data-read][href]')]
          .find(link => link.textContent === offerName && link.getAttribute('href') === requestPath);
        originalOffer = link;
        link?.addEventListener('click', event => {
          if (!event.isTrusted || event.detail !== 0 || document.activeElement !== link) return;
          const { x, y, width, height } = link.getBoundingClientRect();
          const point = { x: x + width / 2, y: y + height / 2 };
          if (width && height && link.contains(document.elementFromPoint(point.x, point.y))) offerPoint = point;
        }, { passive: true });
      }
      addEventListener('pageshow', event => { if (event.isTrusted && event.persisted) sample?.('exit'); });
    }, { once: true });
  }, { path, title, requestPath, offerName, samplePrefix, disclosure, genericTitle });
  return samples;
}

test('W.space-history: native history conceals the ordinary Space until a fresh GET', { timeout: 40_000 }, async t => {
  const f = await deskLoopback(t, { members: true, entry: true });
  const { id, title } = f.spaces.shared;
  const path = f.urls.shared;
  const url = f.origin + path;
  const missing = f.origin + '/absent';
  const browser = await launchDeskEvidenceBrowser(t, true);
  const unexpected: string[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1120, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    context.setDefaultTimeout(5000);
    await useDeskCookie(context, f.tokens.reader);
    context.on('request', request => {
      const target = new URL(request.url());
      if (target.origin !== f.origin || request.method() !== 'GET') unexpected.push(`${request.method()} ${target.pathname}`);
    });
    const page = await context.newPage();
    page.on('pageerror', error => unexpected.push(error.message));
    const samples = await watchRestore(page, path, title, f.urls.active);
    const notFound = page.getByRole('heading', { name: '找不到这个页面', exact: true });
    const nav = { waitUntil: 'commit', timeout: 8500 } as const;

    async function visit(url: string, status: number) {
      const response = await page.goto(url);
      assert(response);
      assert.equal(response.status(), status);
      assert.equal(response.request().method(), 'GET');
      return response;
    }

    async function openSpace(expectedApprover: boolean) {
      await page.getByRole('heading', { name: title, level: 1, exact: true }).waitFor();
      const request = page.getByRole('link', { name: requestTitle, exact: true });
      await request.waitFor();
      assert.equal(await request.getAttribute('href'), f.urls.active);
      assert.equal(await page.title(), genericTitle);
      assert.equal(await page.getByRole('link', { name: '空间设置', exact: true }).count(), 0);
      const access = page.locator(disclosure);
      const summary = access.locator('summary');
      assert.equal(await access.getAttribute('open'), null);
      await summary.press('Enter');
      await access.getByText(`Desk 审批人：${expectedApprover ? '是' : '否'}`, { exact: true }).waitFor();
      assert(await summary.evaluate(el => document.activeElement === el));
      return page.evaluate(() => performance.timeOrigin);
    }

    async function restore(direction: 'Back' | 'Forward', original: number, status: number,
      target: { f: typeof f; page: Page; path: string; samples: Sample[]; checkAX?: () => Promise<void> } = { f, page, path, samples }) {
      const { f, page, path, samples, checkAX } = target;
      const url = f.origin + path;
      samples.length = 0;
      const index = f.requests.length;
      const hold = f.holdPage(r => r.method === 'GET' && r.path === path && r.kind === 'navigation', 'headers');
      const fresh = page.waitForResponse(r => r.url() === url && r.request().isNavigationRequest(), { timeout: 8500 });
      const travel = direction === 'Back' ? page.goBack(nav) : page.goForward(nav);
      void travel.catch(() => {});
      void fresh.catch(() => {});
      const assertConcealed = (held: boolean) => {
        assert.deepEqual(samples.slice(0, 2).map(({ phase }) => phase), ['entry', 'exit']);
        for (const { phase, foreground, offerConcealed, ...sample } of samples) {
          assert(['entry', 'exit', 'held'].includes(phase), `${direction}: ${phase}`);
          if (held) assert(foreground, `${direction}: trusted restore was not in front`);
          assert.deepEqual(sample, { origin: original, persistedHide: true, concealed: true, focusable: false, title: genericTitle },
            `${direction}: ${phase}`);
          if (checkAX) assert.equal(offerConcealed, true, `${direction}: original CTA still paintable, hittable or focused (${phase})`);
        }
      };
      const trace = () => f.requests.slice(index).map(r => [r.method, r.path, r.kind, r.status]);
      try {
        const { wire, request } = await Promise.race([hold.entered, fresh.then(() => assert.fail('GET escaped the header hold')),
          delay(6500, undefined, { ref: false }).then(() => assert.fail(`missing ${direction} Space GET`))]);
        assert.equal(wire.status, status);
        const countHeld = () => samples.filter(({ phase }) => phase === 'held').length;
        async function waitForHeld(count: number) {
          const goal = countHeld() + count;
          for (let i = 0; i < 50 && countHeld() < goal; i++) await delay(40);
          assert(countHeld() >= goal, `${direction}: missing persisted samples during GET hold (${samples.map(s => s.phase).join(', ')})`);
          assertConcealed(true);
        }
        await waitForHeld(3);
        if (checkAX) {
          await checkAX();
          await waitForHeld(1);
          assert.equal(request.closed, undefined, 'replacement transport must remain open before headers');
        }
        assert.deepEqual(trace(), [['GET', path, 'navigation', undefined]]);
      } finally {
        hold.release();
        await Promise.allSettled([travel, fresh]);
      }
      const response = await fresh;
      await page.waitForLoadState('load');
      assertConcealed(false);
      assert.equal(response.status(), status);
      assert.notEqual(await page.evaluate(() => performance.timeOrigin), original);
      assert.deepEqual(trace(), [['GET', path, 'navigation', status]]);
      t.diagnostic(`native ${direction}: original Space concealed during one held replacement GET; fresh ${status}`);
      return response;
    }

    const generic = await (await visit(missing, 404)).text();
    const initial = await visit(url, 200);
    assert.equal(initial.headers()['cache-control'], 'private, no-store');
    const first = await openSpace(true);
    await visit(missing, 404);

    const roster = f.members!;
    const policy = roster.config();
    assert(policy);
    roster.publishOrdinaryPolicy({ ...policy, spaces: policy.spaces.map(space => space.id === id
      ? { ...space, approvers: space.approvers.filter(person => person.issuer !== roster.target.issuer || person.subject !== roster.target.subject) }
      : space) });
    await restore('Back', first, 200);
    assert(f.requests.at(-1)?.operations.some(operation => operation.kind === 'poll' && operation.channel === id));
    await openSpace(false);

    // Use a new successful detail → Space history pair, not the prior error document
    // and the replacement reload used to prove Back.
    const detail = f.origin + f.urls.active;
    await visit(detail, 200);
    await visit(url, 200);
    const admitted = await openSpace(false);
    const prior = page.waitForResponse(r => r.url() === detail && r.request().isNavigationRequest());
    const [, readback] = await Promise.all([page.goBack(nav), prior]);
    assert.equal(readback.status(), 200);
    await page.getByRole('heading', { name: requestTitle, level: 1, exact: true }).waitFor();
    f.revokeReaderAudience(id);
    assert(await f.auth.authenticate(f.tokens.reader), 'the original Desk session remains valid');
    const denied = await restore('Forward', admitted, 404);
    assert.equal(await denied.text(), generic);
    await notFound.waitFor();
    assert.equal(await page.locator(`#protected-surface, ${disclosure}`).count(), 0);
    const deniedUi = `${await page.title()}\n${await page.locator('body').innerText()}`;
    for (const secret of [title, requestTitle, f.urls.active]) assert(!deniedUi.includes(secret));
    assert.deepEqual(unexpected, []);
    assert(f.requests.every(request => request.method === 'GET'));
    assert.deepEqual(f.writeCalls, []);
    await context.close();

    await t.test('D4: native Back conceals the old empty Space offer and reads current create rights', async t => {
      const empty = await deskLoopback(t, { commands: 'local-compose', create: true });
      const { id, title } = empty.spaces.empty;
      const path = empty.urls.empty;
      const token = empty.tokens.empty;
      const inventory = () => empty.sdk.tasks.list({ channel: id, state: 'all' }).then(({ tasks }) => tasks);
      assert.deepEqual(await inventory(), []);
      const context = await browser.newContext({ viewport: { width: 1120, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
      context.setDefaultTimeout(5000);
      const unexpected: string[] = [];
      try {
        await useDeskCookie(context, token);
        const page = await context.newPage();
        page.on('request', request => {
          const target = new URL(request.url());
          if (target.origin !== empty.origin || request.method() !== 'GET') unexpected.push(`${request.method()} ${target.pathname}`);
        });
        page.on('pageerror', error => unexpected.push(error.message));
        // A page-target AX request can stall in the renderer during a held navigation.
        // Use Chrome's browser-process Blink inspector, as in W.dependencies.
        const inspector = await context.newPage();
        inspector.setDefaultTimeout(1500);
        await inspector.goto('chrome://accessibility/');
        assert.equal(await inspector.locator('#apiType').inputValue(), 'blink');
        const web = inspector.locator('#web');
        if (!await web.isChecked()) await web.check();
        await page.bringToFront();
        const current = empty.origin + path;
        async function offerAX() {
          await inspector.reload({ waitUntil: 'domcontentloaded', timeout: 1500 });
          const row = inspector.locator('#pages .row').filter({ has: inspector.getByText(current, { exact: true }) });
          const host = await row.getAttribute('id');
          assert(host && /^page_\d+_\d+$/u.test(host), 'AX inspector must identify the Space renderer/view host');
          const tree = row.locator('pre');
          assert.equal(await tree.count(), 0, 'AX response must come from this dump');
          await row.locator('[id$="-showOrRefreshTree"]').press('Enter');
          await tree.waitFor();
          const lines = await tree.locator(':scope > div').allTextContents();
          const root = lines[0] ?? '';
          if (root === '-' || root === '') return undefined; // Chrome has not populated this dump yet.
          const document = /^id#=(\d+) rootWebArea\b/u.exec(root)?.[1];
          assert(document && root.includes(` name='${genericTitle}'`) && root.includes(` url='${current}'`),
            `AX inspector must return the exact Space root, got ${JSON.stringify(root)}`);
          const named = (line: string) => line.includes(` name='${createOffer}'`);
          return { host, document, link: lines.some(line => /\blink /u.test(line) && named(line)), named: lines.some(named) };
        }
        async function readyOfferAX(stage: string, positive = false) {
          const deadline = AbortSignal.timeout(2700);
          const missing = () => assert.fail(`${stage}: missing coherent Space AX root${positive ? ' with authorized CTA' : ''}`);
          const expired = delay(2700, undefined, { ref: false }).then(missing);
          while (!deadline.aborted) {
            const ax = await Promise.race([offerAX(), expired]);
            if (ax && (!positive || (ax.link && ax.named))) return ax;
            // Open a fresh inspector document for each attempt, never reuse a dump.
            await delay(40);
          }
          return missing();
        }
        const samples = await watchRestore(page, path, title, '/', createOffer);
        const heading = '这个空间还没有请求';
        const panel = page.locator('main .panel').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
        const offer = panel.getByRole('link', { name: createOffer, exact: true });
        assert.equal((await page.goto(current))?.status(), 200);
        assert.equal(await offer.getAttribute('href'), '/');
        assert.equal(await page.locator(disclosure).getByText('新增：已登记', { exact: true }).count(), 1);
        const ax = await readyOfferAX('original AX calibration', true);
        await offer.focus();
        const original = await offer.evaluate(link => {
          const { x, y, width, height } = link.getBoundingClientRect();
          return { origin: performance.timeOrigin, visible: link.checkVisibility() && width > 0 && height > 0,
            focus: document.activeElement === link, hit: link.contains(document.elementFromPoint(x + width / 2, y + height / 2)) };
        });
        assert(original.visible && original.focus && original.hit);
        const [home] = await Promise.all([
          page.waitForResponse(r => r.url() === `${empty.origin}/` && r.request().isNavigationRequest()),
          page.keyboard.press('Enter'),
        ]);
        assert.equal(home.status(), 200);
        assert.equal(home.request().method(), 'GET');
        assert.equal(await page.locator('#desk-create select[name="target"]').inputValue(), '');
        assert.equal(await page.locator('#desk-create #draft').inputValue(), '');

        // This Space has no reply right to withdraw; its exact read right and session survive.
        empty.revokeReply(id);
        assert(await empty.auth.authenticate(token));
        const neutral = await restore('Back', original.origin, 200, { f: empty, page, path, samples, async checkAX() {
          const observed = await readyOfferAX('held original Space');
          assert.deepEqual(observed, { ...ax, link: false, named: false },
            'the original Space renderer and AX document must exclude the CTA before fresh headers');
          t.diagnostic(`held original Space AX host ${ax.host}, root ${ax.document}: CTA absent`);
        } });
        assert(!(await neutral.text()).includes(createOffer));
        await panel.getByText('这个空间目前没有可见请求。', { exact: true }).waitFor();
        assert.equal(await offer.count(), 0);
        const access = page.locator(disclosure);
        await access.locator('summary').press('Enter');
        await access.getByText('Desk 中读取：已通过', { exact: true }).waitFor();
        await access.getByText('新增：未登记', { exact: true }).waitFor();
        const freshAX = await readyOfferAX('fresh read-only Space');
        assert(!freshAX.link && !freshAX.named, 'fresh read-only Space must exclude the CTA from AX');
        assert.deepEqual(empty.requests.filter(({ kind }) => kind === 'navigation').map(r => [r.method, r.path, r.status]),
          [['GET', path, 200], ['GET', '/', 200], ['GET', path, 200]]);
        assert(empty.requests.every(request => request.method === 'GET' && request.command === undefined));
        for (const request of empty.requests.filter(request => request.path === path)) {
          assert(request.operations.some(operation => operation.kind === 'tasks' && operation.channel === id));
          assert.equal(request.sdkMeCalls, 0);
        }
        assert.deepEqual(await inventory(), []);
        assert.deepEqual(empty.writeCalls, []);
        assert.deepEqual(unexpected, []);
      } finally {
        try { await context.close(); } finally { await empty.joinPages(); }
      }
    });
  } finally {
    try { await browser.close(); } finally { await f.joinPages(); }
  }
});
