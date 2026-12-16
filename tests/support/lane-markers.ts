import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { Browser, Locator, Page } from 'playwright';
import { deskSessionCookie } from '../../src/server/desk-routes.js';
import { deskLoopback } from './desk-loopback.js';

const headings = '.lanes > section.lane > h3';
const boardRegion = 'section[aria-labelledby="board-title"]';
const lanes = [
  { label: '待接单', radius: '50%', fill: 'rgba(0, 0, 0, 0)', ring: 'rgb(95, 104, 120)', status: '排队中' },
  { label: '进行中', radius: '50%', fill: 'rgb(29, 78, 216)', status: '进行中' },
  { label: '等人', radius: '2px', fill: 'rgb(194, 65, 12)', status: '等你回答' },
  { label: '已结束', radius: '50%', fill: 'rgb(15, 107, 79)', status: '已完成' },
] as const;

interface LaneFixture {
  origin: string;
  tokens: { reader: string; empty: string; boardOnly: string };
  urls: { shared: string; empty: string };
  values: { quietTitle: string };
}

async function measure(heading: Locator) {
  return heading.evaluate((el) => {
    const row = getComputedStyle(el);
    const mark = getComputedStyle(el, '::before');
    const border = [mark.borderTopWidth, mark.borderRightWidth, mark.borderBottomWidth, mark.borderLeftWidth].map(parseFloat);
    const padding = [mark.paddingTop, mark.paddingRight, mark.paddingBottom, mark.paddingLeft].map(parseFloat);
    const { width, height, boxSizing } = mark;
    const extras = (axis: number) => boxSizing === 'border-box' ? 0 : [axis, axis + 2]
      .reduce((sum, side) => sum + border[side]! + padding[side]!, 0);
    const count = el.querySelector('.count')!.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    return {
      width, height, boxSizing, border, padding,
      outer: [parseFloat(width) + extras(1), parseFloat(height) + extras(0)],
      content: mark.content, fill: mark.backgroundColor, ring: mark.borderTopColor, radius: mark.borderRadius,
      shrink: mark.flexShrink, margin: mark.marginRight,
      layout: [row.display, row.alignItems, row.columnGap],
      countFits: count.width > 0 && count.left >= rect.left && count.right <= rect.right &&
        count.top >= rect.top && count.bottom <= rect.bottom,
      motion: [row.animationName, mark.animationName, row.transitionDuration, mark.transitionDuration],
    };
  });
}

async function copyHeading(page: Page, heading: Locator, name: string) {
  await heading.scrollIntoViewIfNeeded();
  // Range reads glyph bounds only. The mouse creates the selection and the browser handles Copy.
  const [start, end] = await heading.evaluate((el) => {
    const count = el.querySelector('.count')!.firstChild!;
    const range = document.createRange();
    range.setStart(el.firstChild!, 0);
    range.setEnd(count, count.textContent!.length);
    return Array.from(range.getClientRects(), ({ left, right, top, height }) => ({ left, right, y: top + height / 2 }));
  }).then((rects) => [rects[0], rects.at(-1)]);
  assert(start && end);
  await page.mouse.move(start.left + 1, start.y);
  await page.mouse.down();
  try { await page.mouse.move(end.right - 1, end.y, { steps: 10 }); }
  finally { await page.mouse.up(); }
  const normalize = (text: string) => text.trim().replace(/\s+/g, ' ');
  assert.equal(normalize(await page.evaluate(() => getSelection()?.toString() ?? '')), name);
  await page.keyboard.press('Control+c');
  assert.equal(normalize(await page.evaluate(() => navigator.clipboard.readText())), name);
  await page.mouse.click(start.left + 1, start.y);
}

/** S4 evidence from fresh ordinary GETs; keeps the common caller's page, clock and trace untouched. */
export async function verifyLaneMarkers(t: TestContext, browser: Browser, fixture: LaneFixture, artifacts?: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'no-preference' });
  try {
    const page = await context.newPage();
    // Prevent Home's periodic refresh from replacing headings during static inspection.
    await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2025-01-01T00:00:01Z'));
    page.setDefaultTimeout(3_000);
    const cdp = await context.newCDPSession(page);
    const navigate = async (origin: string, path: string) => {
      assert.equal((await page.goto(origin + path))?.status(), 200, path);
    };
    const signIn = (value: string) => context.addCookies([{
      name: deskSessionCookie, value, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true, sameSite: 'Lax',
    }]);
    const capture = async (name: string) => {
      if (artifacts) await page.screenshot({ path: join(artifacts, `s4-${name}.png`) });
    };
    const board = page.locator(boardRegion);
    const direct = board.locator(headings);
    const names = lanes.map(({ label }) => `${label} 1`);
    const geometry: Record<string, Awaited<ReturnType<typeof measure>>> = {};
    const ax: Record<string, { heading: string; unnamedGenerics: number; staticText: string; inlineText: string }> = {};
    const { origin, tokens, urls } = fixture;
    if (artifacts) await mkdir(artifacts, { recursive: true });
    await signIn(tokens.reader);
    const assertOrdinaryText = async () => {
      await page.getByRole('region', { name: '看板 4', exact: true }).waitFor();
      assert.deepEqual(await direct.allTextContents(), names);
      for (const [index, { status }] of lanes.entries()) {
        await board.getByRole('heading', { level: 3, name: names[index]!, exact: true }).waitFor();
        const chip = direct.nth(index).locator('..').locator('.chip');
        await chip.waitFor();
        assert.equal(await chip.innerText(), status);
      }
      assert.equal(await board.getByRole('article').count(), 4);
    };
    const assertColumns = async (columns: number) => {
      const lefts = await direct.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
      assert.equal(new Set(lefts).size, columns);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    };
    for (const [width, height, columns] of [[1440, 900, 4], [390, 844, 1], [320, 844, 1]] as const) {
      await page.setViewportSize({ width, height });
      for (const [surface, path] of [['home', '/'], ['space', urls.shared]] as const) {
        await navigate(origin, path);
        await assertOrdinaryText();
        await assertColumns(columns);
        const { nodes } = await cdp.send('Accessibility.getFullAXTree');
        const byId = new Map(nodes.map((node) => [node.nodeId, node]));
        for (const [index, lane] of lanes.entries()) {
          const name = names[index]!;
          const h = direct.nth(index);
          const key = `${surface}-${width}-${index + 1}`;
          const mark = geometry[key] = await measure(h);
          assert.deepEqual([mark.boxSizing, mark.outer, mark.padding, mark.content, mark.shrink, mark.margin],
            ['border-box', [10, 10], [0, 0, 0, 0], '""', '0', '0px'], key);
          assert.deepEqual([mark.fill, mark.radius, mark.border],
            [lane.fill, lane.radius, Array(4).fill('ring' in lane ? 2 : 0)], key);
          if ('ring' in lane) assert.equal(mark.ring, lane.ring, key);
          assert.deepEqual(mark.layout, ['flex', 'center', '8px'], key);
          assert(mark.countFits, key);
          assert.deepEqual(mark.motion, ['none', 'none', '0s', '0s'], key);
          const matches = nodes.filter((node) => node.role?.value === 'heading' && node.name?.value === name);
          assert.equal(matches.length, 1, key);
          assert(!matches[0]!.properties?.some(({ name, value }) => name === 'focusable' && value.value === true), key);
          let unnamedGenerics = 0;
          let staticText = '';
          let inlineText = '';
          const inspect = (id: string) => {
            const child = byId.get(id)!;
            assert(!child.properties?.some(({ name, value }) => name === 'focusable' && value.value === true), key);
            if (!child.ignored) {
              const role = child.role?.value;
              const childName = child.name?.value ?? '';
              assert(role === 'generic' || role === 'StaticText' || role === 'InlineTextBox', key);
              assert(typeof childName === 'string', `${key}: ${role} name must be text`);
              if (role === 'generic') {
                assert.equal(childName, '', `${key}: exposed generic must not have a name`);
                unnamedGenerics++;
              } else if (role === 'StaticText') staticText += childName;
              else inlineText += childName;
            }
            child.childIds?.forEach(inspect);
          };
          matches[0]!.childIds?.forEach(inspect);
          staticText = staticText.trim().replace(/\s+/g, ' ');
          inlineText = inlineText.trim().replace(/\s+/g, ' ');
          // AX fragments need not contain the separator present in the full heading name.
          const withoutWhitespace = (text: string) => text.replace(/\p{White_Space}/gu, '');
          const expectedText = withoutWhitespace(name);
          assert.equal(withoutWhitespace(staticText), expectedText, `${key}: static label and count`);
          const inlineContent = withoutWhitespace(inlineText);
          if (inlineContent) assert.equal(inlineContent, expectedText, `${key}: inline label and count`);
          ax[key] = { heading: name, unnamedGenerics, staticText, inlineText };
          await h.scrollIntoViewIfNeeded();
          const rect = await h.boundingBox();
          assert(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width && rect.y + rect.height <= height, key);
          if (width !== 1440 || index === 0) await capture(width === 1440 ? `${surface}-${width}` : key);
        }
      }
    }
    if (artifacts) {
      await writeFile(join(artifacts, 's4-geometry.json'), `${JSON.stringify(geometry, null, 2)}\n`);
      await writeFile(join(artifacts, 's4-ax.json'), `${JSON.stringify(ax, null, 2)}\n`);
    }

    await page.setViewportSize({ width: 900, height: 900 });
    await assertColumns(2);
    const queue = direct.nth(0).locator('..').getByRole('link');
    const active = direct.nth(1).locator('..').getByRole('link');
    await queue.focus();
    await page.keyboard.press('Tab');
    assert(await active.evaluate((el) => el === document.activeElement && el.matches(':focus-visible')));
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await copyHeading(page, direct.first(), names[0]!);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
    for (const h of await direct.all()) assert.deepEqual((await measure(h)).motion, ['none', 'none', '0s', '0s']);
    await page.emulateMedia({ forcedColors: 'active' });
    assert(await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
    await assertOrdinaryText();
    await direct.first().scrollIntoViewIfNeeded();
    await capture('space-forced-colors');
    await page.emulateMedia({ forcedColors: null });

    const noLanes = async () => {
      assert.equal(await page.locator(headings).count(), 0);
      assert(await board.getByRole('heading').evaluateAll((els) =>
        els.every((el) => getComputedStyle(el, '::before').content === 'none')));
    };
    await navigate(origin, '/');
    const list = page.getByRole('link', { name: '列表', exact: true });
    await list.click();
    await page.waitForURL(origin + '/?view=list');
    await page.getByRole('region', { name: '列表 4', exact: true }).waitFor();
    assert.equal(await list.getAttribute('aria-current'), 'page');
    assert.equal(await board.getByRole('article').count(), 4);
    await noLanes();
    await capture('home-list');
    await navigate(origin, '/?state=canceled');
    await board.getByRole('heading', { name: '没有符合筛选条件的请求', exact: true }).waitFor();
    await noLanes();
    await navigate(origin, urls.empty);
    await board.getByRole('heading', { name: '这个空间还没有请求', exact: true }).waitFor();
    await noLanes();
    await signIn(tokens.empty);
    await navigate(origin, '/');
    await board.getByRole('heading', { name: '还没有请求', exact: true }).waitFor();
    await noLanes();
    await signIn(tokens.boardOnly);
    await navigate(origin, '/');
    await page.getByRole('region', { name: '看板 1', exact: true }).waitFor();
    await board.getByRole('link', { name: fixture.values.quietTitle, exact: true }).waitFor();
    assert.deepEqual(await direct.allTextContents(), lanes.map(({ label }, i) => `${label} ${i === 0 ? 1 : 0}`));
    for (const h of await direct.all()) assert.deepEqual((await measure(h)).outer, [10, 10]);
    await direct.first().scrollIntoViewIfNeeded();
    await capture('home-zero-count');

    // This stock SDK fixture has a genuine canceled root; it has no supported unknown state.
    const canceled = await deskLoopback(t, { dependencies: true });
    assert(canceled.dependencies);
    await signIn(canceled.tokens.reader);
    await navigate(canceled.origin, canceled.urls.shared);
    const ended = board.locator('.lanes > .lane.ended');
    const card = ended.getByRole('article').filter({ has: page.getByRole('link', { name: canceled.dependencies.canceled.title, exact: true }) });
    await card.getByText('已取消', { exact: true }).waitFor();
    await ended.getByRole('heading', { level: 3, name: '已结束 4', exact: true }).scrollIntoViewIfNeeded();
    await capture('space-canceled');
  } finally {
    await context.close();
  }
}
