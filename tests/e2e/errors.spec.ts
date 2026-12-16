import assert from 'node:assert/strict';
import { once } from 'node:events';
import { unlink } from 'node:fs/promises';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { BoardError } from '@vercel/board';
import type { BrowserContext, CDPSession, ConsoleMessage, Locator, Page, Response as BrowserResponse } from 'playwright';
import { captureDeskSurface, deliveryName, deskLoopback, fillCreate, launchDeskEvidenceBrowser, nativeDeskFiles,
  openPausedDeskPage, useDeskCookie, type PausedDeskPage } from '../support/desk-loopback.js';

const homeEnd = Buffer.from('\n<hr hidden id="desk-home-complete-v1">');
const fetchHome = ({ method, kind, path }: { method: string; kind: string; path: string }) =>
  method === 'GET' && kind === 'fetch' && path === '/';
const trialText = '  本页试写  \n第二行  \n 尾部空格  ';
const readRetryMarker = '?desk-read-retry=1';

function readReplayResponse(page: Page, origin: string, path: string) {
  return page.waitForResponse((response) => {
    const request = response.request();
    return response.url() === origin + path + readRetryMarker && request.method() === 'GET' &&
      request.isNavigationRequest() && request.resourceType() === 'document';
  });
}

async function ordinaryReadError(response: BrowserResponse, status: 429 | 503, retryAfter: string | null, armed: boolean) {
  assert.equal(response.status(), status);
  assert.equal(await response.headerValue('retry-after'), retryAfter);
  assert.equal(await response.headerValue('cache-control'), 'private, no-store');
  assert.equal(await response.headerValue('referrer-policy'), 'no-referrer');
  assert.equal(await response.headerValue('set-cookie'), null);
  assert.equal(await response.headerValue('location'), null);
  const csp = await response.headerValue('content-security-policy') ?? '';
  assert.doesNotMatch(csp, /connect-src/u);
  assert.match(csp, /form-action 'none'/u);
  const html = await response.text();
  assert.doesNotMatch(html, /desk-home-complete-v1|data-context=|data-csrf=|<form\b|<nav\b|private upstream|download/u);
  assert.match(html, /稍后可用浏览器刷新[\s\S]*href="\/">回到首页/u);
  assert.equal(html.includes('id="desk-read-retry-complete"'), armed);
}

async function observeNativeReadLifecycle(page: Page) {
  await page.addInitScript(() => {
    addEventListener('pageshow', (event) => {
      if (event.isTrusted) performance.mark('desk-test-show', { detail: event.persisted });
    });
    addEventListener('online', (event) => {
      if (event.isTrusted) performance.mark('desk-test-online');
    });
  });
}

async function nativeReadShow(page: Page, after?: { origin: number; at: number }) {
  const observed = await page.waitForFunction((previous) => {
    const mark = performance.getEntriesByName('desk-test-show', 'mark').at(-1) as PerformanceMark | undefined;
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const origin = performance.timeOrigin;
    if (!mark || !navigation || (previous && previous.origin === origin && previous.at === mark.startTime)) return;
    return { at: mark.startTime, origin, persisted: mark.detail === true, type: navigation.type,
      entry: (window as Window & { navigation?: { currentEntry?: { url?: string } } }).navigation?.currentEntry?.url };
  }, after);
  const sample = await observed.jsonValue();
  assert(sample);
  return sample;
}

async function nativeReadOnline(page: Page) {
  const before = await page.evaluate(() => performance.getEntriesByName('desk-test-online', 'mark').length);
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.context().setOffline(false);
  await page.waitForFunction((count) => performance.getEntriesByName('desk-test-online', 'mark').length > count, before);
}

async function navigationStart(session: CDPSession) {
  const { metrics } = await session.send('Performance.getMetrics');
  const start = metrics.find(({ name }) => name === 'NavigationStart')?.value;
  assert(start !== undefined && start > 0);
  return start;
}

async function observe<T>(label: string, pending: Promise<T>) {
  return Promise.race([pending, once(AbortSignal.timeout(5000), 'abort').then(() => assert.fail(label))]);
}

async function state(page: Page, name: string) {
  await page.locator(`#home-surface[data-state=${name}]:has(#content:not([aria-busy]))`).waitFor();
}

async function ready(page: Page, previous?: string) {
  const except = previous ? `:not([data-observed-at="${previous}"])` : '';
  const last = page.locator(`#home-surface[data-state=ready]:has(#content:not([aria-busy])) #home-last[data-observed-at]${except}`);
  await last.waitFor();
  return (await last.getAttribute('data-observed-at'))!;
}

async function background(page: Page, ms: number, code: number) {
  const url = page.url();
  const next = page.waitForResponse((r) => r.url() === url && r.request().method() === 'GET' && r.request().resourceType() === 'fetch');
  await page.clock.runFor(ms);
  const response = await next;
  assert.equal(response.status(), code);
  assert.equal(await response.finished(), null);
  return response;
}

async function inputTrial(page: Page) {
  await page.getByRole('button', { name: '导出 CSV 时中文乱码' }).tap();
  const draft = page.locator('textarea#draft');
  assert.equal(await draft.inputValue(), '导出 CSV 时中文乱码');
  await draft.press('Control+a');
  await page.keyboard.insertText(trialText);
  await draft.press('Control+Home');
  for (let i = 0; i < 4; i++) await draft.press('Shift+ArrowRight');
  const node = await draft.elementHandle();
  assert(node);
  return async () => {
    assert.deepEqual(await node.evaluate((textarea) => {
      const el = textarea as HTMLTextAreaElement;
      return [el === document.getElementById('draft'), el.value, el === document.activeElement, el.selectionStart, el.selectionEnd];
    }), [true, trialText, true, 0, 4]);
    assert.equal(await draft.count(), 1);
    assert.equal(await page.locator('form').count(), 0);
  };
}

async function withdraw(page: Page, type: string, last: string | undefined) {
  await state(page, type);
  assert.equal(await page.locator('#home-nav nav, #home-filters, .inbox, #board-title, .card').count(), 0);
  assert.equal(await page.locator('#home-last').getAttribute('data-observed-at'), last ?? null);
  if (!last) assert.equal(await page.locator('#home-last').innerText(), '尚未完成读取');
  assert((await page.locator('#home-explanation').innerText()).includes('自动重试'));
}

type Phase = 'headers' | 'body';
type AttemptEvent = {
  name: string; now: number; deadline?: number; due?: number; failures?: number; aborted?: boolean; disposed?: boolean; hex?: string;
};

/** CDP observations only: no Promise wrapper, altered signal or paused debugger. */
async function observeAttempts(page: Page, cdp: CDPSession, observeBytes = false) {
  const prefix = 'Desk attempt trace ';
  const trace: AttemptEvent[] = [];
  const events = new Set<(event: AttemptEvent) => void>();
  page.on('console', (message) => {
    const text = message.text();
    if (!text.startsWith(prefix)) return;
    const event = JSON.parse(text.slice(prefix.length)) as AttemptEvent;
    trace.push(event);
    for (const invoke of events) invoke(event);
  });
  const scripts: { scriptId: string; startLine: number; url: string }[] = [];
  cdp.on('Debugger.scriptParsed', (event) => scripts.push(event));
  await cdp.send('Debugger.enable');
  let scriptId: string | undefined;
  for (const script of scripts.filter(({ url }) => url === page.url())) {
    const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId: script.scriptId });
    if (!scriptSource.includes('async function refresh(now)')) continue;
    scriptId = script.scriptId;
    const lines = scriptSource.split('\n');
    for (const [statement, name, expression, condition] of [
      ['owner = attempt;', 'dispatch', 'deadline:attempt.deadline', 'true'],
      ['const bytes = await response.arrayBuffer();', 'body', 'deadline:attempt.deadline', 'true'],
      ['attempt.expired = true;', 'expiry', 'deadline:attempt.deadline', 'true'],
      ['if (disposed) return;', 'wake', 'disposed,due:nextAttemptAt', 'true'],
      ['timer = setTimeout(wake, Math.ceil(Math.max(0, at - performance.now())));', 'arm', 'disposed,due:at', 'true'],
      ["if (current(attempt)) failed('unavailable', null);", 'catch', 'aborted:attempt.abort.signal.aborted,disposed,due:nextAttemptAt,failures:failuresSeen', 'true'],
      ['owner = undefined;', 'release', 'aborted:attempt.abort.signal.aborted,disposed,due:nextAttemptAt,failures:failuresSeen', 'true'],
      ['if (!owner) void refresh(now);', 'blocked', 'due:nextAttemptAt,failures:failuresSeen', '!!owner'],
    ] as const) {
      const line = lines.findIndex((source) => source.trim() === statement);
      assert(line >= 0, `locate ${name} observation in the running script`);
      await cdp.send('Debugger.setBreakpoint', {
        location: { scriptId, lineNumber: script.startLine + line, columnNumber: lines[line]!.indexOf(statement) },
        condition: `${condition} && (console.debug(${JSON.stringify(prefix)}+JSON.stringify({name:'${name}',now:performance.now(),${expression}})),false)`,
      });
    }
    if (observeBytes) {
      // Inspect the ArrayBuffer that the app already consumed. DevTools' network body may normalize a textual BOM.
      const line = lines.findIndex((source) => source.trim() === 'const bytes = await response.arrayBuffer();') + 1;
      await cdp.send('Debugger.setBreakpoint', {
        location: { scriptId, lineNumber: script.startLine + line, columnNumber: lines[line]!.indexOf('if') },
        condition: `console.debug(${JSON.stringify(prefix)}+JSON.stringify({name:'wire',now:performance.now(),hex:new Uint8Array(bytes).toHex()})),false`,
      });
    }
    break;
  }
  assert(scriptId, 'running Home controller script available through CDP');
  return {
    trace,
    async event(name: string, predicate: (event: AttemptEvent) => boolean = () => true) {
      const select = (event: AttemptEvent) => event.name === name && predicate(event);
      const previous = trace.find(select);
      if (previous) return previous;
      const pending = Promise.withResolvers<AttemptEvent>();
      const receive = (event: AttemptEvent) => { if (select(event)) pending.resolve(event); };
      events.add(receive);
      try { return await observe(`missing ${name} controller observation`, pending.promise); } finally { events.delete(receive); }
    },
  };
}

/** Only E1.deadline-before installs this latch; hold delivery of the exact native rejection, never the native transport. */
async function holdNextHomeCancellation(context: BrowserContext, url: string, selectedPhase: Phase, relay?: string) {
  await context.addInitScript(({ url, selectedPhase, relay }) => {
    if (location.href !== url) return;
    const installed = 'desk-test-cancellation-installed';
    if (sessionStorage.getItem(installed)) return;
    sessionStorage.setItem(installed, '1');
    const originalFetch = window.fetch;
    const originalBody = Response.prototype.arrayBuffer;
    const delivery = Promise.withResolvers<void>();
    const events: string[] = [];
    let ordinal = 0;
    let signal: AbortSignal | null | undefined;
    let selectedResponse: Response | undefined;
    let native: Promise<unknown> | undefined;
    let application: Promise<unknown> | undefined;
    let rejection: unknown;
    function observeCancellation<T>(pending: Promise<T>) {
      native = pending;
      const forwarded = pending.then((value) => {
        events.push('unexpected-native-success');
        return value;
      }, async (reason: unknown) => {
        if (!signal?.aborted || !(reason instanceof DOMException) || reason.name !== 'AbortError') {
          events.push('unexpected-native-rejection');
          throw reason;
        }
        rejection = reason;
        events.push('native-settled');
        console.debug('Desk selected native cancellation settled');
        await delivery.promise;
        events.push('application-settlement-delivered');
        throw reason;
      });
      application = forwarded;
      void forwarded.catch(() => {}); // Own the observation while also leaving the rejection for the controller's own await.
      return forwarded;
    }
    window.fetch = function (...args: Parameters<typeof fetch>) {
      const promise = Reflect.apply(originalFetch, this, args) as Promise<Response>;
      const [input, init] = args;
      const requested = input instanceof Request ? input.url : new URL(String(input), location.href).href;
      if (requested !== url || location.href !== url || (init?.method ?? 'GET') !== 'GET' || ++ordinal !== 1) return promise;
      signal = init?.signal;
      events.push('fetch-entered');
      signal?.addEventListener('abort', () => events.push('abort'), { once: true });
      if (selectedPhase === 'headers') return observeCancellation(promise);
      void promise.then((response) => { selectedResponse = response; }, () => {});
      return promise;
    };
    Response.prototype.arrayBuffer = function (...args: Parameters<Response['arrayBuffer']>) {
      const pending = Reflect.apply(originalBody, this, args) as Promise<ArrayBuffer>;
      if (this !== selectedResponse) return pending;
      events.push('body-entered');
      return observeCancellation(pending);
    };
    const control = {
      snapshot: () => [...events],
      async releaseAndJoin() {
        delivery.resolve();
        const results = await Promise.allSettled([native, application]);
        return results.every((result) => result.status === 'rejected' && result.reason === rejection);
      },
      restore() { window.fetch = originalFetch; Response.prototype.arrayBuffer = originalBody; },
    };
    Reflect.set(window, 'deskCancellationEvidence', control);
    if (relay) {
      // The departing renderer can answer independently of DevTools execution-context selection during navigation.
      const channel = new BroadcastChannel(relay);
      channel.addEventListener('message', async ({ data }) => {
        if (data !== 'release') return;
        channel.close();
        const shell = document.getElementById('home-surface')!;
        const cloak = [shell.hidden, shell.inert, shell.contains(document.activeElement)];
        const exactRejection = await control.releaseAndJoin();
        control.restore();
        console.debug('Desk disposed delivery ' + JSON.stringify({ cloak, exactRejection, events }));
      });
    }
  }, { url, selectedPhase, relay });
}

async function inRealm<T>(cdp: CDPSession, objectId: string, functionDeclaration: string) {
  const { result, exceptionDetails } = await cdp.send('Runtime.callFunctionOn', {
    objectId, functionDeclaration, returnByValue: true, awaitPromise: true,
  });
  assert(!exceptionDetails, exceptionDetails?.exception?.description ?? exceptionDetails?.text);
  return result.value as T;
}

test('W.errors: serial Home recovery, elapsed deadlines and local presentation', { timeout: 150_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    await t.test('[EV06.replay] E0 W.errors: authorized initial 429 and 503 recover; initial missing, outer error and interrupted record do not', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
      const { page, context } = h;
      try {
        const path = '/?assistant=unoffered';
        for (const [fault, code, title, width] of [
          ['throttled', 429, 'Board 让我们稍等一下', 1440], ['unavailable', 503, '暂时无法读取', 390],
        ] as const) {
          f.changeFault(fault);
          const response = await page.goto(f.origin + path);
          assert.equal(response?.status(), code);
          assert((await response!.body()).subarray(-homeEnd.length).equals(homeEnd));
          await withdraw(page, fault, undefined);
          assert.equal(await page.locator('#home-state').innerText(), title);
          assert.equal(await page.locator('#draft').count(), 0);
          assert.equal(page.url(), f.origin + path);
          await captureDeskSurface(page, `i3f-e0-initial-${fault}`, width);
          f.changeFault(undefined);
          f.advanceRead(1000);
          const previousCount = h.requests.length;
          await page.clock.runFor(999);
          assert.equal(h.requests.length, previousCount);
          const received = await background(page, 1, 200);
          assert((await received.body()).subarray(-homeEnd.length).equals(homeEnd));
          await ready(page);
          assert.equal(page.url(), f.origin + '/?assistant=~none');
          assert.equal(h.requests.at(-1)?.document, h.requests.at(-2)?.document);
        }
        for (const [fault, code, trim] of [
          [undefined, 200, homeEnd.length], [undefined, 200, 1], ['unavailable', 503, 1],
        ] as const) {
          f.changeFault(fault);
          const cut = f.rewriteNextPage(({ kind }) => kind === 'navigation',
            (wire) => ({ ...wire, bytes: wire.bytes.subarray(0, -trim) }));
          const received = await page.goto(f.origin + path);
          assert.equal(received?.status(), code);
          const original = (await cut).bytes;
          assert(original.subarray(-homeEnd.length).equals(homeEnd));
          assert((await received!.body()).equals(original.subarray(0, -trim)));
          const count = h.requests.length;
          await page.clock.runFor(70_000);
          assert.equal(h.requests.length, count);
          assert.equal(page.url(), f.origin + path);
          assert.equal(await page.locator('#home-last').getAttribute('data-observed-at'), null);
          assert.equal(await page.locator('#home-last').innerText(), '尚未完成读取');
          assert.doesNotMatch(await page.locator('#home-explanation').innerText(), /自动重试/u);
        }
        f.changeFault(undefined);
        const outer = f.pauseSessionLookup(f.tokens.empty, 1, true);
        const pending = page.goto(f.origin);
        void pending.catch(() => {});
        try { await observe('initial outer error auth lookup', outer.entered); } finally { outer.release(); }
        assert.equal((await pending)?.status(), 503);
        await page.getByRole('link', { name: '重新读取' }).waitFor();
        let before = h.requests.length;
        await page.clock.runFor(70_000);
        assert.equal(h.requests.length, before);
        await context.clearCookies();
        assert.equal((await page.goto(f.origin))?.status(), 404);
        await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        before = h.requests.length;
        await page.clock.runFor(70_000);
        assert.equal(h.requests.length, before);
        assert.deepEqual(h.errors, []);
      } finally { await context.close(); await f.joinPages(); }
    });

    await t.test('[EV06.replay] E1 W.errors: local delays 1/2/4/8/16/30/30, no new request from early or pending signals', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
      const { page, context } = h;
      try {
        await page.goto(f.origin);
        const last = await ready(page);
        f.changeFault('unavailable');
        await background(page, 2000, 503);
        await withdraw(page, 'unavailable', last);
        for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
          const before = h.requests.length;
          await page.clock.runFor(delay - 1);
          await page.getByRole('button', { name: '重试读取' }).press('Enter');
          await page.getByRole('button', { name: '重试读取' }).press('Space');
          await page.evaluate(() => { dispatchEvent(new Event('online')); dispatchEvent(new Event('online')); });
          assert.equal(h.requests.length, before);
          const hold = f.holdPage(fetchHome, 'headers');
          const next = page.waitForResponse((r) => r.request().resourceType() === 'fetch');
          void next.catch(() => {});
          try {
            await page.clock.runFor(1);
            const held = await observe('eligible backoff request held at headers', hold.entered);
            assert.equal(held.wire.status, 503);
            await page.locator('#content[aria-busy=true]').waitFor({ state: 'attached' });
            await page.evaluate(() => dispatchEvent(new Event('online')));
            await page.getByRole('button', { name: '重试读取' }).press('Enter');
            assert.equal(h.requests.length, before + 1);
          } finally { hold.release(); }
          assert.equal((await next).status(), 503);
          await withdraw(page, 'unavailable', last);
        }
        f.changeFault(undefined);
        const before = h.requests.length;
        await page.clock.runFor(29_999);
        assert.equal(h.requests.length, before);
        await background(page, 1, 200);
        await ready(page, last);
        await background(page, 2000, 200);
        assert.equal(h.requests.length, before + 2);
        assert.deepEqual(h.errors, []);
        t.diagnostic('1/2/4/8/16/30/30 + capped recovery; all requests same-document GETs');
      } finally { await context.close(); await f.joinPages(); }
    });

    for (const signal of ['manual', 'online'] as const) {
      await t.test(`[EV06.replay] E1.idle-eligible.${signal} W.errors: the signal wins and cancels the queued timer`, async (t) => {
        const f = await deskLoopback(t, { replay: true });
        const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
        const { page, context, requests } = h;
        const cdp = await context.newCDPSession(page);
        try {
          await page.goto(f.origin);
          const last = await ready(page);
          const record = await observeAttempts(page, cdp);
          // Model a timer callback queued behind an eligible event. Move only this
          // callback, not elapsed time, the app's deadline or the native transport.
          await page.evaluate(() => {
            const set = window.setTimeout;
            Reflect.set(window, 'setTimeout', (handler: TimerHandler, delay?: number, ...args: unknown[]) => {
              if (typeof handler === 'function' && handler.name === 'wake' && delay === 1000) {
                window.setTimeout = set;
                return set(handler, delay + 1, ...args);
              }
              return set(handler, delay, ...args);
            });
          });
          f.changeFault('unavailable');
          await background(page, 2000, 503);
          await withdraw(page, 'unavailable', last);
          const failure = await record.event('arm', ({ now, due }) => due === now + 1000);
          f.changeFault(undefined);
          await page.clock.runFor(1000);
          assert.equal(requests.length, 2);
          const held = f.holdPage(fetchHome, 'headers');
          try {
            const response = page.waitForResponse((r) => r.request().resourceType() === 'fetch');
            void response.catch(() => {});
            const button = page.getByRole('button', { name: '重试读取' });
            if (signal === 'manual') await button.press('Enter');
            else await page.evaluate(() => dispatchEvent(new Event('online')));
            await observe('eligible signal dispatch before queued timer', held.entered);
            assert.equal((await record.event('dispatch', ({ now }) => now >= failure.due!)).now, failure.due);
            await record.event('wake', ({ now }) => now === failure.due);
            const wakes = record.trace.filter(({ name }) => name === 'wake').length;
            await page.clock.runFor(1);
            assert.equal(record.trace.filter(({ name }) => name === 'wake').length, wakes);
            await button.press('Enter');
            await page.evaluate(() => dispatchEvent(new Event('online')));
            assert.equal(requests.length, 3);
            held.release();
            assert.equal((await response).status(), 200);
            await ready(page, last);
            assert.deepEqual(requests.map(({ kind, document }) => [kind, document]),
              [['document', 1], ['fetch', 1], ['fetch', 1]]);
            assert.deepEqual(h.errors, []);
          } finally { held.release(); }
          t.diagnostic(`${signal}: dispatched at ${failure.due}; queued callback at ${failure.due! + 1} did not enter wake`);
        } finally { await cdp.detach(); await context.close(); await f.joinPages(); }
      });
    }

    for (const phase of ['headers', 'body'] as const) {
      await t.test(`[EV06.replay] E1.settlement-before.${phase} / E1.late-server.${phase} W.errors: unmodified native abort, retry at due, server joins separately`, async (t) => {
        const f = await deskLoopback(t, { replay: true });
        const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
        const { page, context } = h;
        const held = f.holdPage(fetchHome, phase);
        const cdp = await context.newCDPSession(page);
        try {
          await page.goto(f.origin);
          const original = await ready(page);
          const record = await observeAttempts(page, cdp);
          const canceled = page.waitForEvent('requestfailed', (r) => r.resourceType() === 'fetch');
          void canceled.catch(() => {});
          await page.clock.runFor(2000);
          const server = await observe(`server ${phase} hold`, held.entered);
          const dispatch = await record.event('dispatch');
          if (phase === 'body') await record.event('body');
          else assert(!record.trace.some(({ name }) => name === 'body'));
          await page.clock.runFor(9999);
          assert.equal(h.requests.length, 2);
          assert.equal(await page.locator('#content').getAttribute('aria-busy'), 'true');
          await page.getByText('正在读取本地 Board…', { exact: true }).waitFor();
          await captureDeskSurface(page, `i3f-e1-pending-${phase}`, phase === 'body' ? 390 : 1440);
          await page.clock.runFor(1);
          const expiry = await record.event('expiry');
          assert.equal(expiry.now - dispatch.now, 10_000);
          assert.match((await canceled).failure()?.errorText ?? '', /ERR_ABORTED/u);
          assert.equal((await record.event('catch')).aborted, true);
          const settled = await record.event('release');
          assert.equal(settled.now, expiry.now);
          assert.equal(settled.due, expiry.now + 1000);
          assert.equal(settled.failures, 1);
          await withdraw(page, 'unavailable', original);
          assert.equal(server.request.status, undefined, 'aborted browser did not join server');
          await page.clock.runFor(999);
          assert.equal(h.requests.length, 2);
          await background(page, 1, 200);
          const current = await ready(page, original);
          assert.equal(server.request.status, undefined);
          held.release();
          await f.joinPages();
          assert.equal(server.request.status, 200);
          assert.equal(server.request.closed, true);
          assert.equal(await page.locator('#home-last').getAttribute('data-observed-at'), current);
          assert.equal(h.requests.length, 3);
          await page.clock.runFor(1999);
          assert.equal(h.requests.length, 3);
          assert.equal(record.trace.filter(({ name }) => name === 'expiry').length, 1);
          assert.deepEqual(h.errors, []);
          t.diagnostic(JSON.stringify(record.trace));
        } finally {
          held.release();
          await cdp.detach();
          await context.close();
          await f.joinPages();
        }
      });

      for (const disposed of [false, true]) {
        const variant = `${phase}${disposed ? '-disposed' : ''}`;
        await t.test(`[EV06.replay] E1.deadline-before.${variant} W.errors: matching rejection delivery ${disposed ? 'cannot wake disposed old realm' : 'wakes the eligible controller once'}`, async (t) => {
          const f = await deskLoopback(t, { replay: true });
          const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
          const { page, context } = h;
          const url = f.origin + '/';
          const relay = disposed ? `desk-cancellation-${variant}` : undefined;
          await holdNextHomeCancellation(context, url, phase, relay);
          const bridge = disposed ? await context.newPage() : undefined;
          if (bridge) assert.equal((await bridge.goto(f.origin + '/absent'))?.status(), 404);
          const bridgeOffset = h.requests.length;
          const sendDelivery = async () => bridge!.evaluate((name) => {
            const channel = new BroadcastChannel(name!);
            channel.postMessage('release');
            channel.close();
          }, relay);
          const held = f.holdPage(fetchHome, phase);
          const cdp = await context.newCDPSession(page);
          let realm: string | undefined;
          let destination: { release: () => void } | undefined;
          let keypress: Promise<void> | undefined;
          let relayReceipt: Promise<ConsoleMessage> | undefined;
          const release = () => inRealm<boolean>(cdp, realm!, 'function(){return this.deskCancellationEvidence.releaseAndJoin()}');
          const snapshot = () => inRealm<string[]>(cdp, realm!, 'function(){return this.deskCancellationEvidence.snapshot()}');
          let joined = false;
          try {
            await page.goto(url);
            const last = await ready(page);
            realm = (await cdp.send('Runtime.evaluate', { expression: 'window' })).result.objectId;
            assert(realm);
            const record = await observeAttempts(page, cdp);
            const native = page.waitForEvent('console', (message) => message.text() === 'Desk selected native cancellation settled');
            void native.catch(() => {});
            await page.clock.runFor(2000);
            const origin = await observe('selected server response hold', held.entered);
            const dispatch = await record.event('dispatch');
            const entries = phase === 'body' ? ['fetch-entered', 'body-entered'] : ['fetch-entered'];
            if (phase === 'body') await record.event('body');
            assert.deepEqual(await snapshot(), entries);
            await page.clock.runFor(10_000);
            await native;
            const expiry = await record.event('expiry');
            assert.equal(expiry.now - dispatch.now, 10_000);
            assert.deepEqual(await snapshot(), [...entries, 'abort', 'native-settled']);
            await withdraw(page, 'unavailable', last);
            await page.clock.runFor(999);
            assert.equal(record.trace.filter(({ name }) => name === 'blocked').length, 0);
            await page.clock.runFor(1);
            const blocked = await record.event('blocked');
            assert.equal(blocked.due, expiry.now + 1000);
            assert.equal(blocked.now, blocked.due);
            assert.equal(blocked.failures, 1);
            await page.clock.runFor(250);
            assert.equal(record.trace.filter(({ name }) => name === 'blocked').length, 1);
            assert(!record.trace.some(({ name }) => name === 'catch' || name === 'release'));
            assert.equal(h.requests.length - bridgeOffset, 2);
            assert.equal(origin.request.status, undefined);
            const elapsed = blocked.now + 250;
            if (disposed) {
              const loading = f.holdPage(({ kind, path }) => kind === 'navigation' && path === '/', 'headers');
              destination = loading;
              const nav = page.waitForResponse((response) => response.request().isNavigationRequest());
              void nav.catch(() => {});
              const delivered = page.waitForEvent('console', (message) => message.text().startsWith('Desk disposed delivery '));
              relayReceipt = delivered;
              void delivered.catch(() => {});
              await page.getByRole('link', { name: '重新加载页面' }).focus();
              keypress = page.keyboard.press('Enter');
              void keypress.catch(() => {});
              const replacement = await observe('separately held replacement navigation', loading.entered);
              t.diagnostic(`${variant}: replacement GET arrived with old controller blocked`);
              assert.equal(replacement.request.kind, 'navigation');
              await observe('send timer-free relay from the independent control page', sendDelivery());
              const receipt = await delivered;
              t.diagnostic(`${variant}: old renderer received release during held navigation`);
              assert.deepEqual(JSON.parse(receipt.text().slice('Desk disposed delivery '.length)), {
                cloak: [true, true, false], exactRejection: true,
                events: [...entries, 'abort', 'native-settled', 'application-settlement-delivered'],
              });
              joined = true;
              const settled = await record.event('release');
              assert.equal(settled.disposed, true);
              assert.equal(settled.due, blocked.due);
              assert.equal(settled.failures, 1);
              assert.equal(settled.now, elapsed);
              const releaseIndex = record.trace.indexOf(settled);
              assert(!record.trace.slice(releaseIndex + 1).some(({ name }) => name === 'wake' || name === 'arm'),
                `disposed settlement must not notify or arm the old scheduler: ${JSON.stringify(record.trace)}`);
              const mainDocument = bridgeOffset + 1;
              assert.deepEqual(h.requests.slice(bridgeOffset).map(({ kind, document }) => [kind, document]),
                [['document', mainDocument], ['fetch', mainDocument], ['document', mainDocument + 1]]);
              assert.equal(record.trace.filter(({ name }) => name === 'dispatch').length, 1);
              assert.equal(origin.request.status, undefined);
              loading.release();
              assert.equal((await nav).status(), 200);
              await ready(page);
              await background(page, 2000, 200);
              assert.equal(h.requests.at(-1)?.document, mainDocument + 1);
            } else {
              const retry = page.waitForResponse((r) => r.request().resourceType() === 'fetch');
              void retry.catch(() => {});
              assert.equal(await release(), true);
              joined = true;
              assert.deepEqual(await snapshot(), [...entries, 'abort', 'native-settled', 'application-settlement-delivered']);
              const settled = await record.event('release');
              assert.equal(settled.due, blocked.due);
              assert.equal(settled.failures, 1);
              assert.equal(settled.now, elapsed);
              assert.equal((await retry).status(), 200);
              await ready(page, last);
              assert.equal((await record.event('dispatch', (event) => event.now > expiry.now)).now, elapsed);
              assert.equal(h.requests.length, 3);
              assert.equal(origin.request.status, undefined);
              await inRealm(cdp, realm, 'function(){this.deskCancellationEvidence.restore()}');
            }
            held.release();
            await f.joinPages();
            assert.equal(origin.request.status, 200);
            assert.equal(record.trace.filter(({ name }) => name === 'expiry').length, 1);
            assert.deepEqual(h.errors, []);
            t.diagnostic(`${variant} native rejection held behind application latch; ${JSON.stringify(record.trace)}`);
          } finally {
            try {
              if (realm && !joined) {
                if (destination) {
                  await observe('teardown delivery from relay', sendDelivery());
                  if (relayReceipt) await observe('join teardown delivery receipt', relayReceipt);
                } else {
                  // Advance the real deadline if a prerequisite failed before native abort.
                  await observe('teardown abort', page.clock.runFor(10_000));
                  await observe('teardown client join', release());
                }
              }
            } finally {
              destination?.release();
              held.release();
              try {
                if (keypress) await observe('join native key press', Promise.allSettled([keypress]));
              } finally {
                await cdp.detach();
                await context.close();
                await f.joinPages();
              }
            }
          }
        });
      }
    }

    await t.test('[EV06.replay] E1.late-server.sdk W.errors: real held SDK detail and closing scan settle after browser cancellation', async (t) => {
      const f = await deskLoopback(t, {
        replay: true,
        observePageTransport: fetchHome,
      });
      const token = f.tokens.otherIssuer;
      const stores = ['primary:before', 'primary:missing', 'alternate:before', 'alternate:present'];
      const { first } = f.replay!;
      const held = f.pauseAfterDetail(fetchHome, first.id);
      let openingPage: Promise<PausedDeskPage> | undefined;
      let cdp: CDPSession | undefined;
      try {
        openingPage = openPausedDeskPage(browser, f.origin, token);
        const { page, context, requests, errors } = await observe('open Home browser context', openingPage);
        cdp = await observe('attach Home attempt observer', context.newCDPSession(page));
        assert.equal((await page.goto(f.origin, { timeout: 5000 }))?.status(), 200);
        const last = await ready(page);
        const record = await observe('Home attempt observer', observeAttempts(page, cdp));
        const failed = page.waitForEvent('requestfailed', (r) =>
          r.url() === `${f.origin}/` && r.method() === 'GET' && r.resourceType() === 'fetch');
        void failed.catch(() => {});
        await observe('advance to Home dispatch', page.clock.runFor(2000));
        const dispatch = await record.event('dispatch');
        const trace = await observe('real post-detail SDK barrier', held.entered);
        let joined = false;
        const originalHandler = f.joinPages().then(() => { joined = true; });
        assert(trace.operations.some(({ kind, rootId }) => kind === 'detail' && rootId === first.id));
        const opening = trace.polls[0]!;
        assert.deepEqual(opening.query, { channel: f.spaces.shared.id, after: opening.cursor, all: true, wait: 0 });
        assert(trace.whenClosed);
        assert.equal(trace.polls.length, 1);
        assert.equal(trace.auth.length, 1);
        assert(trace.auth[0]?.token === token);
        assert.deepEqual(trace.auth[0].stores, stores);
        assert.equal(dispatch.deadline, dispatch.now + 10_000);
        const now = await observe('read the paused Home clock', page.evaluate(() => performance.now()));
        const tick = dispatch.deadline - now - 1;
        assert(tick > 0);
        await observe('advance to one millisecond before deadline', page.clock.runFor(tick));
        assert.equal(await page.locator('#content').getAttribute('aria-busy'), 'true');
        assert(!record.trace.some(({ name }) => name === 'expiry'));
        await observe('advance to exact Home deadline', page.clock.runFor(1));
        const expiry = await record.event('expiry');
        assert.equal(expiry.now, dispatch.deadline);
        assert.match((await observe('native Home request failure', failed)).failure()?.errorText ?? '', /ERR_ABORTED/u);
        await observe('canceled Home server response closed', trace.whenClosed);
        assert.equal((await record.event('catch')).aborted, true);
        const settled = await record.event('release');
        assert.equal(settled.failures, 1);
        assert.equal(settled.now, expiry.now);
        assert.equal(settled.due, expiry.now + 1000);
        await withdraw(page, 'unavailable', last);
        assert.equal(trace.status, undefined);
        assert.equal(trace.polls.length, 1);
        assert.equal(trace.headersAttempted, false);
        assert.equal(trace.forwarding, undefined);
        assert.equal(trace.auth.length, 1);
        assert.equal(joined, false, 'closing the response did not settle the held handler');
        const home = page.locator('#home-surface');
        held.release();
        await observe('join original Home handler after held SDK detail', originalHandler);
        assert.equal(trace.polls.length, 2);
        assert.equal(trace.auth.length, 2);
        assert.deepEqual(trace.polls[1], opening, 'exact closing poll at the unchanged cursor');
        assert.deepEqual(trace.auth.map(({ token }) => token), [token, token], 'original cookie used again after acquisition');
        assert.deepEqual(trace.auth.map(({ stores }) => stores), [stores, stores]);
        assert.equal(trace.status, undefined);
        assert.equal(trace.headersAttempted, false);
        assert.equal(trace.forwarding, undefined);
        await withdraw(page, 'unavailable', last);
        await observe('advance to one millisecond before retry', page.clock.runFor(999));
        assert.equal(requests.length, 2);
        await observe('fresh Home retry completes', background(page, 1, 200));
        const retryDispatch = await record.event('dispatch', (event) => event.now > dispatch.now);
        assert.equal(retryDispatch.now, settled.due);
        await ready(page, last);
        assert.equal(requests.length, 3);
        const root = home.locator(`[aria-labelledby=board-title] a[href="${first.href}"]`);
        assert.deepEqual(await root.allTextContents(), [first.title]);
        await observe('join fresh Home handler and forward', f.joinPages());
        const retry = f.requests.at(-1)!;
        assert.equal(retry.id, trace.id + 1);
        assert.deepEqual(retry.polls, [opening, opening]);
        assert.equal(retry.auth.length, 2);
        assert(retry.auth.every((attempt) => attempt.token === token));
        assert.deepEqual(retry.auth.map(({ stores }) => stores), [stores, stores]);
        assert.equal(retry.status, 200);
        assert.equal(record.trace.filter(({ name }) => name === 'expiry').length, 1);
        assert.deepEqual(errors, []);
      } finally {
        held.release();
        try {
          if (cdp) await observe('detach Home attempt observer', cdp.detach());
        } finally {
          try {
            if (openingPage) await observe('close Home browser context', openingPage.then(
              ({ context }) => context.close(), () => { /* The helper closes a partially opened context. */ },
            ));
          } finally {
            await observe('join Home page work at teardown', f.joinPages());
          }
        }
      }
    });

    await t.test('[EV06.replay] E1.wire W.errors: clean EOF and structurally invalid complete frames only withdraw projection', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
      const { page, context } = h;
      const cdp = await context.newCDPSession(page);
      try {
        await page.goto(f.origin);
        const last = await ready(page);
        const input = await inputTrial(page);
        const oldContext = await page.locator('#home-surface').getAttribute('data-context');
        const oldTitle = await page.title();
        const oldHistory = await page.evaluate(() => history.length);
        const replacements = await page.evaluateHandle(() => {
          // Observe the real history call without altering its outcome.
          const replace = history.replaceState;
          let count = 0;
          history.replaceState = function (...args) {
            count++;
            return Reflect.apply(replace, this, args);
          };
          return () => count;
        });
        const record = await observeAttempts(page, cdp, true);
        await useDeskCookie(context, f.tokens.reader);
        const cut = (bytes: Buffer) => bytes.subarray(0, -homeEnd.length);
        function change(from: string | RegExp, to: string) {
          return (bytes: Buffer) => {
            const html = bytes.toString('utf8');
            const changed = html.replace(from, to);
            assert.notEqual(changed, html);
            return Buffer.from(changed);
          };
        }
        const trialSection = '<section><textarea id="draft"></textarea></section>';
        const variants = [
          { name: 'missing modes', fault: undefined, code: 200,
            transform: change(/<div class="modes">.*?<\/div>/u, ''), complete: true },
          { name: 'duplicate region', fault: undefined, code: 200,
            transform: change('<div id="home-trial">', '<div id="home-trial"></div><div id="home-trial">'), complete: true },
          { name: 'misowned region', fault: undefined, code: 200,
            transform: change(/(<div id="home-nav">[\s\S]*?<\/nav><\/div>)(?=\n<main)/u, '<div>$1</div>'), complete: true },
          { name: 'missing filter control', fault: undefined, code: 200,
            transform: change(/<label class="mine">.*?<\/label>/u, ''), complete: true },
          { name: 'status with text', fault: 'unavailable' as const, code: 503,
            transform: change('<div id="home-trial"></div>', '<div id="home-trial">不应接受的内容</div>'), complete: true },
          { name: 'status with extra main child', fault: 'unavailable' as const, code: 503,
            transform: change('<div class="content" id="content"></div>',
              '<div class="content" id="content"></div><section>意外结果</section>'), complete: true },
          { name: 'ready with misplaced trial', fault: undefined, code: 200,
            transform: change(/(<section class="stack" aria-labelledby="board-title">)/u, '$1' + trialSection), complete: true },
          { name: 'ready with duplicate draft', fault: undefined, code: 200,
            transform: change(/(<section class="stack" aria-labelledby="board-title">)([\s\S]*?<div id="home-trial">)<\/div>/u,
              `$1${trialSection}$2${trialSection}</div>`), complete: true },
          { name: 'ready EOF', fault: undefined, code: 200, transform: cut, complete: false },
          { name: 'duplicate record', fault: undefined, code: 200,
            transform: (bytes: Buffer) => Buffer.concat([homeEnd, bytes]), complete: true },
          { name: 'trailing bytes', fault: undefined, code: 200,
            transform: (bytes: Buffer) => Buffer.concat([bytes, Buffer.from('\n')]), complete: false },
          { name: 'status EOF', fault: 'unavailable' as const, code: 503, transform: cut, complete: false },
        ];
        for (const [index, variant] of variants.entries()) {
          f.changeFault(variant.fault);
          const original = f.rewriteNextPage(fetchHome, (wire) => ({ ...wire, bytes: variant.transform(wire.bytes) }));
          const response = await background(page, [2000, 1000, 2000, 4000, 8000, 16000][index] ?? 30000, variant.code);
          const source = await original;
          assert(source.bytes.subarray(-homeEnd.length).equals(homeEnd));
          assert(!source.bytes.includes(Buffer.from(`data-context="${oldContext}"`)), variant.name);
          if (variant.code === 200) assert(source.bytes.includes(Buffer.from(f.replay!.first.href)));
          const body = await response.body();
          assert(!body.equals(source.bytes), variant.name);
          assert.equal(body.subarray(-homeEnd.length).equals(homeEnd), variant.complete, variant.name);
          await record.event('wire', ({ hex }) => hex === body.toString('hex'));
          await withdraw(page, 'unavailable', last);
          await input();
          assert.equal(await page.locator('#home-surface').getAttribute('data-context'), oldContext);
          assert.equal(await page.evaluate(() => history.length), oldHistory);
          assert.equal(await replacements.evaluate((count) => count()), 0, variant.name);
          assert.equal(await page.title(), oldTitle, variant.name);
          assert.equal(page.url(), f.origin + '/');
        }
        await captureDeskSurface(page, 'i3f-e1-invalid-wire-retained-trial');
        await replacements.dispose();
        await background(page, 30000, 503);
        await withdraw(page, 'unavailable', undefined);
        assert.equal(await page.locator('#draft').count(), 0);
        assert.notEqual(await page.locator('#home-surface').getAttribute('data-context'), oldContext);
        f.changeFault(undefined);
        await background(page, 30000, 200);
        await ready(page, last);
        assert.equal(await page.locator('#draft').count(), 0);
        assert.equal(await page.getByRole('link', { name: f.replay!.first.title }).count(), 1);
        assert.deepEqual(h.errors, []);
      } finally { await cdp.detach(); await context.close(); await f.joinPages(); }
    });

    await t.test('[EV06.replay] E2 W.errors: separate 61-second read hold, local minimum, invalid and missing HTTP metadata', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
      const { page, context } = h;
      let delay = 61;
      const throttle = () => f.setOperationFault(({ kind, channel }) => {
        if (kind === 'poll' && channel === f.spaces.empty.id) throw new BoardError('rate_limited', 'private upstream', 429, { retryAfter: delay });
      });
      try {
        await page.goto(f.origin);
        const last = await ready(page);
        throttle();
        f.advanceRead(0.5);
        assert.equal(await (await background(page, 2000, 429)).headerValue('retry-after'), '61');
        await withdraw(page, 'throttled', last);
        await captureDeskSurface(page, 'i3f-e2-throttled-320', 320);
        const before = h.requests.length;
        await page.clock.runFor(30_000);
        await page.getByRole('button', { name: '重试读取' }).press('Enter');
        await page.evaluate(() => dispatchEvent(new Event('online')));
        f.advanceRead(60_999);
        f.publishConnect();
        const early = await f.get('/', f.tokens.empty);
        assert.equal(early.headers.get('retry-after'), '1');
        assert.deepEqual(f.requests.at(-1)?.operations, []);
        await page.clock.runFor(30_999);
        assert.equal(h.requests.length, before);
        f.advanceRead(1);
        f.setOperationFault();
        const task = await f.replay!.create('empty', '限流解除后首次应用');
        await background(page, 1, 200);
        await ready(page, last);
        await page.getByRole('link', { name: task.title }).waitFor();
        delay = 0;
        for (const value of ['0', undefined, '1, 2', '-1', '1.5', '1000000', 'Wed, 21 Oct 2015 07:28:00 GMT']) {
          const last = await ready(page);
          throttle();
          const forwarded = f.rewriteNextPage(fetchHome, (wire) => {
            delete wire.headers['Retry-After'];
            if (value !== undefined) wire.headers['Retry-After'] = value;
            return wire;
          });
          const received = await background(page, 2000, 429);
          assert.equal(await received.headerValue('retry-after'), value ?? null);
          await forwarded;
          await withdraw(page, 'throttled', last);
          const before = h.requests.length;
          await page.clock.runFor(999);
          assert.equal(h.requests.length, before);
          f.setOperationFault();
          await background(page, 1, 200);
          await ready(page, last);
        }
        assert.deepEqual(h.errors, []);
      } finally { await context.close(); await f.joinPages(); }
    });

    await t.test('[EV06.replay] E3 W.errors: genuine watermark lag before initial task selection, then current ready', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
      const channel = f.spaces.empty.id;
      const old = await f.sdk.threads({ channel });
      const task = await f.replay!.create('empty', '水位追上后可见');
      f.setSummaryReader(() => Promise.resolve(old));
      try {
        assert.equal((await h.page.goto(f.origin))?.status(), 503);
        await withdraw(h.page, 'stale', undefined);
        assert.equal(await h.page.locator('#draft').count(), 0);
        assert(!f.requests.at(-1)?.operations.some(({ kind }) => kind === 'tasks'));
        await captureDeskSurface(h.page, 'i3f-e3-first-load-stale-390', 390);
        f.setSummaryReader((query) => f.sdk.threads(query));
        await background(h.page, 1000, 200);
        await ready(h.page);
        await h.page.getByRole('link', { name: task.title }).waitFor();
        const ops = f.requests.at(-1)!.operations.map(({ kind }) => kind);
        assert(ops.indexOf('summaries') >= 0 && ops.indexOf('summaries') < ops.indexOf('tasks'));
        assert.deepEqual(h.errors, []);
      } finally { await h.context.close(); await f.joinPages(); }
    });

    await t.test('[EV06.replay] E4.denial-wire W.errors: cutoff, BOM and another generic 404 retain input; exact S1 bytes clear and stop', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
      const { context, page } = h;
      const cdp = await context.newCDPSession(page);
      try {
        const fixed = await f.get('/absent');
        const expected = Buffer.from(await fixed.arrayBuffer());
        await page.goto(f.origin);
        const last = await ready(page);
        const delivered = await observeAttempts(page, cdp, true);
        let previousWire = -1;
        const wireBytes = async () => {
          const wire = await delivered.event('wire', (event) => event.now > previousWire);
          previousWire = wire.now;
          assert(wire.hex);
          return Buffer.from(wire.hex, 'hex');
        };
        const input = await inputTrial(page);
        const contextId = await page.locator('#home-surface').getAttribute('data-context');
        await context.clearCookies();
        const variants = [
          (bytes: Buffer) => bytes.subarray(0, bytes.indexOf(Buffer.from('</h1>')) + '</h1>'.length),
          (bytes: Buffer) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]),
        ];
        for (const [index, variant] of variants.entries()) {
          const full = f.rewriteNextPage(fetchHome, (wire) => ({ ...wire, bytes: variant(wire.bytes) }));
          await background(page, index === 0 ? 2000 : 1000, 404);
          assert((await full).bytes.equals(expected));
          assert((await wireBytes()).equals(variant(expected)), `native EOF bytes for denial variant ${index}`);
          await withdraw(page, 'unavailable', last);
          await input();
          assert.equal(await page.locator('#home-surface').getAttribute('data-context'), contextId);
        }
        await useDeskCookie(context, f.tokens.empty);
        const outer = f.pauseSessionLookup(f.tokens.empty, 1, true);
        const generic = f.rewriteNextPage(fetchHome, (wire) => ({ ...wire, status: 404 }));
        const next = background(page, 2000, 404);
        void next.catch(() => {});
        try { await observe('selected outer authentication fault', outer.entered); } finally { outer.release(); }
        await next;
        const different = await generic;
        assert.equal(different.status, 503);
        assert(!different.bytes.equals(expected));
        assert((await wireBytes()).equals(different.bytes));
        assert.equal(different.headers['Content-Security-Policy'], fixed.headers.get('content-security-policy'));
        await withdraw(page, 'unavailable', last);
        await input();
        await context.clearCookies();
        const final = await background(page, 4000, 404);
        assert(expected.equals(await wireBytes()));
        for (const header of ['cache-control', 'content-type', 'content-security-policy', 'referrer-policy', 'x-content-type-options']) {
          assert.equal(await final.headerValue(header), fixed.headers.get(header));
        }
        await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        assert.equal(await page.locator('#home-surface, #draft, #home-last').count(), 0);
        const before = h.requests.length;
        await page.clock.runFor(90_000);
        assert.equal(h.requests.length, before);
        await captureDeskSurface(page, 'i3f-e4-definitive-denial-320', 320);
        assert.deepEqual(h.errors, []);
      } finally { await cdp.detach(); await context.close(); await f.joinPages(); }
    });

    await t.test('[EV06.replay] E4.auth-ordinal W.errors: actual final original-cookie lookup wins over ready or failure', async (t) => {
      for (const count of [0, 1, 2]) {
        // Each subcase owns a fresh real auth store and a different document.
        await t.test(`final ordinal for ${count} acquisitions`, async (t) => {
          const f = await deskLoopback(t, { replay: true });
          const token = count === 2 ? f.tokens.reader : f.tokens.empty;
          const h = await openPausedDeskPage(browser, f.origin, token);
          const { page, context } = h;
          if (count === 0) f.removeSpace(f.spaces.empty.id);
          const ordinal = count === 2 ? 3 : 2;
          const hold = f.pauseRequestLookup(fetchHome, ordinal);
          try {
            await page.goto(f.origin);
            await ready(page);
            const response = page.waitForResponse((r) => r.request().resourceType() === 'fetch');
            void response.catch(() => {});
            await page.clock.runFor(2000);
            const trace = await observe('actual final auth lookup', hold.entered);
            assert.equal(trace.auth.length, ordinal);
            assert(trace.auth.every((entry) => entry.token === token), 'original browser cookie checked throughout');
            assert.equal(new Set(trace.polls.map(({ query }) => query?.channel)).size, count);
            await f.auth.revokeSession(token);
            hold.release();
            assert.equal((await response).status(), 404);
            await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
            assert.deepEqual(trace.auth.at(-1)?.stores, [
              'primary:before', 'primary:missing', 'alternate:before', 'alternate:missing', 'wrong-scope:before', 'wrong-scope:missing',
            ]);
            assert.equal(trace.auth.length, ordinal);
            assert.deepEqual(h.errors, []);
          } finally { hold.release(); await context.close(); await f.joinPages(); }
        });
      }
    });

    await t.test('[EV06.replay] E4 / E5 W.errors: a different valid cookie on a ready reread replaces even an admitted trial island', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
      const { context, page } = h;
      try {
        await page.goto(f.origin);
        const last = await ready(page);
        await inputTrial(page);
        const old = await page.locator('#draft').elementHandle();
        assert(old);
        const initial = await page.locator('#home-surface').getAttribute('data-context');
        const replacement = await f.newEmptySession();
        assert(replacement !== f.tokens.empty, 'fixture issued a different opaque cookie for the same principal');
        await useDeskCookie(context, replacement);
        await background(page, 2000, 200);
        await ready(page, last);
        assert.equal(await old.evaluate((node) => node.isConnected), false);
        assert.equal(await page.locator('#draft').inputValue(), '');
        assert.notEqual(await page.locator('#home-surface').getAttribute('data-context'), initial);
        const trace = f.requests.at(-1)!;
        assert(trace.auth.every(({ token }) => token === replacement), 'the next read used only the new cookie');
        assert.deepEqual(h.requests.map(({ kind, document }) => [kind, document]), [['document', 1], ['fetch', 1]]);
        assert.deepEqual(h.errors, []);
      } finally { await context.close(); await f.joinPages(); }
    });

    await t.test('[EV06.replay] E5 trial-input / E6 W.errors: same B2 node, text, focus and selection through four failures and populated recovery', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty);
      const { page, context } = h;
      try {
        await page.goto(f.origin);
        const last = await ready(page);
        const input = await inputTrial(page);
        await input();
        f.changeFault('unavailable');
        await background(page, 2000, 503);
        await withdraw(page, 'unavailable', last);
        await input();
        await captureDeskSurface(page, 'i3f-e5-retained-trial-unavailable-1440');
        f.changeFault(undefined);
        f.setOperationFault(({ kind }) => { if (kind === 'poll') throw new BoardError('rate_limited', 'private detail', 429, { retryAfter: 0 }); });
        await background(page, 1000, 429);
        await withdraw(page, 'throttled', last);
        await input();
        f.setOperationFault();
        const channel = f.spaces.empty.id;
        const old = await f.sdk.threads({ channel });
        const task = await f.replay!.create('empty', '试写保留，新请求可见');
        const fixtureWrites = f.writeCalls.slice();
        f.setSummaryReader(() => Promise.resolve(old));
        await background(page, 2000, 503);
        await withdraw(page, 'stale', last);
        assert(!f.requests.at(-1)?.operations.some(({ kind }) => kind === 'tasks'));
        await input();
        await captureDeskSurface(page, 'i3f-e5-retained-trial-stale-390', 390);
        f.setSummaryReader((query) => f.sdk.threads(query));
        await context.setOffline(true);
        const native = page.waitForEvent('requestfailed', (r) => r.resourceType() === 'fetch');
        await page.clock.runFor(4000);
        assert.match((await native).failure()?.errorText ?? '', /ERR_INTERNET_DISCONNECTED/u);
        await withdraw(page, 'unavailable', last);
        await input();
        await context.setOffline(false);
        await background(page, 8000, 200);
        await ready(page, last);
        await input();
        await page.getByRole('region', { name: '看板 1' }).getByRole('link', { name: task.title }).waitFor();
        assert.equal(await page.getByRole('heading', { name: '还没有请求' }).count(), 0);
        assert.equal(await page.getByText(/这个页面不会发送请求/u).count(), 1);
        await captureDeskSurface(page, 'i3f-e5-populated-with-trial-320', 320);
        for (const path of ['/', '/?state=completed']) {
          await page.goto(f.origin + path);
          await ready(page);
          assert.equal(await page.locator('#draft').count(), 0);
        }
        assert(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
        assert.deepEqual(h.errors, []);
        assert.equal(f.byteCalls.length, 0);
        assert.deepEqual(f.writeCalls, fixtureWrites);
      } finally { await context.close(); await f.joinPages(); }
    });

    await t.test('[EV06.replay] E6.non-Home W.errors: no recovery envelope, connect permission or automatic GET', async (t) => {
      const f = await deskLoopback(t, { connect: true, agents: true, delivery: true });
      const { urls, tokens } = f;
      const h = await openPausedDeskPage(browser, f.origin, tokens.reader);
      const { page, context } = h;
      try {
        const paths = [[urls.shared, 200], [urls.active, 200], [urls.finished, 200], [urls.setup, 200],
          [urls.connections, 200], [urls.sharing, 200], ['/absent', 404], [`${urls.active}/attachments/unissued`, 404]] as const;
        async function staticPage(path: string, status: number) {
          const response = await page.goto(f.origin + path);
          assert.equal(response?.status(), status, path);
          assert.doesNotMatch((await response!.headerValue('content-security-policy')) ?? '', /connect-src/u, path);
          assert.equal(await response!.headerValue('retry-after'), null, path);
          const bytes = await response!.body();
          assert(!bytes.includes(homeEnd) && !bytes.includes(Buffer.from('data-context=')), path);
          const offset = h.requests.length;
          await page.evaluate(() => dispatchEvent(new Event('online')));
          await page.clock.runFor(65_000);
          assert.equal(h.requests.length, offset, path);
        }
        for (const [path, status] of paths) await staticPage(path, status);
        await useDeskCookie(context, f.agents!.tokens.list);
        await staticPage(f.agents!.urls.assistants, 200);
        await useDeskCookie(context, f.agents!.tokens.instruction);
        await staticPage(f.agents!.urls.guide, 200);
        await useDeskCookie(context, tokens.reader);
        f.changeFault('unavailable');
        await staticPage(urls.setup, 503); // Same SDK 503 on an excluded protected sibling.
        f.changeFault(undefined);
        // This OPTIONS navigation is rejected by the actual route before any authentication/SDK work.
        const methodPath = f.origin + '/?view=list';
        await page.route(methodPath, (route) => route.continue({ method: 'OPTIONS' }), { times: 1 });
        await staticPage('/?view=list', 405);
        assert.equal(f.requests.at(-1)?.method, 'OPTIONS');
        assert.deepEqual(f.requests.at(-1)?.operations, []);
        assert(h.requests.every(({ kind }) => kind === 'document'));
        assert.equal(f.byteCalls.length, 0);
        const data = f.delivery!;
        await staticPage(data.path, 200);
        const file = page.getByRole('link', { name: deliveryName, exact: true }).first();
        const href = (await file.getAttribute('href'))!;
        const beforeDownload = h.requests.length;
        const beforeListener = f.requests.length;
        const event = page.waitForEvent('download');
        await file.press('Enter');
        const download = await event;
        assert.equal(download.url(), f.origin + href);
        assert.equal(download.suggestedFilename(), deliveryName);
        assert.equal(await download.failure(), null);
        assert.equal(page.url(), f.origin + data.path);
        assert.equal(await page.locator('#loading').textContent(), '');
        assert.equal(h.requests.length, beforeDownload, 'native download is not a Playwright navigation or fetch');
        assert.deepEqual(f.requests.slice(beforeListener).map(({ path, method, kind }) => [path, method, kind]),
          [[href, 'GET', 'navigation']]);
        const bytes = await f.get(href, tokens.reader);
        assert.equal(bytes.status, 200);
        assert.equal(bytes.headers.get('content-security-policy'), "sandbox; default-src 'none'");
        assert.equal(bytes.headers.get('content-type'), 'application/octet-stream');
        assert.match(bytes.headers.get('content-disposition') ?? '', /^attachment; filename="download"; filename\*=UTF-8''/u);
        assert.equal(bytes.headers.get('retry-after'), null);
        assert(!Buffer.from(await bytes.arrayBuffer()).includes(homeEnd));
        assert.equal(f.byteCalls.length, 2);
        assert.deepEqual(h.errors, []);
      } finally { await context.close(); await f.joinPages(); }
    });
  } finally { await browser.close(); }
});

test('D31 S1.read-retry E6 W.errors: one native GET, fresh exact Board facts and current session', { timeout: 45_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t, true);
  try {
    for (const scenario of ['429 space recovers', '503 detail recovers', '429 zero', 'revoked', 'permanent', 'departure and history'] as const) {
      await t.test(scenario, async (t) => {
        const f = await deskLoopback(t, { readRecovery: true });
        const { origin, urls, tokens, spaces } = f;
        const token = tokens.reader;
        const path = scenario === '429 space recovers' ? urls.shared : urls.active;
        const marked = path + readRetryMarker;
        const root = urls.active.split('/').at(-1)!;
        const readback = () => f.sdk.thread(root, { after: root });
        const boardBefore = await readback();
        const writesBefore = f.writeCalls.slice();
        // Playwright Clock replaces getEntriesByType with an empty result. Keep Chrome's clock and navigation API.
        const h = await openPausedDeskPage(browser, origin, token, undefined, 'native');
        const { page, context } = h;
        const status = scenario.startsWith('429') || scenario === 'permanent' ? 429 : 503;
        const seconds = status === 429 && scenario !== '429 zero' ? 3 : 1;
        const providerSeconds = scenario === '429 zero' ? 2 : seconds;
        const retryAfter = status === 429 ? String(scenario === '429 zero' ? 0 : seconds) : null;
        const fault = status === 429 ? new BoardError('rate_limited', 'private upstream limit', 429, { retryAfter: providerSeconds }) :
          new BoardError('backend_unavailable', 'private upstream availability', 503);
        const fail = () => f.setOperationFault(({ kind, channel }, trace) => {
          if ((trace?.path === path || trace?.path === marked) && kind === 'poll' && channel === spaces.shared.id) throw fault;
        });
        const browserWire = () => h.requests.map(({ path, method, kind, document }) => [path, method, kind, document]);
        const serverWire = () => f.requests.map(({ path, method, kind, status }) => [path, method, kind, status]);
        const activity = () => [browserWire(), serverWire(), f.operations.slice()];
        const quiet = async () => {
          const observed = activity();
          await wait(seconds * 1000 + 100);
          assert.deepEqual(activity(), observed);
        };
        try {
          await observeNativeReadLifecycle(page);
          const cdp = await context.newCDPSession(page);
          await cdp.send('Performance.enable');
          const fixedDenial = scenario === 'revoked' ? await f.get('/absent', token) : undefined;
          const offset = f.requests.length;
          fail();
          const zero = scenario === '429 zero' ? f.pauseRequestLookup(({ path: url }) => url === path, 2) : undefined;
          // Observe the actual server hold before it publishes Retry-After: 0.
          const pending = page.goto(origin + path);
          if (zero) {
            try { await observe('429 with elapsed provider hold never reached the session recheck', zero.entered); f.advanceRead(2000); }
            finally { zero.release(); }
          }
          const initial = await pending;
          await ordinaryReadError(initial!, status, retryAfter, true);
          const firstShow = await nativeReadShow(page);
          assert.deepEqual([firstShow.type, firstShow.persisted, firstShow.entry], ['navigate', false, origin + path]);
          const firstStart = await navigationStart(cdp);
          assert.deepEqual(browserWire(), [[path, 'GET', 'document', 1]]);
          assert.deepEqual(serverWire().slice(offset), [[path, 'GET', 'navigation', status]]);
          const first = f.requests.at(-1)!;
          assert.deepEqual(first.auth.map((read) => read.token), [token, token]);
          assert.deepEqual(first.operations.map(({ kind, channel }) => [kind, channel]), [['poll', spaces.shared.id]]);
          assert.equal(await page.locator('#desk-read-retry').getAttribute('data-seconds'), String(seconds));

          if (scenario === 'departure and history') {
            await page.getByRole('link', { name: '回到首页' }).focus();
            const homeUrl = origin + '/';
            const destination = f.holdPage(({ path, method, kind }) => path === '/' && method === 'GET' && kind === 'navigation', 'headers');
            // Use the same event as h.requests, whose listener is already registered on this context.
            const receipt = context.waitForEvent('request', {
              predicate: (request) => request.url() === homeUrl && request.method() === 'GET' &&
                request.resourceType() === 'document' && request.isNavigationRequest() && request.frame() === page.mainFrame(),
              timeout: 5000,
            });
            const loaded = page.waitForURL(homeUrl, { waitUntil: 'load', timeout: 6000 });
            const enter = page.keyboard.press('Enter');
            const leave = Promise.all([loaded, enter]);
            const assertDepartureTrace = () => {
              assert.deepEqual(browserWire(), [[path, 'GET', 'document', 1], ['/', 'GET', 'document', 2]]);
              assert.deepEqual(serverWire().slice(offset).map(([url, method, kind]) => [url, method, kind]),
                [[path, 'GET', 'navigation'], ['/', 'GET', 'navigation']]);
            };
            try {
              const [, home] = await Promise.race([
                Promise.all([receipt, observe('Home destination not held', destination.entered)]),
                leave.then(() => assert.fail('Home loaded before the header hold was observed')),
              ]);
              assert.equal(page.url(), origin + path);
              assert.equal(home.request.path, '/');
              assertDepartureTrace();
              await quiet();
            } finally {
              destination.release();
              await Promise.allSettled([receipt, loaded, enter]);
            }
            await leave;
            assertDepartureTrace();

            const backOffset = [h.requests.length, f.requests.length, f.operations.length] as const;
            await page.goBack();
            const back = await nativeReadShow(page, firstShow);
            assert.equal(page.url(), origin + path);
            assert.equal(back.entry, origin + path);
            await page.getByRole('heading', { name: '暂时无法读取' }).waitFor();
            await nativeReadOnline(page);
            await quiet();
            const expectedBack = back.persisted ? [] : [[path, 'GET', 'navigation', 503]];
            assert.equal(back.type, back.persisted ? 'navigate' : 'back_forward');
            assert.deepEqual(serverWire().slice(backOffset[1]), expectedBack);
            assert.deepEqual(browserWire().slice(backOffset[0]), back.persisted ? [] : [[path, 'GET', 'document', 3]]);
            const selectedPoll = [['poll', spaces.shared.id]];
            assert.deepEqual(f.operations.slice(backOffset[2]).map(({ kind, channel }) => [kind, channel]), back.persisted ? [] : selectedPoll);

            const reloadOffset = [h.requests.length, f.requests.length, f.operations.length] as const;
            const reloaded = await page.reload();
            await ordinaryReadError(reloaded!, 503, null, true);
            assert.equal((await nativeReadShow(page, back)).type, 'reload');
            await quiet();
            assert.deepEqual(serverWire().slice(reloadOffset[1]), [[path, 'GET', 'navigation', 503]]);
            assert.deepEqual(browserWire().slice(reloadOffset[0]), [[path, 'GET', 'document', reloadOffset[0] + 1]]);
            assert.deepEqual(f.operations.slice(reloadOffset[2]).map(({ kind, channel }) => [kind, channel]), selectedPoll);

            const forwardOffset = [h.requests.length, f.requests.length, f.operations.length] as const;
            const homeResponse = page.waitForResponse((r) => r.url() === origin + '/' && r.request().isNavigationRequest());
            const [, forwardResponse] = await Promise.all([page.goForward(), homeResponse]);
            assert.equal(forwardResponse.status(), 200);
            await ready(page);
            const forward = await nativeReadShow(page);
            assert(['reload', 'back_forward'].includes(forward.type));
            assert.equal(page.url(), origin + '/');
            await quiet();
            assert.deepEqual(serverWire().slice(forwardOffset[1]), [['/', 'GET', 'navigation', 200]]);
            assert.deepEqual(browserWire().slice(forwardOffset[0]), [['/', 'GET', 'document', forwardOffset[0] + 1]]);
            const homeOperations = f.requests.at(-1)!.operations;
            assert(homeOperations.length > 0 && homeOperations.some(({ kind, channel }) => kind === 'poll' && channel === spaces.shared.id));
            assert.deepEqual(f.operations.slice(forwardOffset[2]), homeOperations);
            t.diagnostic(`departure: Home held past deadline; Back ${back.persisted ? 'trusted BFCache (zero GETs)' : 'network back_forward (one GET)'}, reload one GET, Forward Home ${forward.type} one GET`);
          } else {
            if (scenario !== 'permanent') f.setOperationFault();
            if (scenario === 'revoked') f.removeReaderMembership();
            const observed = readReplayResponse(page, origin, path);
            f.advanceRead(seconds * 1000);
            const [retry] = await Promise.all([observed, nativeReadOnline(page)]);
            await page.waitForURL(origin + marked);
            const elapsed = ((await navigationStart(cdp)) - firstStart) * 1000 - firstShow.at;
            assert(elapsed >= seconds * 1000, `retry after ${elapsed.toFixed(3)} ms, expected at least ${seconds * 1000} ms`);
            assert.equal(await retry.headerValue('set-cookie'), null);
            const trace = f.requests.at(-1)!;
            let expected = 200;
            if (scenario === 'revoked') {
              expected = 404;
              assert.deepEqual(await retry.body(), Buffer.from(await fixedDenial!.arrayBuffer()));
              assert.deepEqual(trace.operations, []);
              assert.deepEqual(trace.auth.map((read) => read.token), [token]);
            } else if (scenario === 'permanent') {
              expected = 429;
              await ordinaryReadError(retry, 429, String(seconds), false);
              assert.deepEqual(trace.operations.map(({ kind, channel }) => [kind, channel]), [['poll', spaces.shared.id]]);
              assert.deepEqual(trace.auth.map((read) => read.token), [token, token]);
            } else {
              assert.equal(retry.status(), 200);
              assert.deepEqual(trace.auth.map((read) => read.token), [token, token]);
              assert(trace.operations.length > 1 && trace.operations.every(({ channel }) => channel === spaces.shared.id));
              assert(trace.operations.some(({ kind, rootId }) => kind === 'detail' && rootId === root));
              if (path === urls.shared) {
                const card = page.locator(`.card a[href="${urls.active}"]`);
                assert.equal(await card.textContent(), boardBefore.message.text);
              } else {
                assert.equal(await page.locator('h1').textContent(), boardBefore.message.text);
                assert(await page.getByText(f.values.activeReplyText, { exact: true }).isVisible());
                assert(boardBefore.replies.some(({ text }) => text === f.values.activeReplyText));
              }
            }
            assert.equal(retry.status(), expected);
            assert.deepEqual(browserWire(), [[path, 'GET', 'document', 1], [marked, 'GET', 'document', 2]]);
            assert.deepEqual(serverWire().slice(offset), [[path, 'GET', 'navigation', status], [marked, 'GET', 'navigation', expected]]);
            await quiet();
            t.diagnostic(`native/server: ${path} ${status} → ${marked} ${expected} after ${elapsed.toFixed(1)} ms; ${trace.auth.length} original-session checks, ${trace.operations.length} Board reads`);
          }
          assert.deepEqual(f.byteCalls, []);
          assert.deepEqual(f.writeCalls, writesBefore);
          assert.deepEqual(await readback(), boardBefore);
          assert.deepEqual(h.errors, []);
        } finally { await context.close(); await f.joinPages(); }
      });
    }
  } finally { await browser.close(); }
});

test('D20 W.errors: command framing, binding and scoped CSP on the real reply document', { timeout: 40_000 }, async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose', connect: true, agents: true, delivery: true });
  const browser = await launchDeskEvidenceBrowser(t);
  const { root, other } = f.commands!;
  const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
  const { page } = h;
  const form = page.locator('#desk-reply');
  const submit = form.getByRole('button', { name: '提交补充说明' });
  const check = form.getByRole('button', { name: '检查原提交' });
  const draft = form.locator('textarea');
  const status = form.getByRole('status');
  const text = '  保留补充🙂\n结尾空格  ';
  const phases = () => h.requests.flatMap(({ command }) => command ? [command.phase] : []);
  const fill = async (path = root.path) => {
    const response = await page.goto(f.origin + path);
    assert.equal(response?.status(), 200);
    assert.match((await response?.headerValue('content-security-policy')) ?? '', /connect-src 'self'/u);
    assert.equal(await response?.headerValue('retry-after'), null);
    assert.equal(await page.locator('#home-surface, #desk-home-complete-v1').count(), 0);
    await draft.fill(text);
    await form.getByLabel('不同步这条补充说明').uncheck();
  };
  try {
    await t.test('authorized siblings, denied/error pages and native files do not gain command permissions', async () => {
      const { urls, agents, tokens, delivery } = f;
      async function staticPage(path: string, status: number) {
        const response = await page.goto(f.origin + path);
        assert.equal(response?.status(), status, path);
        const csp = await response!.headerValue('content-security-policy');
        assert.doesNotMatch(csp ?? '', /connect-src/u, path);
        assert.match(csp ?? '', /form-action 'none'/u, path);
        assert.equal(await response!.headerValue('retry-after'), null, path);
        assert.doesNotMatch(await response!.text(), /desk-home-complete-v1|desk-reply|data-csrf=|data-context=/u, path);
        const offset = h.requests.length;
        const serverOffset = f.requests.length;
        await page.evaluate(() => dispatchEvent(new Event('online')));
        await page.clock.runFor(65_000);
        assert.deepEqual(h.requests.slice(offset), [], path);
        assert.deepEqual(f.requests.slice(serverOffset), [], path);
      }
      for (const path of [urls.shared, urls.setup, urls.connections, urls.sharing]) await staticPage(path, 200);
      await useDeskCookie(h.context, agents!.tokens.list);
      await staticPage(agents!.urls.assistants, 200);
      await useDeskCookie(h.context, agents!.tokens.instruction);
      await staticPage(agents!.urls.guide, 200);
      await useDeskCookie(h.context, tokens.reader);
      await staticPage('/absent', 404);
      await staticPage(`${delivery!.path}/attachments/unissued`, 404);
      f.changeFault('unavailable');
      try {
        await staticPage(urls.setup, 503);
        const native = await openPausedDeskPage(browser, f.origin, tokens.reader, f.commands!.paths, 'native');
        try {
          await observeNativeReadLifecycle(native.page);
          const initial = await native.page.goto(f.origin + urls.shared);
          await ordinaryReadError(initial!, 503, null, true);
          const serverOffset = f.requests.length;
          const repeated = await readReplayResponse(native.page, f.origin, urls.shared);
          await ordinaryReadError(repeated, 503, null, false);
          await native.page.waitForURL(f.origin + urls.shared + readRetryMarker);
          await nativeReadOnline(native.page);
          await wait(1100);
          assert.deepEqual(native.requests.map(({ path, method, kind }) => [path, method, kind]),
            [[urls.shared, 'GET', 'document'], [urls.shared + readRetryMarker, 'GET', 'document']]);
          assert.deepEqual(f.requests.slice(serverOffset).map(({ path, method, kind, status }) => [path, method, kind, status]),
            [[urls.shared + readRetryMarker, 'GET', 'navigation', 503]]);
          assert.deepEqual(native.errors, []);
        } finally { await native.context.close(); }
      } finally { f.changeFault(undefined); }
      await fill(delivery!.path);
      const link = page.getByRole('link', { name: deliveryName, exact: true }).first();
      const href = (await link.getAttribute('href'))!;
      const begin = f.requests.length;
      const event = page.waitForEvent('download');
      await link.press('Enter');
      const download = await event;
      assert.equal(download.suggestedFilename(), deliveryName);
      assert.equal(await download.failure(), null);
      assert.deepEqual(f.requests.slice(begin).map(({ path, method, kind }) => [path, method, kind]),
        [[href, 'GET', 'navigation']]);
      const bytes = await f.get(href, tokens.reader);
      assert.equal(bytes.status, 200);
      assert.equal(bytes.headers.get('content-security-policy'), "sandbox; default-src 'none'");
      assert.equal(bytes.headers.get('content-type'), 'application/octet-stream');
      assert.match(bytes.headers.get('content-disposition') ?? '', /^attachment; filename="download"; filename\*=UTF-8''/u);
      assert.equal(bytes.headers.get('retry-after'), null);
      assert(!Buffer.from(await bytes.arrayBuffer()).includes(homeEnd));
      assert.deepEqual(phases(), []);
    });

    await t.test('one prepare under duplicate gestures; clean EOF without suffix cannot send', async () => {
      await fill();
      const selected = ({ path, command }: typeof f.requests[number]) => path === `${root.path}/replies` && command?.phase === 'prepare';
      const hold = f.holdPage(selected, 'headers');
      try {
        await submit.press('Enter');
        await observe('prepare never reached wire', hold.entered);
        await submit.press('Enter');
        assert.deepEqual(phases(), ['prepare']);
        assert.deepEqual(f.writeCalls, []);
      } finally { hold.release(); }
      await status.getByText('已确认补充说明。').waitFor();
      await fill();
      const cut = f.rewriteNextPage(selected, (wire) => {
        const bytes = wire.bytes.subarray(0, wire.bytes.lastIndexOf(',"complete"'));
        return { ...wire, bytes, headers: { ...wire.headers, 'content-length': String(bytes.length) } };
      });
      await submit.press('Enter');
      await observe('truncated prepare never emitted', cut);
      await status.getByText('准备结果未确认；未开始发送。').waitFor();
      assert.deepEqual(phases(), ['prepare', 'send', 'prepare']);
      assert.equal(await draft.inputValue(), text);
      assert.equal(await form.getByLabel('不同步这条补充说明').isChecked(), false);
      assert.deepEqual(f.writeCalls, ['post']);
    });

    for (const field of ['path', 'phase', 'flight', 'context', 'submissionId', 'suffix', 'redirect'] as const) {
      await t.test(`unadmitted send ${field} retains exact intent and only permits explicit check`, async () => {
        await fill();
        const offset = phases().length;
        const emitted = f.rewriteNextPage(({ path, command }) => path === `${root.path}/replies` && command?.phase === 'send', (wire) => {
          if (field === 'redirect') return { ...wire, status: 307, headers: { ...wire.headers, location: `${other.path}/replies` } };
          const raw = JSON.parse(wire.bytes.toString()) as Record<string, unknown>;
          if (field === 'suffix') delete raw.complete;
          else raw[field] = { path: `${other.path}/replies`, phase: 'reconcile', flight: 'c'.repeat(32),
            context: 'd'.repeat(64), submissionId: '00000000-0000-0000-0000-000000000000' }[field];
          const bytes = Buffer.from(JSON.stringify(raw) + '\n');
          return { ...wire, bytes, headers: { ...wire.headers, 'content-length': String(bytes.length) } };
        });
        await submit.press('Enter');
        await observe('send did not produce real response', emitted);
        await status.getByText(/结果未确认/u).waitFor();
        assert.equal(await draft.inputValue(), text);
        assert.equal(await form.getByLabel('不同步这条补充说明').isChecked(), false);
        const pending = await check.elementHandle();
        const liveDraft = await draft.elementHandle();
        assert(pending && liveDraft);
        const quiet = h.requests.length;
        const serverQuiet = f.requests.length;
        await page.evaluate(() => dispatchEvent(new Event('online')));
        await page.clock.runFor(65_000);
        assert.deepEqual(phases().slice(offset), ['prepare', 'send']);
        assert.deepEqual(h.requests.slice(quiet), []);
        assert.deepEqual(f.requests.slice(serverQuiet), []);
        assert(await pending.evaluate((node) => node.isConnected && node === document.querySelector('#desk-reply button[name="checkDraft"]:not([hidden])')));
        assert(await check.isEnabled());
        assert(await liveDraft.evaluate((node) => node.isConnected && node === document.querySelector('#desk-reply textarea')));
        assert.equal(await draft.inputValue(), text);
        assert.equal(await form.getByLabel('不同步这条补充说明').isChecked(), false);
        await check.press('Enter');
        await status.getByText('已确认补充说明。').waitFor();
        const last = h.requests.filter(({ command }) => command).slice(-2);
        assert.equal(last[0]!.command!.submissionId, last[1]!.command!.submissionId);
        assert.equal(last[0]!.document, last[1]!.document);
        assert.deepEqual(phases().slice(offset), ['prepare', 'send', 'reconcile']);
      });
    }

    await t.test('known writer stop and known command denial are not replays', async () => {
      await fill(other.path);
      const writes = f.writeCalls.length;
      f.changeCommandFault(({ kind }, trace) => {
        if (kind === 'me' && trace.command?.phase === 'send') throw new Error('fixture writer unavailable before entry');
      });
      await submit.press('Enter');
      await status.getByText('原提交已停止，未调用发送。').waitFor();
      await check.press('Enter');
      await status.getByText('原提交已停止，未调用发送。').waitFor();
      assert.equal(f.writeCalls.length, writes);
      assert.equal(await form.getByRole('button', { name: '首次发送原提交' }).isVisible(), false);
      f.revokeReply(f.spaces.shared.id);
      await check.press('Enter');
      await page.locator('#protected-surface[hidden][inert]').waitFor({ state: 'attached' });
      assert.equal(await draft.inputValue(), '');
      assert.equal(await form.getAttribute('data-csrf'), null);
      await page.reload();
      assert.equal(await form.count(), 0);
      const response = await page.goto(f.origin + other.path);
      assert.doesNotMatch(await response?.headerValue('content-security-policy') ?? '', /connect-src/u);
      await captureDeskSurface(page, 'd20-reply-write-right-withdrawn', 320);
    });
    assert.deepEqual(h.errors, []);
    t.diagnostic(JSON.stringify(h.requests.filter(({ command }) => command)));
  } finally { await h.context.close(); await f.joinPages(); await f.joinCommands(); await browser.close(); }
});

test('D20 W.errors: native command header/body cancellation owns the same rejected promise through settlement',
  { timeout: 40_000 }, async (t) => {
    const browser = await launchDeskEvidenceBrowser(t);
    try {
      const cases = (['headers', 'body'] as const).flatMap((stage) => [false, true].map((disposed) => ({ stage, disposed })));
      for (const { stage, disposed } of cases) await t.test(`${stage}/${disposed ? 'disposed' : 'live'}`, async (t) => {
        const f = await deskLoopback(t, { commands: 'local-compose' });
        const { other } = f.commands!;
        const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
        const { page } = h;
        const channelName = `d20-rejection-${stage}`;
        const bridge = disposed ? await h.context.newPage() : undefined;
        if (bridge) await bridge.goto(`${f.origin}/absent`);
        await page.addInitScript(({ path, stage, channelName }) => {
          const released = Promise.withResolvers<void>();
          addEventListener('desk-test-release-command-rejection', () => released.resolve(), { once: true });
          const relay = new BroadcastChannel(channelName);
          relay.onmessage = () => { released.resolve(); relay.close(); };
          function latch<T>(promise: Promise<T>) {
            console.debug('D20 native promise entered');
            return promise.catch(async (error: unknown) => {
              if (!(error instanceof DOMException) || error.name !== 'AbortError') throw error;
              console.debug('D20 native promise rejected');
              await released.promise;
              const shell = document.querySelector<HTMLElement>('#protected-surface')!;
              console.debug(`D20 rejection delivery shell ${shell.hidden}/${shell.inert}/${shell.contains(document.activeElement)}`);
              throw error;
            });
          }
          if (stage === 'headers') {
            const native = window.fetch;
            window.fetch = (input, init) => {
              const result = native(input, init);
              return init?.method === 'POST' && typeof input === 'string' && new URL(input).pathname === path &&
                JSON.parse(String(init.body)).phase === 'send' ? latch(result) : result;
            };
          } else {
            const native = Response.prototype.arrayBuffer;
            let commandBodies = 0;
            Response.prototype.arrayBuffer = function () {
              const result = native.call(this);
              return new URL(this.url).pathname === path && ++commandBodies === 2 ? latch(result) : result;
            };
          }
        }, { path: `${other.path}/replies`, stage, channelName });
        const seen = (text: string) => page.waitForEvent('console', { predicate: (m) => m.text() === text });
        const setup = f.holdPage(({ path, command }) => path === `${other.path}/replies` && command?.phase === 'send', stage);
        const check = page.getByRole('button', { name: '检查原提交' });
        const commandPhases = () => h.requests.flatMap(({ command }) => command ? [command.phase] : []);
        let replacement: ReturnType<typeof f.holdPage> | undefined;
        let key: Promise<void> | undefined;
        try {
          await page.goto(f.origin + other.path);
          await page.locator('#reply-text').fill('保留到原 transport 实际结束');
          const entered = seen('D20 native promise entered');
          const rejected = seen('D20 native promise rejected');
          await page.getByRole('button', { name: '提交补充说明' }).press('Enter');
          const { request, wire } = await observe('command did not emit', setup.entered);
          assert.equal(wire.status, 200);
          await entered;
          await page.clock.runFor(10_000);
          await rejected;
          const forwarding = f.joinPages();
          assert.equal(request.forwarding, 'started');
          assert.equal(await check.isEnabled(), false);
          assert.deepEqual(commandPhases(), ['prepare', 'send']);
          const quiet = h.requests.length;
          const serverQuiet = f.requests.length;
          await page.evaluate(() => dispatchEvent(new Event('online')));
          await page.clock.runFor(30_000);
          assert.deepEqual(commandPhases(), ['prepare', 'send']);
          assert.deepEqual(h.requests.slice(quiet), []);
          assert.deepEqual(f.requests.slice(serverQuiet), []);
          const delivered = seen(`D20 rejection delivery shell ${disposed ? 'true/true/false' : 'false/false/true'}`);
          if (disposed) {
            replacement = f.holdPage(({ path, method, kind }) => method === 'GET' && kind === 'navigation' && path === f.urls.shared, 'headers');
            await page.locator('header a[data-read]').focus();
            key = page.keyboard.press('Enter');
            void key.catch(() => {});
            await observe('held replacement navigation', replacement.entered);
            await bridge!.evaluate((name) => {
              const relay = new BroadcastChannel(name);
              relay.postMessage('release');
              relay.close();
            }, channelName);
            await observe('old realm did not settle', delivered);
            assert.deepEqual(commandPhases(), ['prepare', 'send']);
            replacement.release();
            await page.waitForURL(f.origin + f.urls.shared);
          } else {
            await page.locator('#reply-text').focus();
            await page.evaluate(() => dispatchEvent(new Event('desk-test-release-command-rejection')));
            await observe('live realm did not settle', delivered);
            await page.locator('#desk-reply button:not([disabled])').filter({ hasText: '检查原提交' }).waitFor();
            assert.deepEqual(commandPhases(), ['prepare', 'send']);
          }
          const expected = disposed ? [['GET', f.urls.shared]] : [];
          assert.deepEqual(h.requests.slice(quiet).map(({ method, path }) => [method, path]), expected);
          assert.deepEqual(f.requests.slice(serverQuiet).map(({ method, path }) => [method, path]), expected);
          assert.equal(request.forwarding, 'started', 'closing the client did not settle the started forwarding hold');
          setup.release();
          await forwarding;
          assert.equal(request.forwarding, 'settled');
          if (!disposed) {
            await check.press('Enter');
            await page.getByText('已确认补充说明。').waitFor();
            assert.deepEqual(commandPhases(), ['prepare', 'send', 'reconcile']);
            assert.equal(h.requests.at(-1)?.command?.submissionId, request.command?.submissionId);
          }
          assert.deepEqual(f.writeCalls, ['post']);
          assert.deepEqual(h.errors, []);
        } finally {
          replacement?.release();
          setup.release();
          if (key) await Promise.allSettled([key]);
          await h.context.close();
          await f.joinPages();
          await f.joinCommands();
        }
      });
    } finally { await browser.close(); }
  });

test('D20 W.errors: abort before emission closes forwarding but not the entered command', { timeout: 30_000 }, async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const grant = await f.replyGrant(other.path);
  const browser = await launchDeskEvidenceBrowser(t);
  const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
  const { page } = h;
  const held = f.pauseCommand('reply', ({ command }) => command?.phase === 'send');
  try {
    await page.goto(f.origin + other.path);
    await page.locator('#reply-text').fill('entered before departure');
    await page.getByRole('button', { name: '提交补充说明' }).press('Enter');
    const trace = await observe('real reply was not acquired', held.entered);
    const submissionId = trace.command!.submissionId!;
    const failed = page.waitForEvent('requestfailed', { predicate: (request) => request.method() === 'POST' });
    await page.clock.runFor(10_000);
    await failed;
    await observe('unstarted forwarding did not settle on close', f.joinPages());
    let joined = false;
    const joining = f.joinCommands().then(() => { joined = true; });
    assert.equal(trace.forwarding, 'closed-without-forward');
    const response = await f.postReply(other.path, f.tokens.reader, grant, { phase: 'reconcile', submissionId });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).result.kind, 'busy');
    assert.equal(f.requests.at(-1)?.commandOps, undefined);
    assert.equal(joined, false);
    held.release();
    await joining;
    assert.deepEqual(f.writeCalls, ['post']);
    assert.equal((await f.sdk.posted(submissionId)).text, 'entered before departure');
    assert.deepEqual(h.requests.flatMap(({ command }) => command ? [command.phase] : []), ['prepare', 'send']);
    assert.deepEqual(h.errors, []);
  } finally {
    held.release();
    await h.context.close();
    await f.joinPages();
    await f.joinCommands();
    await browser.close();
  }
});

test('D20 W.errors: abort of the winning explicit receipt delivery leaves its same-ID competitor busy', { timeout: 30_000 }, async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const endpoint = `${other.path}/replies`;
  const token = f.tokens.reader;
  const grant = await f.replyGrant(other.path, token);
  const browser = await launchDeskEvidenceBrowser(t);
  const h = await openPausedDeskPage(browser, f.origin, token, f.commands!.paths);
  const { page } = h;
  const held = f.pauseCommand('posted', ({ path, command }) => path === endpoint && command?.phase === 'reconcile');
  const check = page.getByRole('button', { name: '检查原提交' });
  try {
    f.changeCommandFault(({ kind }) => { if (kind === 'reply') throw new Error('reply ACK lost after entry'); });
    await page.goto(f.origin + other.path);
    await page.locator('#reply-text').fill('检查同一次提交');
    await page.getByRole('button', { name: '提交补充说明' }).press('Enter');
    await page.getByRole('status').getByText(/结果未确认/u).waitFor();
    const submissionId = h.requests.find(({ command }) => command?.phase === 'send')!.command!.submissionId!;
    const receipt = [{ kind: 'me' }, { kind: 'posted', id: submissionId },
      { kind: 'receipt', id: other.id, after: other.id, limit: 32 }];
    await check.press('Enter');
    const trace = await observe('explicit check did not acquire the real receipt', held.entered);
    assert.equal(trace.command?.submissionId, submissionId);
    assert.deepEqual(trace.commandOps, receipt.slice(0, 2));
    async function busy() {
      const response = await f.postReply(other.path, token, grant, { phase: 'reconcile', submissionId });
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).result, { kind: 'busy' });
      assert.equal(f.requests.at(-1)?.commandOps, undefined);
    }
    await busy();
    const failed = page.waitForEvent('requestfailed', { predicate: (request) =>
      request.method() === 'POST' && request.url() === f.origin + endpoint });
    await page.clock.runFor(10_000);
    await failed;
    await observe('aborted receipt forwarding did not close', f.joinPages());
    assert.equal(trace.forwarding, 'closed-without-forward');
    let settled = false;
    const joining = f.joinCommands().then(() => { settled = true; });
    await busy();
    assert.equal(settled, false);
    assert.deepEqual(trace.commandOps, receipt.slice(0, 2));
    held.release();
    await joining;
    assert.deepEqual(trace.commandOps, receipt);
    assert.equal(trace.status, undefined);
    assert.equal(trace.forwarding, 'closed-without-forward');
    const offset = h.requests.length;
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.clock.runFor(30_000);
    assert.deepEqual(h.requests.slice(offset), []);
    await check.press('Enter');
    await page.getByText('已确认补充说明。').waitFor();
    assert.deepEqual(f.requests.at(-1)?.commandOps, receipt);
    assert.deepEqual(h.requests.flatMap(({ command }) => command ? [[command.phase, command.submissionId]] : []), [
      ['prepare', undefined], ['send', submissionId], ['reconcile', submissionId], ['reconcile', submissionId],
    ]);
    assert.deepEqual(f.writeCalls, ['post']);
    assert.deepEqual(h.errors, []);
    t.diagnostic(JSON.stringify({ traffic: h.requests, receipt }));
  } finally {
    held.release();
    await h.context.close();
    await f.joinPages();
    await f.joinCommands();
    await browser.close();
  }
});

test('D20 W.errors: in-transit dispatchable snapshot is not a send permit', { timeout: 30_000 }, async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const grant = await f.replyGrant(other.path);
  const browser = await launchDeskEvidenceBrowser(t);
  const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
  const { page } = h;
  const intent = { text: '  原提交只落一次\n尾部  ', noSync: true };
  const phases = () => h.requests.flatMap(({ command }) => command ? [command.phase] : []);
  const endpoint = `${other.path}/replies`;
  const prepared = f.holdPage(({ path, command }) => path === endpoint && command?.phase === 'prepare', 'headers');
  const checked = f.holdPage(({ path, command }) => path === endpoint && command?.phase === 'reconcile', 'headers');
  let ingress: ReturnType<typeof f.pauseIngress> | undefined;
  try {
    await page.goto(f.origin + other.path);
    await page.locator('#reply-text').fill(intent.text);
    await page.getByRole('button', { name: '提交补充说明' }).press('Enter');
    const { wire } = await observe('prepare did not emit', prepared.entered);
    const { submissionId } = JSON.parse(wire.bytes.toString()) as { submissionId: string };
    ingress = f.pauseIngress(({ path, method }) => path === endpoint && method === 'POST');
    prepared.release();
    const delayed = await observe('original send did not reach pre-handler hold', ingress.entered);
    assert.equal(delayed.command, undefined);
    await page.clock.runFor(10_000);
    await page.getByText(/结果未确认/u).waitFor();
    assert.deepEqual(f.writeCalls, []);
    await page.getByRole('button', { name: '检查原提交' }).press('Enter');
    const snapshot = await observe('explicit check did not emit', checked.entered);
    assert.equal(JSON.parse(snapshot.wire.bytes.toString()).result.kind, 'idle-dispatchable');
    assert.equal(snapshot.request.command?.submissionId, submissionId);
    const completed = await f.postReply(other.path, f.tokens.reader, grant, { phase: 'send', submissionId, intent });
    assert.equal(completed.status, 200);
    assert.equal((await completed.json()).result.kind, 'confirmed');
    checked.release();
    const explicit = page.getByRole('button', { name: '首次发送原提交' });
    await explicit.waitFor();
    await page.clock.runFor(65_000);
    assert.deepEqual(phases(), ['prepare', 'send', 'reconcile']);
    await explicit.press('Enter');
    await page.getByText(/结果未确认/u).waitFor();
    assert.equal(f.requests.at(-1)?.command?.submissionId, submissionId);
    assert.equal(f.requests.at(-1)?.commandOps, undefined);
    assert.deepEqual(f.writeCalls, ['post']);
    await page.getByRole('button', { name: '检查原提交' }).press('Enter');
    await page.getByText('已确认补充说明。').waitFor();
    assert.deepEqual(phases(), ['prepare', 'send', 'reconcile', 'send', 'reconcile']);
    assert.deepEqual(h.errors, []);
  } finally {
    prepared.release();
    ingress?.release();
    checked.release();
    await h.context.close();
    await f.joinPages();
    await f.joinCommands();
    await browser.close();
  }
});

test('D20 W.errors: complete private results delivered after departure cannot reopen or send from the old form',
  { timeout: 30_000 }, async (t) => {
    const browser = await launchDeskEvidenceBrowser(t);
    try {
      for (const phase of ['prepare', 'send'] as const) await t.test(phase, async (t) => {
        const f = await deskLoopback(t, { commands: 'local-compose' });
        const { other } = f.commands!;
        const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
        const { page } = h;
        const bridge = await h.context.newPage();
        const channelName = `d20-complete-old-${phase}`;
        const replacement = f.holdPage(({ method, path, kind }) =>
          method === 'GET' && path === f.urls.shared && kind === 'navigation', 'headers');
        let key: Promise<void> | undefined;
        try {
          await bridge.goto(`${f.origin}/absent`);
          await page.addInitScript(({ endpoint, phase, channelName }) => {
            const bodies = new WeakSet<Response>();
            const fetchNative = window.fetch;
            window.fetch = async (input, init) => {
              const response = await fetchNative(input, init);
              if (init?.method === 'POST' && typeof input === 'string' && new URL(input).pathname === endpoint &&
                  JSON.parse(String(init.body)).phase === phase) bodies.add(response);
              return response;
            };
            const delivered = Promise.withResolvers<void>();
            const relay = new BroadcastChannel(channelName);
            relay.onmessage = () => { delivered.resolve(); relay.close(); };
            const sample = new MessageChannel();
            sample.port1.onmessage = () => {
              const shell = document.querySelector<HTMLElement>('#protected-surface')!;
              const form = shell.querySelector<HTMLFormElement>('#desk-reply')!;
              console.debug('D20 after application turn ' + JSON.stringify([
                shell.hidden, shell.inert, shell.contains(document.activeElement), form.querySelector('textarea')!.value,
                form.hasAttribute('data-csrf'), form.querySelector('[role=status]')!.textContent,
              ]));
              sample.port1.close();
              sample.port2.close();
            };
            const bodyNative = Response.prototype.arrayBuffer;
            Response.prototype.arrayBuffer = function () {
              const body = bodyNative.call(this);
              if (!bodies.has(this)) return body;
              return body.then(async (buffer) => {
                const raw = JSON.parse(new TextDecoder().decode(buffer));
                console.debug('D20 native body complete ' + raw.result.kind);
                await delivered.promise;
                // The message task samples after the application's promise continuations have run.
                sample.port2.postMessage(null);
                return buffer;
              });
            };
          }, { endpoint: `${other.path}/replies`, phase, channelName });
          await page.goto(f.origin + other.path);
          await page.locator('#reply-text').fill('不允许原页面接收或重放的私密说明');
          const native = page.waitForEvent('console', (message) =>
            message.text() === `D20 native body complete ${phase === 'prepare' ? 'prepared' : 'confirmed'}`);
          await page.getByRole('button', { name: '提交补充说明' }).press('Enter');
          await observe('native command body did not settle successfully', native);
          const applied = page.waitForEvent('console', (message) => message.text().startsWith('D20 after application turn '));
          await page.locator('header a[data-read]').focus();
          key = page.keyboard.press('Enter');
          void key.catch(() => {});
          await observe('real departure GET was not held', replacement.entered);
          await bridge.evaluate((name) => {
            const relay = new BroadcastChannel(name);
            relay.postMessage('complete');
            relay.close();
          }, channelName);
          const message = await observe('old document did not observe successful body delivery', applied);
          assert.deepEqual(JSON.parse(message.text().slice('D20 after application turn '.length)), [true, true, false, '', false, '']);
          const expected = phase === 'prepare' ? ['prepare'] : ['prepare', 'send'];
          assert.deepEqual(h.requests.flatMap(({ command }) => command ? [command.phase] : []), expected);
          assert.deepEqual(f.writeCalls, phase === 'prepare' ? [] : ['post']);
          replacement.release();
          await page.waitForURL(f.origin + f.urls.shared);
          assert.equal(await page.locator('#desk-reply').count(), 0);
          assert.deepEqual(h.errors, []);
        } finally {
          replacement.release();
          if (key) await Promise.allSettled([key]);
          await h.context.close();
          await f.joinPages();
          await f.joinCommands();
        }
      });
    } finally { await browser.close(); }
  });

const createProfile = { commands: 'local-compose', create: true } as const;
const newText = '  创建草稿🙂\n保留文本与空格  ';

async function pressDisabledCreate(page: Page, submit: Locator) {
  await submit.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await submit.boundingBox())!;
  const center = { x: x + width / 2, y: y + height / 2 };
  assert(await submit.evaluate((button, { x, y }) => button.contains(document.elementFromPoint(x, y)), center));
  await page.mouse.click(center.x, center.y);
}

test('LC6a/LC11 W.errors: terminal framing and closed Home form grammar before any admission', { timeout: 60_000 }, async (t) => {
  const f = await deskLoopback(t, createProfile);
  const browser = await launchDeskEvidenceBrowser(t);
  const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
  const { page } = h;
  try {
    await page.addInitScript(() => {
      const native = window.history.replaceState.bind(window.history);
      window.history.replaceState = (...args) => {
        console.debug('LC6a actual replaceState');
        return native(...args);
      };
    });
    let history = 0;
    page.on('console', (m) => { if (m.text() === 'LC6a actual replaceState') history++; });
    const cut = f.rewriteNextPage(({ method, path, kind }) => method === 'GET' && path === '/' && kind === 'navigation',
      (wire) => ({ ...wire, bytes: wire.bytes.subarray(0, -1) }));
    await page.goto(f.origin);
    assert((await cut).bytes.subarray(-homeEnd.length).equals(homeEnd));
    assert.equal(await page.locator('#desk-home-complete-v1').count(), 0);
    assert.equal(await page.locator('#desk-create').isVisible(), false);
    await page.clock.runFor(20_000);
    assert.equal(h.requests.length, 1);
    assert.equal(history, 0);
    f.changeFault('unavailable');
    const status = await page.goto(f.origin);
    assert.equal(status?.status(), 503);
    assert.equal(await page.locator('#desk-create,[data-csrf],#create-options').count(), 0);
    f.changeFault(undefined);
    await background(page, 1000, 200);
    await ready(page);
    await page.locator('#desk-create:not([hidden])').waitFor();
    assert.equal(await page.locator('#draft').inputValue(), '');
    const cases = [
      ['main sibling', (html: string) => html.replace('</main>', '<div></div></main>')],
      ['form under results', (html: string) => html.replace('<div class="content" id="content">', '$&<form id="desk-create"></form>')],
      ['command attribute on navigation', (html: string) => html.replace('<nav class="nav"', '<nav class="nav" data-csrf="extra"')],
      ['duplicate draft', (html: string) => html.replace('<header class="stack">', '$&<textarea id="draft"></textarea>')],
      ['external named control', (html: string) => html.replace('<header class="stack">',
        '$&<input form="desk-create" name="otherField">')],
      ['external nameless submit', (html: string) => html.replace('<header class="stack">',
        '$&<button form="desk-create" type="submit">提交</button>')],
      ['required order missing', (html: string) => html.replace('<select name="order" size="4"></select>', '')],
      ['target path mismatch', (html: string) => html.replace('data-path="/spaces/work/requests"', 'data-path="/spaces/work/not-requests"')],
      ['target context malformed', (html: string) => html.replace(/(data-path="\/spaces\/work\/requests" data-context=")[^"]+/u, '$1bad')],
      ['duplicate bootstrap', (html: string) => html.replace('</main>', '</main><script data-desk-command="v1"></script>')],
      ['fetched terminal cut', (html: string) => html.slice(0, -1)],
    ] as const;
    for (const [label, mutate] of cases) {
      const before = await ready(page);
      const surface = page.locator('#home-surface');
      const context = await surface.getAttribute('data-context');
      const title = await page.title();
      const form = await fillCreate(page, f.spaces.shared.id, newText, [f.commands!.other.id]);
      const draft = form.locator('#draft');
      await form.locator('[name="noSync"]').uncheck();
      await draft.press('Control+Home');
      await draft.press('Shift+ArrowRight');
      const node = (await draft.elementHandle())!;
      const oldHistory: number = history;
      // The new complete server context cannot be adopted through an invalid projection.
      f.republishCommandPolicy();
      const original = f.rewriteNextPage(fetchHome, (wire) => {
        const html = wire.bytes.toString();
        const successorContext = /id="home-surface"[^>]*data-context="([a-f0-9]{64})"/u.exec(html)?.[1];
        assert(successorContext && successorContext !== context, label);
        const mutated = mutate(html);
        if (label !== 'fetched terminal cut') assert(mutated.endsWith(homeEnd.toString()), label);
        const changed = mutated.replace(/<title>[^<]*<\/title>/u, '<title>must not apply</title>');
        assert.notEqual(changed.replace('<title>must not apply</title>', /<title>[^<]*<\/title>/u.exec(html)![0]), html, label);
        return { ...wire, bytes: Buffer.from(changed) };
      });
      await background(page, 2000, 200);
      assert((await original).bytes.subarray(-homeEnd.length).equals(homeEnd));
      await state(page, 'unavailable');
      assert.equal(await surface.getAttribute('data-context'), context, label);
      assert.equal(await page.title(), title, label);
      assert.equal(history, oldHistory, label);
      assert.equal(await page.locator('#home-last').getAttribute('data-observed-at'), before, label);
      assert.deepEqual(await node.evaluate((el: HTMLTextAreaElement) =>
        [el === document.getElementById('draft'), el.value, el === document.activeElement, el.selectionStart, el.selectionEnd]),
      [true, newText, true, 0, 1], label);
      assert.equal(await form.locator('[name="noSync"]').isChecked(), false);
      assert.equal(await form.getAttribute('data-csrf'), null);
      assert.equal(await form.locator('#create-options').isVisible(), false);
      assert.equal(await form.getByRole('button', { name: '创建请求' }).isEnabled(), false);
      await background(page, 1000, 200);
      await ready(page, before);
      assert.notEqual(await surface.getAttribute('data-context'), context);
      assert.equal(await draft.inputValue(), '');
      assert(await surface.isVisible());
      assert.equal(await surface.getAttribute('inert'), null);
    }
    assert.deepEqual(f.writeCalls, []);
    assert(h.requests.every(({ method }) => method === 'GET'));
    assert.deepEqual(h.errors, []);
    t.diagnostic(JSON.stringify({ history, browser: h.requests }));
  } finally { await h.context.close(); await f.joinPages(); await f.joinCommands(); await browser.close(); }
});

test('LC6a W.errors: old native command settlement unblocks only currently admitted controls', { timeout: 55_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    const cases = [
      { name: 'same-context readmission', stage: 'headers', phase: 'send' },
      { name: 'changed-context ready replacement', stage: 'body', phase: 'prepare' },
      { name: 'changed-context status replacement', stage: 'headers', phase: 'prepare' },
      { name: 'known write-only loss', stage: 'body', phase: 'prepare' },
    ] as const;
    for (const scenario of cases) await t.test(scenario.name, async (t) => {
      const f = await deskLoopback(t, createProfile);
      const path = f.commands!.createPaths!.shared;
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
      const { page } = h;
      const held = f.holdPage((r) => r.method === 'POST' && r.path === path && r.command?.phase === scenario.phase, scenario.stage);
      try {
        await page.addInitScript(({ path, stage, phase }) => {
          const release = Promise.withResolvers<void>();
          addEventListener('desk-release-old-command-promise', () => release.resolve(), { once: true });
          let armed = true;
          const bodies = new WeakSet<Response>();
          function latch<T>(native: Promise<T>) {
            console.debug('LC6a native command promise pending');
            return native.catch(async (error: unknown) => {
              if (!(error instanceof DOMException) || error.name !== 'AbortError') throw error;
              console.debug('LC6a native command cancellation observed');
              await release.promise;
              console.debug('LC6a same rejection delivered to application');
              throw error;
            });
          }
          const nativeFetch = window.fetch;
          window.fetch = (input, init) => {
            const native = nativeFetch(input, init);
            if (!armed || init?.method !== 'POST' || typeof input !== 'string' || new URL(input).pathname !== path ||
              JSON.parse(String(init.body)).phase !== phase) return native;
            armed = false;
            return stage === 'headers' ? latch(native) : native.then((response) => { bodies.add(response); return response; });
          };
          if (stage === 'body') {
            const native = Response.prototype.arrayBuffer;
            Response.prototype.arrayBuffer = function () {
              const result = native.call(this);
              return bodies.has(this) ? latch(result) : result;
            };
          }
        }, { path, stage: scenario.stage, phase: scenario.phase });
        await page.goto(f.origin);
        const surface = page.locator('#home-surface');
        const oldContext = await surface.getAttribute('data-context');
        const last = await ready(page);
        const form = await fillCreate(page, f.spaces.shared.id, newText, [f.commands!.other.id]);
        const draft = form.locator('#draft');
        const submit = form.getByRole('button', { name: '创建请求' });
        const check = form.getByRole('button', { name: '检查原提交' });
        await form.locator('[name="noSync"]').uncheck();
        await draft.press('Control+Home');
        await draft.press('Shift+ArrowRight');
        const entered = page.waitForEvent('console', (m) => m.text() === 'LC6a native command promise pending');
        const cancelled = page.waitForEvent('console', (m) => m.text() === 'LC6a native command cancellation observed');
        await submit.press('Enter');
        const old = await observe('old command wire not emitted', held.entered);
        await entered;
        assert.equal(old.wire.status, 200);
        const actual = JSON.parse(old.wire.bytes.toString());
        const oldId: string = actual.submissionId;
        const postCount = () => h.requests.filter(({ method }) => method === 'POST').length;
        const offset = postCount();
        const same = scenario.name === 'same-context readmission';
        const writeLost = scenario.name === 'known write-only loss';
        const statusReplacement = scenario.name === 'changed-context status replacement';
        if (writeLost) f.revokeCreate();
        else if (!same) f.republishCommandPolicy();
        if (same || statusReplacement) {
          await draft.focus();
          assert.deepEqual(await draft.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]), [0, 1]);
          f.changeFault('unavailable');
          await background(page, 2000, 503);
          await state(page, 'unavailable');
          assert.equal(await surface.getAttribute('data-context') === oldContext, same);
          if (same) {
            assert.deepEqual(await draft.evaluate((el: HTMLTextAreaElement) =>
              [el.value, el === document.activeElement, el.selectionStart, el.selectionEnd]), [newText, true, 0, 1]);
            assert.equal(await form.getAttribute('data-csrf'), null);
          } else assert.equal(await form.count(), 0);
          await captureDeskSurface(page, same ? 'lc6a-create-read-unavailable' : 'lc6a-create-status-replacement');
          const retry = page.locator('#home-retry');
          await retry.focus();
          assert(await retry.evaluate((el) => el === document.activeElement && !el.closest('[inert]')));
          assert(await surface.isVisible());
          f.changeFault(undefined);
          await background(page, 1000, 200);
        } else await background(page, 2000, 200);
        await cancelled;
        await ready(page, last);
        assert.equal(await surface.getAttribute('data-context') === oldContext, same);
        assert(await surface.isVisible());
        assert.equal(await surface.getAttribute('inert'), null);
        const read = page.locator('#home-nav a[href="/"]');
        await read.focus();
        assert(await read.evaluate((el) => el === document.activeElement));
        if (writeLost) assert.equal(await page.locator('form,[data-csrf]').count(), 0);
        else {
          assert.equal(await check.isEnabled(), false);
          assert.equal(await submit.isEnabled(), false);
          assert.equal(await form.locator('[name="target"]').isEnabled(), false);
          assert.equal(await draft.inputValue(), same ? newText : '');
          await pressDisabledCreate(page, submit);
        }
        assert.equal(postCount(), offset);
        assert.equal(old.request.forwarding, 'started');
        const delivered = page.waitForEvent('console', (m) => m.text() === 'LC6a same rejection delivered to application');
        await page.evaluate(() => dispatchEvent(new Event('desk-release-old-command-promise')));
        await delivered;
        held.release();
        await f.joinPages();
        assert.equal(postCount(), offset, 'settlement schedules no POST');
        if (same) {
          await form.locator('button[name="checkDraft"]:enabled').waitFor();
          assert.equal(await submit.isEnabled(), false);
          await check.press('Enter');
          await form.getByText('已确认创建请求。').waitFor();
          assert.equal(h.requests.at(-1)?.command?.submissionId, oldId);
          assert.equal(postCount(), offset + 1);
        } else if (!writeLost) {
          await form.locator('[name="target"]:enabled').waitFor();
          await fillCreate(page, f.spaces.shared.id, '只有明确手势才能新建');
          await submit.press('Enter');
          await form.getByText('已确认创建请求。').waitFor();
          assert.notEqual(h.requests.at(-1)?.command?.submissionId, oldId);
          assert.equal(postCount(), offset + 2);
        }
        const readOffset = h.requests.length;
        await background(page, 2000, 200);
        assert.deepEqual(h.requests.slice(readOffset).map(({ method, path, document }) => [method, path, document]), [['GET', '/', 1]]);
        assert.equal(await form.count(), writeLost ? 0 : 1);
        assert.deepEqual(f.writeCalls, writeLost ? [] : ['createTask']);
        assert.deepEqual(h.errors, []);
        t.diagnostic(JSON.stringify({ scenario, old: old.request.command, browser: h.requests }));
        await captureDeskSurface(page, `lc6a-settlement-${scenario.name.replaceAll(' ', '-')}`);
      } finally { held.release(); await h.context.close(); await f.joinPages(); await f.joinCommands(); }
    });
  } finally { await browser.close(); }
});

test('LC4d W.errors: create never admits a cut, mismatched or redirected command envelope', { timeout: 50_000 }, async (t) => {
  const f = await deskLoopback(t, createProfile);
  const path = f.commands!.createPaths!.shared;
  const browser = await launchDeskEvidenceBrowser(t);
  const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
  const { page } = h;
  try {
    const changes = ['clean EOF', 'drop', 'path', 'operation', 'phase', 'flight', 'context', 'ID', 'root', 'space', 'redirect'] as const;
    for (const phase of ['prepare', 'send', 'reconcile'] as const) {
      for (const change of phase === 'reconcile' ? ['space', 'clean EOF'] as const : changes) {
        f.changeCommandFault(phase === 'reconcile' ? ({ kind }) => {
          if (kind === 'create') throw new Error('one actual create with lost ACK');
        } : undefined);
        await page.goto(f.origin);
        const form = await fillCreate(page, f.spaces.shared.id, newText, [f.commands!.other.id]);
        await form.locator('[name="noSync"]').uncheck();
        const before = h.requests.length;
        const effects = f.writeCalls.length;
        const rewritten = f.rewriteNextPage((r) => r.method === 'POST' && r.path === path && r.command?.phase === phase, (wire) => {
          let bytes: Buffer;
          const parsed = JSON.parse(wire.bytes.toString());
          switch (change) {
            case 'clean EOF': bytes = wire.bytes.subarray(0, -10); break;
            case 'drop': bytes = Buffer.alloc(0); break;
            case 'redirect': return { ...wire, status: 302, headers: { ...wire.headers, location: '/' } };
            default:
              if (change === 'path') parsed.path = f.commands!.createPaths!.empty;
              if (change === 'operation') parsed.operation = 'reply';
              if (change === 'phase') parsed.phase = phase === 'prepare' ? 'send' : 'prepare';
              if (change === 'flight') parsed.flight = 'f'.repeat(32);
              if (change === 'context') parsed.context = 'a'.repeat(64);
              if (change === 'ID') parsed.submissionId = phase === 'prepare' ? null : '11111111-1111-1111-1111-111111111111';
              if (change === 'root') parsed.rootId = '1';
              if (change === 'space') parsed.spaceId = f.spaces.empty.id;
              bytes = Buffer.from(JSON.stringify(parsed) + '\n');
          }
          return { ...wire, bytes, headers: { ...wire.headers, 'content-length': String(bytes.length) } };
        });
        await form.getByRole('button', { name: '创建请求' }).press('Enter');
        if (phase === 'reconcile') {
          await form.getByText(/结果未确认/u).waitFor();
          await form.getByRole('button', { name: '检查原提交' }).press('Enter');
        }
        assert.equal((await rewritten).status, 200);
        await form.getByText(/结果未确认/u).waitFor();
        assert.equal(await form.locator('#draft').inputValue(), newText);
        assert.equal(await form.locator('[name="noSync"]').isChecked(), false);
        assert.deepEqual(await form.locator('[name="order"] option').evaluateAll((nodes) =>
          nodes.map((node) => (node as HTMLOptionElement).value)), [f.commands!.other.id]);
        assert.equal(await form.getByRole('link', { name: '读取已创建的请求' }).isVisible(), false);
        const phases = () => h.requests.slice(before).flatMap(({ command }) => command ? [command.phase] : []);
        assert.deepEqual(phases(), phase === 'prepare' ? ['prepare'] :
          phase === 'send' ? ['prepare', 'send'] : ['prepare', 'send', 'reconcile']);
        if (phase === 'reconcile') {
          const submissionId = h.requests.at(-1)?.command?.submissionId;
          assert(submissionId);
          assert.equal(h.requests.slice(before).find(({ command }) => command?.phase === 'send')?.command?.submissionId, submissionId);
          await form.getByRole('button', { name: '检查原提交' }).press('Enter');
          await form.getByText('已确认创建请求。').waitFor();
          assert.equal(h.requests.at(-1)?.command?.submissionId, submissionId);
          assert.deepEqual(phases(), ['prepare', 'send', 'reconcile', 'reconcile']);
        }
        assert.deepEqual(f.writeCalls.slice(effects), phase === 'prepare' ? [] : ['createTask']);
      }
    }
    f.changeCommandFault();
    // A real held prepare still owns the gesture even if its button is activated twice.
    await page.goto(f.origin);
    const form = await fillCreate(page, f.spaces.shared.id, newText);
    const held = f.holdPage((r) => r.method === 'POST' && r.path === path && r.command?.phase === 'prepare', 'headers');
    try {
      const offset = h.requests.length;
      const submit = form.getByRole('button', { name: '创建请求' });
      await submit.press('Enter');
      const { wire } = await observe('single prepare response not held', held.entered);
      assert.equal(await submit.isEnabled(), false);
      await pressDisabledCreate(page, submit);
      assert.deepEqual(h.requests.slice(offset).map(({ command }) => command?.phase), ['prepare']);
      held.release();
      await form.getByText('已确认创建请求。').waitFor();
      assert.deepEqual(h.requests.slice(offset).map(({ command }) => command?.phase), ['prepare', 'send']);
      assert.equal(h.requests.at(-1)?.command?.submissionId, JSON.parse(wire.bytes.toString()).submissionId);
    } finally { held.release(); }
    assert.deepEqual(h.errors, []);
    t.diagnostic(JSON.stringify(h.requests));
  } finally { await h.context.close(); await f.joinPages(); await f.joinCommands(); await browser.close(); }
});

test('LC3/LC4d W.errors: emitted create dispatchable snapshot requires a native same-ID first-send gesture',
  { timeout: 30_000 }, async (t) => {
    const f = await deskLoopback(t, createProfile);
    const path = f.commands!.createPaths!.shared;
    const browser = await launchDeskEvidenceBrowser(t);
    const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
    const { page } = h;
    const prepare = f.holdPage((r) => r.path === path && r.command?.phase === 'prepare', 'headers');
    const dispatched = f.holdPage((r) => r.path === path && r.command?.phase === 'send', 'headers');
    const checked = f.holdPage((r) => r.path === path && r.command?.phase === 'reconcile', 'headers');
    let ingress: { release(): void } | undefined;
    try {
      // Model a send that survives the caller's timeout in transit. Only its delivery to the caller
      // is canceled; the real original request still reaches the route when ingress is released.
      await page.addInitScript((path) => {
        const fetchNative = window.fetch;
        let first = true;
        window.fetch = (input, init) => {
          if (!first || init?.method !== 'POST' || typeof input !== 'string' || new URL(input).pathname !== path ||
            JSON.parse(String(init.body)).phase !== 'send') return fetchNative(input, init);
          first = false;
          const signal = init.signal!;
          const { promise, reject } = Promise.withResolvers<never>();
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          return Promise.race([fetchNative(input, { ...init, signal: null }), promise]);
        };
      }, path);
      await page.goto(f.origin);
      const context = await page.locator('#home-surface').getAttribute('data-context');
      const form = await fillCreate(page, f.spaces.shared.id, newText);
      const formNode = (await form.elementHandle())!;
      const phases = () => h.requests.flatMap(({ command, document }) =>
        command ? [[command.phase, command.submissionId, document]] : []);
      await form.getByRole('button', { name: '创建请求' }).press('Enter');
      const prepared = await observe('create prepare not emitted', prepare.entered);
      const { submissionId } = JSON.parse(prepared.wire.bytes.toString()) as { submissionId: string };
      assert(submissionId);
      const heldIngress = ingress = f.pauseIngress((r) => r.method === 'POST' && r.path === path);
      prepare.release();
      const original = await observe('original create send did not reach ingress', heldIngress.entered);
      assert.equal(original.command, undefined);
      await page.clock.runFor(10_000);
      await form.getByText(/结果未确认/u).waitFor();
      await ready(page);
      const check = form.getByRole('button', { name: '检查原提交' });
      await check.press('Enter');
      const snapshot = await observe('create check did not emit at idle', checked.entered);
      assert.equal(snapshot.wire.status, 200);
      assert.deepEqual(JSON.parse(snapshot.wire.bytes.toString()).result, { kind: 'idle-dispatchable' });
      assert.equal(snapshot.request.command?.submissionId, submissionId);
      assert.equal(snapshot.request.commandOps, undefined);
      assert.deepEqual(f.writeCalls, []);

      assert.equal(original.closed, undefined, 'the original transport survived caller timeout');
      heldIngress.release();
      const sent = await observe('delayed original create did not emit', dispatched.entered);
      assert.equal(sent.request, original);
      assert.equal(sent.wire.status, 200);
      const landed = await f.sdk.posted(submissionId);
      assert.deepEqual(JSON.parse(sent.wire.bytes.toString()).result, { kind: 'confirmed', id: landed.id });
      assert.deepEqual(original.commandOps, [
        { kind: 'me' }, { kind: 'create', id: submissionId, channel: f.spaces.shared.id, needs: [] },
        { kind: 'posted', id: submissionId }, { kind: 'receipt', id: landed.id, after: undefined, limit: 1 },
      ]);
      dispatched.release();

      checked.release();
      const explicit = form.getByRole('button', { name: '首次发送原提交' });
      await explicit.waitFor();
      assert(await formNode.evaluate((node) => node === document.getElementById('desk-create')));
      assert.equal(await page.locator('#home-surface').getAttribute('data-context'), context);
      assert.equal(await form.locator('#draft').inputValue(), newText);
      let last = await ready(page);
      for (let i = 0; i < 10; i++) {
        await background(page, 2000, 200);
        last = await ready(page, last);
      }
      assert(await explicit.isEnabled());
      assert.deepEqual(phases(), [['prepare', undefined, 1], ['send', submissionId, 1], ['reconcile', submissionId, 1]]);
      await explicit.press('Enter');
      await form.getByText(/结果未确认/u).waitFor();
      assert.equal(await explicit.isVisible(), false);
      assert.equal(f.requests.filter((r) => r.path === path).at(-1)?.commandOps, undefined);
      assert.deepEqual(phases().at(-1), ['send', submissionId, 1]);
      assert.deepEqual(f.writeCalls, ['createTask']);
      await check.press('Enter');
      await form.getByText('已确认创建请求。').waitFor();
      assert.deepEqual(phases(), [
        ['prepare', undefined, 1], ['send', submissionId, 1], ['reconcile', submissionId, 1],
        ['send', submissionId, 1], ['reconcile', submissionId, 1],
      ]);
      assert.deepEqual(f.requests.filter((r) => r.path === path).at(-1)?.commandOps, original.commandOps?.filter(({ kind }) => kind !== 'create'));
      assert.equal(landed.text, newText);
      assert.deepEqual(f.writeCalls, ['createTask']);
      assert.deepEqual(h.errors, []);
    } finally {
      prepare.release(); ingress?.release(); dispatched.release(); checked.release();
      try { await h.context.close(); } finally { await browser.close(); }
      await f.joinPages(); await f.joinCommands();
    }
  });

test('LC3 W.errors: a closed winning create receipt holds its same-ID reservation through settlement',
  { timeout: 30_000 }, async (t) => {
    const f = await deskLoopback(t, createProfile);
    const token = f.tokens.reader;
    const path = f.commands!.createPaths!.shared;
    const grant = await f.createGrant(path, token);
    const browser = await launchDeskEvidenceBrowser(t);
    const h = await openPausedDeskPage(browser, f.origin, token, f.commands!.paths);
    const { page } = h;
    const held = f.pauseCommand('receipt', (r) => r.path === path && r.command?.phase === 'reconcile');
    try {
      f.changeCommandFault(({ kind }) => { if (kind === 'create') throw new Error('actual writer ACK lost'); });
      await page.goto(f.origin);
      const form = await fillCreate(page, f.spaces.shared.id, newText);
      await form.getByRole('button', { name: '创建请求' }).press('Enter');
      await form.getByText(/结果未确认/u).waitFor();
      const sent = f.requests.find((r) => r.path === path && r.command?.phase === 'send')!;
      const submissionId = sent.command!.submissionId!;
      const root = await f.sdk.posted(submissionId);
      assert.equal(root.text, newText);
      assert.deepEqual(sent.commandOps, [{ kind: 'me' }, {
        kind: 'create', id: submissionId, channel: f.spaces.shared.id, needs: [],
      }]);
      const receiptCalls = [
        { kind: 'me' }, { kind: 'posted', id: submissionId },
        { kind: 'receipt', id: root.id, after: undefined, limit: 1 },
      ];
      const check = form.getByRole('button', { name: '检查原提交' });
      await check.press('Enter');
      const winner = await observe('explicit create check did not enter the receipt read', held.entered);
      assert.equal(winner.command?.submissionId, submissionId);
      assert.deepEqual(winner.commandOps, receiptCalls);
      async function busy() {
        const response = await f.postCommand(path, token, grant, { phase: 'reconcile', submissionId });
        assert.equal(response.status, 200);
        assert.deepEqual((await response.json()).result, { kind: 'busy' });
        const competitor = f.requests.filter((r) => r.path === path).at(-1)!;
        assert.equal(competitor.command?.submissionId, submissionId);
        assert.equal(competitor.commandOps, undefined);
      }
      await busy();
      const canceled = page.waitForEvent('requestfailed', (r) => r.url() === f.origin + path && r.method() === 'POST');
      await page.clock.runFor(10_000);
      await canceled;
      await observe('closed create check did not settle forwarding', f.joinPages());
      assert.equal(winner.forwarding, 'closed-without-forward');
      let settled = false;
      const joining = f.joinCommands().then(() => { settled = true; });
      await busy();
      assert.equal(settled, false);
      assert.deepEqual(winner.commandOps, receiptCalls);
      assert.deepEqual(f.writeCalls, ['createTask']);
      held.release();
      await joining;
      assert.equal(winner.status, undefined);
      assert.equal(winner.forwarding, 'closed-without-forward');
      assert.deepEqual(winner.commandOps, receiptCalls);
      await form.getByText(/结果未确认/u).waitFor();
      const phases = () => h.requests.flatMap(({ command }) => command ? [[command.phase, command.submissionId]] : []);
      await page.clock.runFor(20_000);
      assert.deepEqual(phases(), [['prepare', undefined], ['send', submissionId], ['reconcile', submissionId]]);
      await check.press('Enter');
      await form.getByText('已确认创建请求。').waitFor();
      assert.deepEqual(phases(), [
        ['prepare', undefined], ['send', submissionId], ['reconcile', submissionId], ['reconcile', submissionId],
      ]);
      assert.deepEqual(f.requests.filter((r) => r.path === path).at(-1)?.commandOps, receiptCalls);
      assert.deepEqual(f.writeCalls, ['createTask']);
      assert.deepEqual(h.errors, []);
    } finally {
      held.release(); await h.context.close(); await f.joinPages(); await f.joinCommands(); await browser.close();
    }
  });

test('LC3 W.errors: abort before create response emission leaves the entered SDK invocation owned', { timeout: 25_000 }, async (t) => {
  const f = await deskLoopback(t, createProfile);
  const path = f.commands!.createPaths!.shared;
  const grant = await f.createGrant(path);
  const browser = await launchDeskEvidenceBrowser(t);
  const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
  const { page } = h;
  const held = f.pauseCommand('create', (r) => r.path === path && r.command?.phase === 'send');
  try {
    await page.goto(f.origin);
    const form = await fillCreate(page, f.spaces.shared.id, newText, [f.commands!.other.id]);
    await form.getByRole('button', { name: '创建请求' }).press('Enter');
    const trace = await observe('actual create entry not held before emission', held.entered);
    const submissionId = trace.command!.submissionId!;
    const checkInput = { phase: 'reconcile', submissionId } as const;
    const sdkCalls = trace.commandOps!.slice();
    const checkBusy = async () => {
      const response = await f.postCommand(path, f.tokens.reader, grant, checkInput);
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).result, { kind: 'busy' });
      assert.equal(f.requests.at(-1)?.commandOps, undefined);
    };
    await checkBusy();
    const canceled = page.waitForEvent('requestfailed', (r) => r.method() === 'POST' && r.url() === f.origin + path);
    await page.clock.runFor(10_000);
    await canceled;
    await observe('closed request did not settle forwarding inventory', f.joinPages());
    assert.equal(trace.forwarding, 'closed-without-forward');
    assert.equal(trace.status, undefined);
    let commandSettled = false;
    const join = f.joinCommands().then(() => { commandSettled = true; });
    await checkBusy();
    assert.deepEqual(trace.commandOps, sdkCalls);
    assert.equal(commandSettled, false);
    held.release();
    await join;
    await form.locator('[name="checkDraft"]:enabled').waitFor();
    assert.equal(trace.status, undefined);
    const browserPhases = () => h.requests.flatMap(({ command }) => command ? [command.phase] : []);
    assert.deepEqual(browserPhases(), ['prepare', 'send']);
    await form.getByRole('button', { name: '检查原提交' }).press('Enter');
    await form.getByText('已确认创建请求。').waitFor();
    assert.deepEqual(browserPhases(), ['prepare', 'send', 'reconcile']);
    assert.equal(h.requests.at(-1)?.command?.submissionId, submissionId);
    assert.equal((await f.sdk.posted(submissionId)).text, newText);
    assert.deepEqual(f.writeCalls, ['createTask']);
    assert.deepEqual(h.errors, []);
    t.diagnostic(JSON.stringify({ browser: h.requests, owner: trace.commandOps }));
  } finally { held.release(); await h.context.close(); await f.joinPages(); await f.joinCommands(); await browser.close(); }
});

test('LC6a W.errors: headers and body native create deadlines settle without scheduling a phase', { timeout: 30_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    for (const stage of ['headers', 'body'] as const) await t.test(stage, async (t) => {
      const f = await deskLoopback(t, createProfile);
      const path = f.commands!.createPaths!.shared;
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
      const { page } = h;
      const held = f.holdPage((r) => r.method === 'POST' && r.path === path && r.command?.phase === 'send', stage);
      try {
        await page.addInitScript(({ path, stage }) => {
          const responses = new WeakSet<Response>();
          const nativeFetch = window.fetch;
          function record<T>(native: Promise<T>) {
            console.debug('LC6a deadline native pending');
            void native.catch((error: unknown) => {
              console.debug('LC6a deadline native ' + (error instanceof DOMException ? error.name : 'unexpected rejection'));
            });
            return native;
          }
          window.fetch = (input, init) => {
            const native = nativeFetch(input, init);
            if (init?.method !== 'POST' || typeof input !== 'string' || new URL(input).pathname !== path ||
              JSON.parse(String(init.body)).phase !== 'send') return native;
            if (stage === 'headers') return record(native);
            void native.then((response) => responses.add(response), () => {});
            return native;
          };
          if (stage === 'body') {
            const native = Response.prototype.arrayBuffer;
            Response.prototype.arrayBuffer = function () {
              const result = native.call(this);
              return responses.has(this) ? record(result) : result;
            };
          }
        }, { path, stage });
        await page.goto(f.origin);
        const form = await fillCreate(page, f.spaces.shared.id, newText, [f.commands!.other.id]);
        const started = page.waitForEvent('console', (m) => m.text() === 'LC6a deadline native pending');
        const rejected = page.waitForEvent('console', (m) => m.text() === 'LC6a deadline native AbortError');
        await form.getByRole('button', { name: '创建请求' }).press('Enter');
        const { request, wire } = await observe('create send wire not emitted', held.entered);
        assert.equal(JSON.parse(wire.bytes.toString()).result.kind, 'confirmed');
        await started;
        const phases = () => h.requests.flatMap(({ command }) => command ? [command.phase] : []);
        assert.deepEqual(phases(), ['prepare', 'send']);
        await background(page, 2000, 200);
        await background(page, 2000, 200);
        await background(page, 2000, 200);
        await background(page, 2000, 200);
        await page.clock.runFor(1999);
        assert.equal(await form.getByRole('button', { name: '检查原提交' }).isEnabled(), false);
        assert.deepEqual(phases(), ['prepare', 'send']);
        await page.clock.runFor(1);
        await rejected;
        await form.getByText(/结果未确认/u).waitFor();
        await form.locator('[name="checkDraft"]:enabled').waitFor();
        assert.deepEqual(phases(), ['prepare', 'send']);
        assert.equal(request.forwarding, 'started');
        held.release();
        await f.joinPages();
        assert.deepEqual(phases(), ['prepare', 'send']);
        await form.getByRole('button', { name: '检查原提交' }).press('Enter');
        await form.getByText('已确认创建请求。').waitFor();
        assert.equal(h.requests.at(-1)?.command?.submissionId, request.command?.submissionId);
        assert.deepEqual(phases(), ['prepare', 'send', 'reconcile']);
        assert.deepEqual(f.writeCalls, ['createTask']);
        assert.deepEqual(h.errors, []);
      } finally { held.release(); await h.context.close(); await f.joinPages(); await f.joinCommands(); }
    });
  } finally { await browser.close(); }
});

test('LC6a W.errors: a replacement command owner clears even unselected or provisionally withdrawn drafts', { timeout: 30_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    for (const mode of ['unselected', 'withdrawn original'] as const) await t.test(mode, async (t) => {
      const f = await deskLoopback(t, createProfile);
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
      const { page } = h;
      try {
        await page.goto(f.origin);
        const before = await ready(page);
        const surface = page.locator('#home-surface');
        const context = await surface.getAttribute('data-context');
        const form = page.locator('#desk-create:not([hidden])');
        const draft = form.locator('#draft');
        const target = form.locator('[name="target"]');
        const shared = target.locator(`option[value="${f.spaces.shared.id}"]`);
        const check = form.getByRole('button', { name: '检查原提交' });
        const oldGrant = await shared.getAttribute('data-context');
        assert(oldGrant);
        const oldForm = (await form.elementHandle())!;
        let originalId: string | undefined;
        if (mode === 'withdrawn original') {
          f.changeCommandFault(({ kind }) => { if (kind === 'create') throw new Error('original ACK lost'); });
          await fillCreate(page, f.spaces.shared.id, newText, [f.commands!.other.id]);
          await form.locator('[name="noSync"]').uncheck();
          await form.getByRole('button', { name: '创建请求' }).press('Enter');
          await form.getByText(/结果未确认/u).waitFor();
          await form.locator('[name="checkDraft"]:enabled').waitFor();
          originalId = h.requests.find(({ command }) => command?.phase === 'send')?.command?.submissionId;
          assert(originalId);
          assert.equal((await f.sdk.posted(originalId)).text, newText);
          f.changeFault('unavailable');
          await background(page, 2000, 503);
          await state(page, 'unavailable');
          assert.equal(await surface.getAttribute('data-context'), context);
          assert.equal(await shared.count(), 0);
          assert.equal(await check.isEnabled(), false);
          f.changeFault(undefined);
        } else {
          await draft.fill(newText);
          await form.locator('[name="noSync"]').uncheck();
          assert.equal(await target.inputValue(), '');
        }
        assert.equal(await draft.inputValue(), newText);
        const offset = h.requests.length;
        f.replaceCommandOwner();
        await background(page, mode === 'withdrawn original' ? 1000 : 2000, 200);
        const replaced = await ready(page, before);
        assert.equal(await surface.getAttribute('data-context'), context);
        assert.notEqual(await shared.getAttribute('data-context'), oldGrant);
        assert.equal(await oldForm.evaluate((node) => node.isConnected), false);
        assert.equal(await draft.inputValue(), '');
        assert.equal(await target.inputValue(), '');
        assert.equal(await form.locator('[name="order"] option').count(), 0);
        assert(await form.locator('[name="noSync"]').isChecked());
        await target.selectOption(f.spaces.shared.id);
        assert.equal(await check.isEnabled(), false, 'a fresh grant cannot enable the old locator');
        assert.equal(await form.getByRole('link', { name: '读取已创建的请求' }).count(), 0);
        await background(page, 2000, 200);
        await ready(page, replaced);
        assert.deepEqual(h.requests.slice(offset).map(({ method, path, document }) => [method, path, document]),
          [['GET', '/', 1], ['GET', '/', 1]]);
        assert.deepEqual(f.writeCalls, originalId ? ['createTask'] : []);
        assert.deepEqual(h.errors, []);
        t.diagnostic(JSON.stringify(h.requests));
        await captureDeskSurface(page, `lc6a-owner-${mode.replaceAll(' ', '-')}`);
      } finally { await h.context.close(); await f.joinPages(); await f.joinCommands(); }
    });
  } finally { await browser.close(); }
});

test('LC6a W.errors: a complete command wire cannot be applied past its elapsed phase deadline', { timeout: 30_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    for (const phase of ['prepare', 'send'] as const) for (const boundary of ['validation', 'continuation'] as const) {
      await t.test(`${phase}/${boundary}`, async (t) => {
        const f = await deskLoopback(t, createProfile);
        const path = f.commands!.createPaths!.shared;
        const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
        const { page } = h;
        const held = f.holdPage((r) => r.path === path && r.command?.phase === phase, 'body');
        try {
          await page.addInitScript(({ phase, boundary }) => {
            // Advance only the elapsed clock, without running queued timeout callbacks.
            const nativeNow = performance.now.bind(performance);
            let offset = 0;
            performance.now = () => nativeNow() + offset;
            addEventListener('desk-reset-elapsed-probe', () => { offset = 0; }, { once: true });
            const nativeParse = JSON.parse;
            let armed = true;
            const crosses = () => {
              armed = false;
              offset = 10001;
              console.debug('LC6a complete-wire elapsed probe crossed');
            };
            JSON.parse = (...args: Parameters<typeof JSON.parse>) => {
              const value = nativeParse(...args);
              if (armed && boundary === 'validation' && value?.complete === 'desk-command:v1' && value.phase === phase)
                crosses();
              return value;
            };
            if (boundary === 'continuation') {
              const nativeFetch = window.fetch;
              window.fetch = (input, init) => {
                if (init?.method === 'POST' && nativeParse(String(init.body)).phase === phase) {
                  init.signal!.addEventListener('abort', () => { if (armed) crosses(); }, { once: true });
                }
                return nativeFetch(input, init);
              };
            }
          }, { phase, boundary });
          await page.goto(f.origin);
          const form = await fillCreate(page, f.spaces.shared.id, newText);
          const crossed = page.waitForEvent('console', (m) => m.text() === 'LC6a complete-wire elapsed probe crossed');
          await form.getByRole('button', { name: '创建请求' }).press('Enter');
          const { request, wire } = await observe('complete command wire not emitted', held.entered);
          assert.equal(wire.status, 200);
          assert.equal(JSON.parse(wire.bytes.toString()).result.kind, phase === 'prepare' ? 'prepared' : 'confirmed');
          held.release();
          await crossed;
          await form.getByText(/结果未确认/u).waitFor();
          await page.evaluate(() => dispatchEvent(new Event('desk-reset-elapsed-probe')));
          assert.equal(await form.getByRole('link', { name: '读取已创建的请求' }).count(), 0);
          const phases = () => h.requests.flatMap(({ command }) => command ? [command.phase] : []);
          assert.deepEqual(phases(), phase === 'prepare' ? ['prepare'] : ['prepare', 'send']);
          assert.deepEqual(f.writeCalls, phase === 'prepare' ? [] : ['createTask']);
          const check = form.getByRole('button', { name: '检查原提交' });
          assert.equal(await check.isEnabled(), phase === 'send');
          if (phase === 'send') {
            await check.press('Enter');
            await form.getByText('已确认创建请求。').waitFor();
            assert.equal(h.requests.at(-1)?.command?.submissionId, request.command?.submissionId);
            assert.equal((await f.sdk.posted(request.command!.submissionId!)).text, newText);
            assert.deepEqual(phases(), ['prepare', 'send', 'reconcile']);
            assert.deepEqual(f.writeCalls, ['createTask']);
          }
          assert.deepEqual(h.errors, []);
          t.diagnostic(JSON.stringify(h.requests));
        } finally { held.release(); await h.context.close(); await f.joinPages(); await f.joinCommands(); }
      });
    }
  } finally { await browser.close(); }
});

async function observeNativeReadError(page: Page, url: string) {
  const cdp = await page.context().newCDPSession(page);
  const armed = Promise.withResolvers<void>(), error = Promise.withResolvers<unknown[]>();
  let reading: string, failing: string, original: string | undefined;
  cdp.on('Debugger.scriptParsed', ({ url: sourceUrl, scriptId, startLine }) => {
    if (sourceUrl !== url) return;
    void (async () => {
      const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId });
      if (!scriptSource.includes('intent.unusable = true;')) return;
      const breakpoint = async (target: string) => {
        const line = scriptSource.split('\n').findIndex((row) => row.includes(target));
        assert(line >= 0);
        const { breakpointId } = await cdp.send('Debugger.setBreakpoint', { location: { scriptId, lineNumber: startLine + line } });
        return breakpointId;
      };
      reading = await breakpoint('reader.readAsArrayBuffer(');
      failing = await breakpoint('intent.unusable = true;');
      armed.resolve();
    })().catch(armed.reject);
  });
  cdp.on('Debugger.paused', ({ callFrames, hitBreakpoints }) => {
    void (async () => {
      try {
        // The error callback need not capture the loop's File. Bind it to the native
        // reader at the read call, then verify the trusted event targets that reader.
        const starting = hitBreakpoints?.includes(reading);
        assert(starting || hitBreakpoints?.includes(failing));
        const observed = await cdp.send('Debugger.evaluateOnCallFrame', {
          callFrameId: callFrames[0]!.callFrameId, objectGroup: 'native-read',
          expression: starting ? '({ reader, file, size: end - at })' : 'event',
        });
        assert(!observed.exceptionDetails && observed.result.objectId);
        if (starting) {
          original = observed.result.objectId;
          return;
        }
        assert(original);
        const { result, exceptionDetails } = await cdp.send('Runtime.callFunctionOn', {
          objectId: original, arguments: [{ objectId: observed.result.objectId }], returnByValue: true,
          functionDeclaration: `function(e) { return [e.type, e.isTrusted, e.target === this.reader &&
            e.target instanceof FileReader, e.target.error.name, this.file.name, this.size]; }`,
        });
        assert(!exceptionDetails);
        error.resolve(result.value as unknown[]);
      } finally { await cdp.send('Debugger.resume'); }
    })().catch(error.reject);
  });
  await cdp.send('Debugger.enable');
  return { armed: armed.promise, error: error.promise, close: () => cdp.detach() };
}

test('LAF10 W.errors local supporting: actual frozen Files become unreadable before first and remaining steps',
  { timeout: 40_000 }, async (t) => {
    const browser = await launchDeskEvidenceBrowser(t);
    try {
      const readable = 'readable control continues only the remaining file on the same ID';
      for (const scenario of ['untouched original', 'remaining original', readable]) await t.test(scenario, async (t) => {
        const knownPrefix = scenario !== 'untouched original';
        const f = await deskLoopback(t, { commands: 'local-compose' });
        const { other } = f.commands!;
        const [a, b] = await nativeDeskFiles(t, [{ name: 'retained-first.bin', bytes: Buffer.from([0xff, 0]) },
          { name: 'removed-backing.bin', bytes: Buffer.from([0, 0xfc, 0xfd]) }]);
        const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
        const { page } = h;
        const url = f.origin + other.path;
        const native = await observeNativeReadError(page, url);
        const prepared = f.holdFileResult(({ command }) => command?.phase === 'prepare');
        const upload = knownPrefix ? f.pauseCommand('upload', ({ command }) => command?.phase === 'send') : undefined;
        try {
          await page.goto(url);
          await observe('production error handler breakpoint', native.armed);
          const form = page.locator('#desk-reply');
          await form.locator('textarea').fill('由浏览器保留的原始附件');
          await form.locator('[name="files"]').setInputFiles([a!.path, b!.path]);
          await form.getByRole('button', { name: '提交补充说明' }).press('Enter');
          const staged = await observe('file prepare result', prepared.entered);
          const oldId = JSON.parse(staged.wire.bytes.toString('utf8')).submissionId as string;
          assert(staged.request.ownership?.some(({ event }) => event === 'installed'));
          assert.equal(staged.request.nativeCommitted, undefined);
          const check = form.locator('[name="checkDraft"]');
          if (upload) {
            // A dropped reused HTTP/1 connection can transparently replay the POST in Chrome.
            // Use a fresh connection so the browser observes the interrupted send exactly once.
            staged.res.shouldKeepAlive = false;
            const send = f.nextCommandTransport();
            prepared.release();
            const transport = await observe('native send transport', send);
            await observe('first actual storage', upload.entered);
            const failed = page.waitForEvent('requestfailed', { predicate: (request) => request.method() === 'POST' });
            transport.destroy();
            await failed;
            upload.release();
            await f.joinCommands();
            await form.locator('[name="checkDraft"]:enabled').waitFor();
            const inspect = f.holdFileResult(({ command }) => command?.phase === 'reconcile');
            let firstAttachment: string;
            try {
              await check.press('Enter');
              const checkWire = await observe('known prefix from server', inspect.entered);
              const frame = JSON.parse(checkWire.wire.bytes.toString());
              assert.equal(frame.submissionId, oldId);
              assert.equal(frame.result.kind, 'remaining-dispatchable');
              assert.deepEqual(frame.result.fileEffects.map(({ state }: { state: string }) => state), ['acknowledged', 'not-invoked']);
              firstAttachment = frame.result.fileEffects[0].attachment.id;
            } finally { inspect.release(); }
            const resume = form.getByRole('button', { name: '继续原提交' });
            await resume.waitFor();
            assert(!await form.getByText(/无法读取原始附件/u).count(), 'transport rejection is not a native-read failure');
            assert.deepEqual(f.writeCalls, ['upload']);
            if (scenario !== readable) await unlink(b!.path);
            await resume.press('Enter');
            if (scenario === readable) {
              await form.getByText('已确认补充说明。').waitFor();
              assert.deepEqual(f.writeCalls, ['upload', 'upload', 'post']);
              const actions = f.requests.flatMap(({ command }) => command ? [command] : []);
              assert.deepEqual(actions.map(action => action.phase), ['prepare', 'send', 'reconcile', 'send']);
              assert(actions.slice(1).every(action => action.submissionId === oldId));
              const posted = await f.sdk.posted(oldId);
              const { replies } = await f.sdk.thread(other.id, { after: other.id });
              const landed = replies.filter(reply => reply.text === '由浏览器保留的原始附件');
              assert.deepEqual(landed.map(reply => reply.id), [posted.id]);
              const files = landed[0]!.attachments!;
              assert.equal(files.length, 2);
              assert.equal(files[0]!.id, firstAttachment);
              for (const [slot, file] of files.entries()) {
                const bytes = Buffer.from(await (await f.sdk.download(file.id)).arrayBuffer());
                assert.deepEqual(bytes, [a!, b!][slot]!.bytes);
              }
              return;
            }
          } else {
            await unlink(b!.path);
            prepared.release();
          }
          const sample = await observe('genuine native FileReader error on same File', native.error);
          assert.deepEqual(sample, ['error', true, true, 'NotFoundError', b!.name, b!.bytes.length]);
          await form.getByText(/无法读取原始附件/u).waitFor();
          const accounting = f.holdFileResult(({ command }) => command?.phase === 'reconcile');
          try {
            await check.press('Enter');
            const { wire, request } = await observe('actual original check', accounting.entered);
            const frame = JSON.parse(wire.bytes.toString());
            assert.equal(frame.submissionId, oldId);
            assert.equal(frame.result.kind, knownPrefix ? 'remaining-dispatchable' : 'idle-dispatchable');
            assert.equal(request.command?.submissionId, oldId);
            assert.deepEqual(frame.result.fileEffects.map(({ state }: { state: string }) => state),
              [knownPrefix ? 'acknowledged' : 'not-invoked', 'not-invoked']);
          } finally { accounting.release(); }
          await form.locator('[name="checkDraft"]:enabled').waitFor();
          assert(await form.locator('[name="firstSend"]').isHidden());
          assert.equal(await form.locator('[name="files"]').isEnabled(), false);
          assert.equal(await form.locator('[name="fileOrder"] option').count(), 2);
          assert.deepEqual(h.requests.flatMap(({ command }) => command ? [command.phase] : []),
            knownPrefix ? ['prepare', 'send', 'reconcile', 'reconcile'] : ['prepare', 'reconcile']);
          assert.deepEqual(f.writeCalls, knownPrefix ? ['upload'] : []);
          await captureDeskSurface(page, `laf10-native-unreadable-${knownPrefix ? 'remaining' : 'untouched'}`, 390);
          t.diagnostic(JSON.stringify({ native: sample, oldId, browser: h.requests, trace: f.requests }));
        } finally {
          prepared.release();
          upload?.release();
          await native.close();
          await h.context.close();
          await f.joinPages();
          await f.joinCommands();
        }
      });
    } finally { await browser.close(); }
  });

test('LAF7/LAF10 W.errors local supporting: real failed send transport, closed check results, explicit original retry into untouched steps',
  { timeout: 45_000 }, async (t) => {
    const browser = await launchDeskEvidenceBrowser(t);
    try {
      for (const creating of [false, true]) await t.test(creating ? 'Home/503 retained grant' : 'reply/network retained grant', async (t) => {
        const f = await deskLoopback(t, { commands: 'local-compose', create: creating });
        const { other, createPaths } = f.commands!;
        const path = creating ? createPaths!.shared : `${other.path}/replies`;
        const files = await nativeDeskFiles(t, [{ name: 'retained-1.txt', bytes: Buffer.from([0xff, 0, 3]) },
          { name: 'retained-2.txt', bytes: Buffer.from([0, 0xff, 4]) }]);
        const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
        const { page } = h;
        const network = Promise.withResolvers<void>();
        const post = f.holdFileResult(({ command }) => command?.phase === 'prepare');
        const mutations: readonly [string, (draft: Record<string, unknown>, file: Record<string, unknown>) => void][] = [
          ['different outer locator', (draft) => { draft.submissionId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; }],
          ['agreeing nested locator', (draft, file) => { file.submissionId = draft.submissionId; }],
          ['conflicting nested locator', (_draft, file) => { file.submissionId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; }],
          ['wrong phase', (draft) => { draft.phase = 'send'; }],
          ['wrong kind', (_draft, file) => { file.kind = 'changed'; }],
          ['dispatchable with invoked slot', (_draft, file) => { file.fileEffects = [{ slot: 0, state: 'invoked' }, { slot: 1, state: 'not-invoked' }]; }],
          ['dispatchable with uncertain slot', (_draft, file) => { file.fileEffects = [{ slot: 0, state: 'uncertain' }, { slot: 1, state: 'not-invoked' }]; }],
          ['message entry before all ACKs', (_draft, file) => { file.messageState = 'uncertain'; }],
          ['confirmation without ACKs', (_draft, file) => { file.kind = 'confirmed'; file.messageState = 'confirmed'; file.id = '999999'; }],
          ['missing slot', (_draft, file) => { file.fileEffects = [{ slot: 0, state: 'not-invoked' }]; }],
          ['extra slot', (_draft, file) => { (file.fileEffects as object[]).push({ slot: 2, state: 'not-invoked' }); }],
          ['reordered slots', (_draft, file) => { (file.fileEffects as object[]).reverse(); }],
          ['text result for file original', (_draft, file) => { delete file.fileEffects; delete file.messageState; }],
        ];
        try {
          await page.goto(f.origin + (creating ? '/' : other.path));
          const form = creating ? await fillCreate(page, f.spaces.shared.id, newText) : page.locator('#desk-reply');
          if (!creating) await form.locator('textarea').fill(newText);
          await form.locator('[name="files"]').setInputFiles(files.map(({ path: native }) => native));
          await form.locator('[name="submitDraft"]').press('Enter');
          const initial = await observe('admitted prepare', post.entered);
          const id = JSON.parse(initial.wire.bytes.toString()).submissionId as string;
          await page.route(f.origin + path, async (route) => {
            const request = route.request();
            if (request.method() !== 'POST' || request.headers()['content-type'] !== 'application/octet-stream') return route.fallback();
            const frame = request.postDataBuffer();
            assert(frame);
            const metadata = JSON.parse(frame.toString('utf8', 4, 4 + frame.readUInt32BE(0)));
            assert.deepEqual([metadata.phase, metadata.submissionId], ['send', id]);
            if (creating) await route.continue({ postData: frame.subarray(0, -1) });
            else await route.abort('failed');
            network.resolve();
          }, { times: 1 });
          post.release();
          await observe('native transport entry after readable scan', network.promise);
          await form.locator('[name="checkDraft"]:enabled').waitFor();
          assert(!await form.getByText(/无法读取原始附件/u).count());
          assert.equal(await form.locator('[name="fileOrder"] option').count(), 2);
          assert.deepEqual(f.writeCalls, []);
          if (creating) {
            const incomplete = f.requests.filter(({ path: url, method }) => url === path && method === 'POST').at(-1)!;
            assert.equal(incomplete.status, 503);
            assert.equal(incomplete.command, undefined);
          }
          for (const [name, mutate] of mutations) {
            const staged = f.rewriteFileResult(({ command }) => command?.phase === 'reconcile', (wire) => {
              const frame = JSON.parse(wire.bytes.toString()) as Record<string, unknown>;
              mutate(frame, frame.result as Record<string, unknown>);
              const bytes = Buffer.from(JSON.stringify(frame) + '\n');
              return { ...wire, bytes, headers: { ...wire.headers, 'content-length': String(bytes.length) } };
            });
            await form.locator('[name="checkDraft"]').press('Enter');
            await observe(name, staged);
            await form.locator('[name="checkDraft"]:enabled').waitFor();
            assert(await form.locator('[name="firstSend"]').isHidden(), name);
            assert(await form.locator('[data-file-effects]').isHidden(), name);
            assert.deepEqual(f.writeCalls, [], name);
          }
          await form.locator('[name="checkDraft"]').press('Enter');
          await form.getByRole('button', { name: '首次发送原提交' }).press('Enter');
          await form.getByText(creating ? '已确认创建请求。' : '已确认补充说明。').waitFor();
          const landed = await f.sdk.posted(id);
          assert.deepEqual([landed.text, landed.noSync], [newText, true]);
          assert.deepEqual(f.writeCalls, ['upload', 'upload', creating ? 'createTask' : 'post']);
          assert.deepEqual(h.requests.filter(({ command }) => command?.phase === 'send').map(({ command }) => command?.submissionId), [id, id]);
          assert.equal(h.requests.filter(({ method }) => method === 'GET').length, 1);
          await captureDeskSurface(page, `laf10-${creating ? 'home' : 'reply'}-same-id-network-recovery`);
          t.diagnostic(JSON.stringify({ id, path, browser: h.requests, mutations: mutations.map(([name]) => name) }));
        } finally { post.release(); await h.context.close(); await f.joinPages(); await f.joinCommands(); }
      });
    } finally { await browser.close(); }
  });
