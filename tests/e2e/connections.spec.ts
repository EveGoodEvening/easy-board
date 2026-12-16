import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { connectBrowser, connectFixture } from '../support/desk-loopback.js';

test('W.connections: live incident, real clipboard success and denial, and observation continuity', { timeout: 30_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, capture, narrow }) => {
    const { urls } = f;
    const missing = await goto('/absent', 404);
    await goto(urls.shared);
    await page.getByRole('link', { name: 'Slack 连接', exact: true }).press('Enter');
    await page.getByRole('heading', { name: 'Slack 连接' }).waitFor();
    assert.equal(page.url(), f.origin + urls.connections);
    const incident = page.getByRole('alert');
    const copy = page.getByRole('button', { name: '复制邀请命令' });
    const command = page.locator('#invite-command');
    const notice = page.locator('#copy-notice');
    assert.match(await page.locator('header').innerText(), /#mapped-fixture/);
    assert.match(await incident.innerText(), /当前观察显示应用不在频道中[\s\S]*本地观察夹具/);
    assert.equal(await command.innerText(), connectFixture.command);
    assert.equal(await command.evaluate(el => getComputedStyle(el).userSelect), 'text');
    assert.doesNotMatch(await page.content(), /73 人|公开频道|#candidate-fixture|双向|同步正常|重发/);
    for (const width of [1440, 390, 320]) {
      if (width !== 1440) await narrow(width);
      await capture(`connections-incident-${width}`);
    }
    const context = page.context();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: f.origin });
    const baseline = 'Clipboard before copying the invite';
    await page.evaluate(text => navigator.clipboard.writeText(text), baseline);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), baseline);
    const copied = page.getByRole('status').and(notice).and(page.getByText('已复制', { exact: true }));
    await copy.press('Enter');
    await copied.waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), connectFixture.command);
    await copied.waitFor({ state: 'hidden', timeout: 5000 });
    assert.match(await incident.innerText(), /当前观察显示应用不在频道中/);
    const target = await context.newCDPSession(page);
    const browserSession = await context.browser()!.newBrowserCDPSession();
    try {
      const { targetInfo } = await target.send('Target.getTargetInfo');
      assert(targetInfo.browserContextId);
      const scripts: { scriptId: string; startLine: number }[] = [];
      target.on('Debugger.scriptParsed', ({ scriptId, startLine, url }) => {
        if (url === page.url()) scripts.push({ scriptId, startLine });
      });
      await target.send('Debugger.enable');
      assert.equal(scripts.length, 1, 'expected the page’s inline application script');
      const { scriptId, startLine } = scripts[0]!;
      // Source locations only place the probes; DOM state and the actual promise are the oracle.
      const breakpointAt = async (query: string) => {
        const { result: locations } = await target.send('Debugger.searchInContent', { scriptId, query });
        assert.equal(locations.length, 1, `cannot locate the application probe: ${query}`);
        const { breakpointId } = await target.send('Debugger.setBreakpoint', {
          location: { scriptId, lineNumber: startLine + locations[0]!.lineNumber },
        });
        return breakpointId;
      };

      // Re-seed the notice using a real successful click before revoking write.
      await copy.click();
      await copied.waitFor();
      // CDP grants clipboard reads and denies unlisted permissions, including sanitized writes.
      await browserSession.send('Browser.grantPermissions', {
        permissions: ['clipboardReadWrite'], origin: f.origin, browserContextId: targetInfo.browserContextId,
      });
      const entryBreakpoint = await breakpointAt('if (pending) return;');
      const awaitBreakpoint = await breakpointAt('await writing;');

      // Observe the real handler, without replacing Clipboard or the notice timer.
      const denied = Promise.withResolvers<void>();
      let entryFrame: unknown;
      target.on('Debugger.paused', async ({ reason, callFrames, hitBreakpoints }) => {
        try {
          const frame = callFrames[0];
          assert(frame?.functionLocation, `no application frame for ${reason}`);
          if (hitBreakpoints?.includes(entryBreakpoint)) {
            assert.equal(entryFrame, undefined, 'expected only the denied activation');
            const { result } = await target.send('Debugger.evaluateOnCallFrame', {
              callFrameId: frame.callFrameId,
              expression: `(() => {
                const notice = document.getElementById('copy-notice');
                return notice.textContent === '已复制' && notice.checkVisibility({ visibilityProperty: true }) &&
                  notice.getBoundingClientRect().height > 0;
              })()`,
              returnByValue: true,
            });
            assert.equal(result.value, true, 'the prior notice was still visible at click-handler entry');
            entryFrame = frame.functionLocation;
            await target.send('Debugger.resume');
            return;
          }
          assert(hitBreakpoints?.includes(awaitBreakpoint), 'did not stop at the clipboard await');
          assert.deepEqual(frame.functionLocation, entryFrame, 'the clipboard write must come from the activated handler');
          const { result: cleared } = await target.send('Debugger.evaluateOnCallFrame', {
            callFrameId: frame.callFrameId,
            expression: "document.getElementById('copy-notice').textContent === ''",
            returnByValue: true,
          });
          assert.equal(cleared.value, true, 'the same handler must clear the old notice before yielding');
          const { result: writing } = await target.send('Debugger.evaluateOnCallFrame', {
            callFrameId: frame.callFrameId, expression: 'writing',
          });
          assert(writing.subtype === 'promise' && writing.objectId, 'clipboard did not return a promise');
          await target.send('Debugger.resume');
          const { exceptionDetails } = await target.send('Runtime.awaitPromise', { promiseObjectId: writing.objectId });
          assert.match(exceptionDetails?.exception?.description ?? '', /NotAllowedError.*writeText.*Clipboard/);
          denied.resolve();
        } catch (error) {
          await target.send('Debugger.resume').catch(() => {});
          denied.reject(error);
        }
      });

      await Promise.all([
        copy.click(),
        Promise.race([denied.promise, delay(3000, undefined, { ref: false }).then(() => {
          assert.fail(entryFrame ? 'the denied activation did not expose the native clipboard promise' :
            'the denied click did not enter the copy handler');
        })]),
      ]);
      assert.equal(await notice.innerText(), '');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), connectFixture.command);
    } finally {
      await target.detach();
      await browserSession.detach();
    }
    assert.match(await incident.innerText(), /当前观察显示应用不在频道中/);

    const reread = page.getByRole('link', { name: '重新读取观察' });
    const rereadCurrent = async () => {
      const [response] = await Promise.all([page.waitForResponse(response => response.url() === f.origin + urls.connections
        && response.request().isNavigationRequest()), reread.click()]);
      assert.equal(response.status(), 200);
      await page.waitForLoadState('load');
      return response.text();
    };
    assert.match(await rereadCurrent(), /当前观察显示应用不在频道中/);
    const snapshot = f.snapshot();
    const observations = snapshot.observations;
    const fact = observations.membership[0]!;
    const positive = { ...fact, status: 'present', observedAt: connectFixture.now } as const;
    for (const membership of [
      { ...fact, validUntil: connectFixture.now },
      { ...positive, subject: { ...fact.subject, channelId: 'wrong-channel' } },
    ]) {
      f.publishConnect({ ...snapshot, observations: { ...observations, membership: [membership] } });
      const raw = await rereadCurrent();
      assert.match(raw, /上次确认应用不在频道中；当前成员状态尚未确认/);
      assert.doesNotMatch(raw, /当前观察显示应用不在频道中|\/invite @/);
    }
    f.publishConnect({ ...snapshot, observations: { ...observations, membership: [positive] } });
    const restored = await rereadCurrent();
    assert.match(restored, /已观察到应用在频道中/);
    assert.doesNotMatch(restored, /同步恢复|\/invite @/);
    assert.equal(await incident.count(), 0);
    await page.getByRole('link', { name: '返回空间' }).click();
    await page.getByRole('heading', { name: f.spaces.shared.title }).waitFor();
    f.publishConnect();
    const [back] = await Promise.all([
      page.waitForResponse(response => response.url() === f.origin + urls.connections && response.request().isNavigationRequest()),
      page.goBack(),
    ]);
    assert.equal(back.status(), 404);
    assert.equal(await back.text(), missing);
    await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
    assert.equal(await copy.count(), 0);
  });
});
