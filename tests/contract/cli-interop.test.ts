import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import type { Board, MessageView } from '@vercel/board';
import { deskLoopback } from '../support/desk-loopback.js';
import { cliActor, withStockBoardCli, type Cli } from '../support/stock-board-cli.js';

const deadline = 5_000;
const owner = 'board:client'; // The Desk loopback writes with its unprofiled local SDK handle.
const rootText = 'Interop fixture root';
const replyText = 'Interop CLI reply';

function parseJson<T>(body: string): T {
  try { return JSON.parse(body) as T; }
  catch { throw new Error('Expected a JSON receipt from Desk or vb'); }
}

// Report which observation failed, never the unexpected response, private IDs or page contents.
function assertFacts(actual: unknown, expected: unknown, message: string) {
  assert(isDeepStrictEqual(actual, expected), message);
}

function deskRequest() {
  return { headers: { connection: 'close' }, redirect: 'error', signal: AbortSignal.timeout(deadline) } as const;
}

async function cliTask(cli: Cli, args: string[], outcome: string, id?: string): Promise<MessageView> {
  const receipt = parseJson<{ task: MessageView; outcome: string }>(await cli(['tasks', ...args, '--json']));
  assert(receipt?.outcome === outcome, `Expected vb task outcome: ${outcome}`);
  assert(typeof receipt.task?.id === 'string' && /^[1-9]\d*$/u.test(receipt.task.id), 'Expected a canonical task ID');
  assert(id === undefined || receipt.task.id === id, 'vb did not act on the original task');
  return receipt.task;
}

async function claimCliTask(cli: Cli, id: string, epoch = 1) {
  const receipt = parseJson<{ task: MessageView; claim: { epoch: number } }>(await cli(['tasks', 'claim', id, '--json']));
  assert(receipt?.task?.id === id && receipt.claim?.epoch === epoch, 'vb did not claim the original task at the expected epoch');
}

async function detailHtml(get: Promise<Response>, title: string, label: string) {
  const response = await get;
  assert.equal(response.status, 200);
  const html = await response.text();
  assert(html.includes(`<h1>${title}</h1><span class="chip">${label}</span>`), 'Desk did not show the expected status on the original request');
  return html;
}

function timelineEntries(html: string) {
  const timelines = [...html.matchAll(/<ol class="timeline stack">([\s\S]*?)<\/ol>/gu)];
  assert.equal(timelines.length, 1, 'Expected exactly one work record');
  return [...timelines[0]![1]!.matchAll(/<li>([\s\S]*?)<\/li>/gu)].map(([, entry]) => ({
    kind: /<strong>([^<]+)<\/strong>/u.exec(entry!)?.[1],
    body: /<p class="copy">([^<]+)<\/p>/u.exec(entry!)?.[1],
  }));
}

async function withCliRequest(t: TestContext, target: 'shared' | 'empty', check: (request: {
  board: Board; rootId: string; channel: string;
  writeCalls: readonly string[];
  getDetail: (id?: string) => Promise<Response>;
  grantTechnicalDetail: (id: string) => (id?: string) => Promise<Response>;
  cli: Cli;
}) => Promise<void>, { noSync = true } = {}): Promise<void> {
  await withStockBoardCli((boardHttp) => deskLoopback(t, { commands: 'local-compose', create: true, boardHttp }), async (f, cli) => {
    const channel = f.spaces[target].id;
    const path = f.commands!.createPaths![target];
    const session = target === 'empty' ? f.tokens.empty : f.tokens.reader;
    if (target === 'empty') {
      const first = await f.sdk.tasks.list({ channel, state: 'all', limit: 1 });
      assert.equal(first.tasks.length, 0, 'Ready intake must not have an older task to select');
    }
    const home = await f.get('/', session, deskRequest());
    assert.equal(home.status, 200);
    const form = /<form id="desk-create"[^>]*data-csrf="([A-Za-z0-9_-]+)"[^>]*>([\s\S]*?)<\/form>/u.exec(await home.text());
    const csrf = form?.[1];
    const context = /^[a-f0-9]{64}(?=")/u.exec(form?.[2]?.split(`data-path="${path}" data-context="`)[1] ?? '')?.[0];
    assert(csrf && context, 'Home must grant this session a create in the target space');
    const intent = { text: rootText, noSync, needs: [] as string[] };
    const prepare = await f.postCommand(path, session, { context, csrf }, { phase: 'prepare', intent }, deskRequest());
    assert.equal(prepare.status, 200);
    const prepared = parseJson<{ submissionId: string; result: { kind: string } }>(await prepare.text());
    assert(prepared?.result?.kind === 'prepared', 'Desk did not prepare the original create');
    assert(typeof prepared.submissionId === 'string' && prepared.submissionId.length > 0, 'Desk did not issue a submission ID');
    const send = await f.postCommand(path, session, { context, csrf },
      { phase: 'send', submissionId: prepared.submissionId, intent }, deskRequest());
    assert.equal(send.status, 200);
    const confirmed = parseJson<{ submissionId: string; result: { kind: string; id: string } }>(await send.text());
    assert(confirmed?.submissionId === prepared.submissionId, 'The receipt does not match the original submission');
    assert(confirmed.result?.kind === 'confirmed', 'The original create was not confirmed');
    const rootId = confirmed.result.id;
    assert(typeof rootId === 'string' && /^[1-9]\d*$/u.test(rootId), 'Desk did not confirm a canonical root ID');

    await check({ board: f.sdk, channel, rootId, writeCalls: f.writeCalls,
      getDetail: (id = rootId) => f.get(`${path}/${id}`, session, deskRequest()),
      grantTechnicalDetail: (id) => {
        f.grantReaderTechnical(channel, id);
        return (root = id) => f.get(`${path}/${root}`, f.tokens.reader, deskRequest());
      },
      cli });
  });
}

test('K.cli: original Desk create → stock vb read and reply → exact Desk detail', { timeout: 30_000 }, (t) =>
  withCliRequest(t, 'shared', async ({ board, channel, rootId, getDetail, cli }) => {
    const before = parseJson<{ message: MessageView; replies: MessageView[] }>(await cli(['read', rootId, '--json']));
    assertFacts({ id: before.message.id, re: before.message.re, channel: before.message.channel, text: before.message.text,
      state: before.message.task?.state, owner: before.message.task?.owner, replies: before.replies.map(({ id }) => id) },
    { id: rootId, re: null, channel, text: rootText, state: 'ready', owner, replies: [] }, 'vb must read the original ready root');

    const posted = parseJson<{ outcome: string; message: MessageView }>(await cli(['reply', rootId, replyText, '--json']));
    assert(posted?.outcome === 'posted', 'vb did not acknowledge the reply');
    const { id: replyId, re, text, by } = posted.message;
    assert(typeof replyId === 'string' && /^[1-9]\d*$/u.test(replyId) && replyId !== rootId, 'Expected a new canonical reply ID');
    assertFacts({ re, text, actor: by.actor }, { re: rootId, text: replyText, actor: cliActor }, 'vb returned a different reply');

    const detail = await getDetail();
    assert.equal(detail.status, 200);
    const html = await detail.text();
    assert(/<h1>Interop fixture root<\/h1><span class="chip">待接单<\/span>/u.test(html), 'Detail must show the ready request');
    assertFacts(timelineEntries(html),
      [{ kind: '需求', body: rootText }, { kind: '回复', body: replyText }], 'Desk must render the root then the CLI reply');

    // The timeline does not expose message IDs; independently read the same thread on the local SDK.
    const { message, replies } = await board.thread(rootId);
    assertFacts({ id: message.id, re: message.re, channel: message.channel, text: message.text },
      { id: rootId, re: null, channel, text: rootText }, 'The independent Board read must return the same root');
    assertFacts(replies.map((reply) => ({ id: reply.id, re: reply.re, thread: reply.thread,
      channel: reply.channel, text: reply.text, actor: reply.by.actor })),
    [{ id: replyId, re: rootId, thread: message.thread, channel, text: replyText, actor: cliActor }], 'Board must have exactly the CLI reply');
  }));

test('C6.text K.cli: static help and independently new plain task/reply are not a Desk attempt', { timeout: 30_000 }, (t) =>
  withCliRequest(t, 'shared', async ({ board, channel, rootId, writeCalls, getDetail, grantTechnicalDetail, cli }) => {
    const response = await grantTechnicalDetail(rootId)();
    assert.equal(response.status, 200);
    const fields = [...(await response.text()).matchAll(/<textarea id="technical-ordinary-help" readonly wrap="soft" rows="4">([^<]*)<\/textarea>/gu)];
    assert.equal(fields.length, 1);
    const help = fields[0]![1]!;
    assert.equal(help, [
      '# 0.57.0 官方 CLI 的静态帮助；这两行不会发送请求或回复。',
      '# 不是 Desk 提交的转移、重试或恢复命令；不要删除 --help 后当作本次提交使用。',
      'vb tasks create --help',
      'vb reply --help',
    ].join('\n'));
    const argv = help.split('\n').filter((line) => !line.startsWith('# ')).map((line) => line.split(' '));
    assert.deepEqual(argv, [['vb', 'tasks', 'create', '--help'], ['vb', 'reply', '--help']]);

    const readTasks = async () => {
      const { tasks, cursor } = await board.tasks.list({ channel, state: 'all', limit: 100 });
      if (cursor) assert.equal((await board.tasks.list({ channel, state: 'all', after: cursor, limit: 1 })).tasks.length, 0);
      return tasks.map(({ message }) => message.id).sort();
    };
    const before = await board.thread(rootId, { after: rootId });
    assertFacts({ noSync: before.message.noSync, owner: before.message.task?.owner, author: before.message.by.actor,
      replies: before.replies }, { noSync: false, owner, author: owner, replies: [] }, 'Expected a sync-eligible Desk root');
    const initialTasks = await readTasks();
    const helpStart = writeCalls.length;
    const createUsage = await cli(argv[0]!.slice(1), 0);
    const replyUsage = await cli(argv[1]!.slice(1), 0);
    assert.match(createUsage, /^usage: board tasks create <channel\|id> \[text\] \[options\]/u);
    for (const flag of [/^ +--needs\b/mu, /^ +--file\b/mu, /^ +--no-sync\b/mu]) assert.match(createUsage, flag);
    assert.match(replyUsage, /^usage: board reply <id> \[text\] \[options\]/u);
    assert.match(replyUsage, /^ +--no-sync\b/mu);
    assertFacts(await board.thread(rootId, { after: rootId }), before, 'Help changed the Desk root or thread');
    assertFacts(await readTasks(), initialTasks, 'Help changed the Board task set');
    assert.deepEqual(writeCalls.slice(helpStart), [], 'Stock help must bypass the writing backend');

    // Fresh fixture operands, not selected from HTML or bound to a Desk submission.
    const first = await cliTask(cli, ['create', channel, 'Fixture prerequisite alpha', '--no-sync'], 'created');
    const second = await cliTask(cli, ['create', channel, 'Fixture prerequisite beta', '--no-sync'], 'created');
    const needs = [second.id, first.id]; // Deliberately not creation order.
    const taskTitle = 'New task from the independent CLI';
    const taskText = `${taskTitle}\n  Keep the two selected prerequisites in order.`;
    const start = writeCalls.length;
    const created = await cliTask(cli, ['create', channel, taskText, '--no-sync', '--needs', second.id, '--needs', first.id], 'created');
    const note = 'New ordinary supplement from the independent CLI\n  Keep this reply off mirrors.';
    const { outcome, message } = parseJson<{ outcome: string; message: MessageView }>(
      await cli(['reply', rootId, note, '--no-sync', '--json']));
    assert.equal(outcome, 'posted');
    assert(new Set([rootId, ...needs, created.id, message.id]).size === 5 && /^[1-9]\d*$/u.test(message.id));

    const author = { actor: cliActor, principal: cliActor, profile: null }; // The fixture's own unprofiled person.
    const shape = ({ id, re, replyTo, thread, channel, text, by, noSync }: MessageView) =>
      ({ id, re, replyTo, thread, channel, text, by, noSync });
    const freshTask = await board.thread(created.id, { after: created.id });
    assert(freshTask.message.thread && freshTask.message.thread !== before.message.thread);
    assertFacts(shape(freshTask.message),
      { id: created.id, re: null, replyTo: null, thread: created.thread, channel, text: taskText, by: author, noSync: true },
      'Board must read the new CLI root with exact multiline text, thread and author');
    assertFacts(freshTask.replies, [], 'The new task did not receive the other root’s supplement');
    const task = freshTask.message.task;
    assert(task);
    assertFacts({ owner: task.owner, by: task.by, state: task.state, needs: task.needs, assigned: task.for, claim: task.claim },
      { owner: cliActor, by: cliActor, state: 'waiting', needs, assigned: null, claim: null },
      'The CLI owns the waiting task with its independently ordered prerequisites');
    assertFacts(await readTasks(), [...initialTasks, ...needs, created.id].sort(), 'Expected only the fresh fixture tasks');

    const freshRoot = await board.thread(rootId, { after: rootId });
    assertFacts(freshRoot.message, before.message, 'A private ordinary reply did not change the sync-eligible Desk root');
    assertFacts(freshRoot.replies.map(shape), [
      { id: message.id, re: rootId, replyTo: null, thread: before.message.thread, channel, text: note, by: author, noSync: true },
    ], 'The independent CLI authored one private root-level supplement on the distinct Desk thread');
    assert(freshRoot.replies[0]!.task === undefined, 'An ordinary reply is not a task operation');
    const taskHtml = await detailHtml(getDetail(created.id), taskText, '排队中');
    assertFacts(timelineEntries(taskHtml), [{ kind: '需求', body: taskText }], 'Fresh Desk shows the new task only');
    assertFacts([...taskHtml.matchAll(/<li><a data-read href="[^"]+\/requests\/(\d+)">Fixture prerequisite (?:alpha|beta)<\/a>/gu)]
      .map(([, id]) => id), needs, 'Fresh Desk preserves the ordered prerequisite selection');
    assertFacts(timelineEntries(await detailHtml(getDetail(), rootText, '待接单')),
      [{ kind: '需求', body: rootText }, { kind: '回复', body: note }], 'Fresh Desk shows just the original root and new supplement');
    assert.deepEqual(writeCalls.slice(start), ['createTask', 'post'], 'Only the two ordinary writes reached the backend');
  }, { noSync: false }));

test('K.cli: exact owner enables ready intake → signed-in Desk shows the settled result', { timeout: 30_000 }, (t) =>
  withCliRequest(t, 'empty', async ({ board, channel, rootId, getDetail, cli }) => {
    const source = async () => {
      const { message: { id, re, channel, text, version, task } } = await board.thread(rootId);
      assert(task, 'The confirmed request must be a task root');
      return { version, facts: { id, re, channel, text, owner: task.owner, author: task.by, assigned: task.for,
        state: task.state, epoch: task.epoch, claim: task.claim === null ? null : { actor: task.claim.actor }, result: task.result } };
    };
    const resultPanels = (html: string) =>
      [...html.matchAll(/<section class="panel result stack">([\s\S]*?)<\/section>/gu)].map(([, body]) => body!.trim());
    const initial = await source();
    const ready = initial.facts;
    assert(Number.isSafeInteger(initial.version), 'Expected an independent root version');
    assertFacts(ready, { id: rootId, re: null, channel, text: rootText, owner, author: owner,
      assigned: null, state: 'ready', epoch: 0, claim: null, result: null }, 'Board must show the unassigned Desk root');

    const intake = ['tasks', 'claim', '--ready', channel];
    const declined = parseJson<{ reason: string }>(await cli([...intake, '--json'], 1));
    assert(declined?.reason === 'nothing_ready', 'Owner-omitted intake must report nothing_ready');
    assertFacts(await source(), initial, 'Owner-omitted intake changed the task or its version');

    const claimed = parseJson<{ task: { id: string }; claim: { epoch: number } }>(
      await cli([...intake, '--from', ready.owner, '--json']));
    assert(claimed?.task?.id === rootId && claimed.claim?.epoch === 1, 'vb must hold the original root at epoch one');
    assertFacts((await source()).facts, { ...ready, state: 'claimed', epoch: 1, claim: { actor: cliActor } },
      'Board must show the distinct CLI claimant without changing the owner or assigning the task');
    const claimedHtml = await detailHtml(getDetail(), rootText, '进行中');
    assert.equal(resultPanels(claimedHtml).length, 0);
    assert.match(claimedHtml, /本次从 Board 读取：已接单。实际工作未确认。/u);
    assert(!claimedHtml.includes(cliActor), 'Ordinary detail must not disclose the raw CLI actor');

    const result = 'CLI handoff: review packet complete';
    const settled = parseJson<{ task: { id: string }; outcome: string }>(
      await cli(['tasks', 'complete', rootId, result, '--json']));
    assert(settled?.task?.id === rootId && settled.outcome === 'completed', 'vb did not settle the original root');
    assertFacts((await source()).facts, { ...ready, state: 'completed', epoch: 1, result },
      'Board must show the exact result, unchanged owner and assignment, and no live claim');
    const detail = await detailHtml(getDetail(), rootText, '已完成');
    const panels = resultPanels(detail);
    assert.equal(panels.length, 1, 'A completed request must have exactly one result panel');
    assert(panels[0] === `<h2>结果</h2><p class="copy">${result}</p>`, 'The result panel must display the actual Board settlement');
    assert.match(detail, /本次从 Board 读取：没有当前接单者。实际工作未确认。/u);
    assert(!detail.includes(cliActor), 'Ordinary detail must not disclose the raw CLI actor');
  }));

test('K.cli: owner changes dependencies → signed-in Desk renders the exact ordered prerequisites and readiness', { timeout: 45_000 }, (t) =>
  withCliRequest(t, 'shared', async ({ board, channel, rootId, getDetail, cli }) => {
    const survivor = await cliTask(cli, ['create', channel, 'Interop survivor prerequisite', '--no-sync'], 'created');
    const replacement = await cliTask(cli, ['create', channel, 'Interop replacement prerequisite', '--no-sync'], 'created');
    const title = 'Interop dependent task';
    const { id } = await cliTask(cli,
      ['create', channel, title, '--no-sync', '--needs', survivor.id, '--needs', rootId], 'created');
    const survivorRow = { id: survivor.id, title: 'Interop survivor prerequisite', state: 'ready' };
    const replacementRow = { id: replacement.id, title: 'Interop replacement prerequisite', state: 'ready' };
    const deskRow = { id: rootId, title: rootText, state: 'ready' };

    async function observe(state: 'waiting' | 'ready', rows: readonly { id: string; title: string; state: string }[]) {
      const { message } = await board.thread(id);
      assertFacts({
        id: message.id, re: message.re, channel: message.channel, text: message.text, owner: message.task?.owner,
        state: message.task?.state, needs: message.task?.needs,
      }, { id, re: null, channel, text: title, owner: cliActor, state, needs: rows.map((row) => row.id) },
      'Board did not return the exact same CLI-owned task, state and ordered prerequisites');

      const html = await detailHtml(getDetail(id), title, state === 'waiting' ? '排队中' : '待接单');
      const sections = [...html.matchAll(/<section\b[^>]* aria-labelledby="dependency-heading">([\s\S]*?)<\/section>/gu)];
      assert.equal(sections.length, 1, 'Expected exactly one prerequisite section');
      const section = sections[0]![1]!;
      const lists = [...section.matchAll(/<ul class="dependencies stack">([\s\S]*?)<\/ul>/gu)];
      assert.equal(lists.length, rows.length === 0 ? 0 : 1, 'Unexpected prerequisite list count');
      assert.equal(section.includes('<p>本次没有可显示的前置请求。</p>'), rows.length === 0, 'Unexpected prerequisite empty state');
      const entries = [...(lists[0]?.[1] ?? '').matchAll(/<li>([\s\S]*?)<\/li>/gu)].map(([, entry]) => ({
        href: /<a data-read href="([^"]+)">/u.exec(entry!)?.[1],
        title: /<a data-read href="[^"]+">([^<]+)<\/a>/u.exec(entry!)?.[1],
        state: /<p>Board 状态：([^<]+)<\/p>/u.exec(entry!)?.[1],
      }));
      assertFacts(entries, rows.map((row) => ({
        href: `/spaces/${encodeURIComponent(channel)}/requests/${row.id}`, title: row.title, state: row.state,
      })), 'Desk did not render exactly the current prerequisite rows in Board order');
    }

    await observe('waiting', [survivorRow, deskRow]);
    await cliTask(cli, ['needs', id, replacement.id, survivor.id], 'set', id);
    await observe('waiting', [replacementRow, survivorRow]);
    const unchanged = (await board.thread(survivor.id)).message;
    const cycle = await cli(['tasks', 'needs', survivor.id, id, '--json'], 2);
    assert(/invalid_needs|would wait for each other/u.test(cycle), 'vb did not classify the proposed dependency cycle');
    assertFacts((await board.thread(survivor.id)).message, unchanged, 'Rejected cycle changed the prerequisite root');
    await observe('waiting', [replacementRow, survivorRow]);
    await cliTask(cli, ['needs', id, survivor.id], 'set', id);
    await observe('waiting', [survivorRow]);

    // A remaining dependency's completion, not a synthetic state change, readies the task.
    await claimCliTask(cli, survivor.id);
    await cliTask(cli, ['fail', survivor.id, 'Prerequisite requires another try'], 'failed', survivor.id);
    await observe('waiting', [{ ...survivorRow, state: 'failed' }]);
    await cliTask(cli, ['reopen', survivor.id], 'reopened', survivor.id);
    await observe('waiting', [survivorRow]);
    await claimCliTask(cli, survivor.id, 2);
    await cliTask(cli, ['complete', survivor.id, 'Interop prerequisite verified'], 'completed', survivor.id);
    await observe('ready', [{ ...survivorRow, state: 'completed' }]);
    await cliTask(cli, ['needs', id, '--none'], 'set', id);
    await observe('ready', []);
  }));

test('K.cli: owner reopens a failed task → signed-in Desk shows ready on the original thread with its work record', { timeout: 45_000 }, (t) =>
  withCliRequest(t, 'empty', async ({ board, channel, rootId, getDetail, grantTechnicalDetail, cli }) => {
    const title = 'Interop retry task';
    const firstNote = 'Interop retry: original attempt';
    const failure = 'Interop retry: initial check failed';
    const nextNote = 'Interop retry: preparing another attempt';
    const { id } = await cliTask(cli, ['create', channel, title, '--no-sync'], 'created');
    const { message: original } = await board.thread(id);
    assertFacts({ id: original.id, re: original.re, channel: original.channel, text: original.text, owner: original.task?.owner,
      state: original.task?.state, epoch: original.task?.epoch },
    { id, re: null, channel, text: title, owner: cliActor, state: 'ready', epoch: 0 }, 'Expected a new ready task owned by the CLI actor');

    async function reply(text: string) {
      const receipt = parseJson<{ outcome: string; message: MessageView }>(await cli(['reply', id, text, '--no-sync', '--json']));
      assert(receipt?.outcome === 'posted' && /^[1-9]\d*$/u.test(receipt.message?.id), 'vb did not post a canonical reply');
      return { id: receipt.message.id, text };
    }

    async function observe(state: 'failed' | 'ready', reason: string | null, notes: readonly { id: string; text: string }[]) {
      const { message, replies } = await board.thread(id);
      assertFacts({ id: message.id, re: message.re, thread: message.thread, channel: message.channel, text: message.text,
        owner: message.task?.owner, epoch: message.task?.epoch, state: message.task?.state, claim: message.task?.claim,
        reason: message.task?.reason },
      { id, re: null, thread: original.thread, channel, text: title, owner: cliActor, epoch: 1, state, claim: null, reason },
      'Board did not return the original root at the expected state after attempt one');
      assertFacts(replies.map((note) => ({
        id: note.id, text: note.text, re: note.re, thread: note.thread, channel: note.channel, actor: note.by.actor,
      })), notes.map((note) => ({ ...note, re: id, thread: original.thread, channel, actor: cliActor })),
      'Board did not keep the exact replies on the original thread');
      const tasks = await board.tasks.list({ channel, state: 'all', limit: 10 });
      assertFacts(tasks.tasks.map(({ message }) => message.id).sort(), [id, rootId].sort(), 'Retry must not create a replacement task');

      const html = await detailHtml(getDetail(id), title, state === 'failed' ? '没做成' : '待接单');
      const panels = [...html.matchAll(/<section class="panel issue stack">([\s\S]*?)<\/section>/gu)].map(([, body]) => body!.trim());
      assertFacts(panels, reason === null ? [] : [`<h2>没做成</h2><p class="copy">${reason}</p>`],
        'Desk must show the current failure only while the task is failed');
      assertFacts(timelineEntries(html),
        [{ kind: '需求', body: title }, ...notes.map(({ text }) => ({ kind: '回复', body: text }))],
        'Desk did not show the exact work record on the original thread');
    }

    const first = await reply(firstNote);
    await claimCliTask(cli, id);
    await cliTask(cli, ['fail', id, failure], 'failed', id);
    await observe('failed', failure, [first]);
    const c10 = /技术详情|<details[^>]+agent-tech|任务所有者 \(task\.owner\)|任务发起者 \(task\.by\)|<(?:textarea|label)\b[^>]*\s(?:id|for)="technical-(?:read|ordinary-help|reopen)"|vb (?:read|tasks reopen|tasks create --help|reply --help)/u;
    assert.doesNotMatch(await detailHtml(getDetail(id), title, '没做成'), c10, 'Ordinary detail leaked C10');
    const granted = grantTechnicalDetail(id);
    const html = await detailHtml(granted(), title, '没做成');
    assert.notEqual(rootId, id, 'The adjacent Desk-created root must be outside the exact grant');
    assert.doesNotMatch(await detailHtml(granted(rootId), rootText, '待接单'), c10,
      'The same signed reader received C10 for an ungranted root in the granted channel');
    const technical = /<details class="panel agent-tech">([\s\S]*?)<\/details>/u.exec(html)?.[1];
    assert(technical, 'Expected a default-closed C10 disclosure on the failed root');
    assert(!/<(?:form|button|a)\b/u.test(technical), 'Technical disclosure must not run commands');
    assert(technical.includes(`<p>观察到的任务所有者：<bdi class="copy">${cliActor}</bdi></p>`), 'Missing separate observed owner');
    assert.match(technical, /<p>独立确认使用该凭据的调用者是此任务的实际所有者，并且确实有权重新打开这一个任务；无法确认就停止。<\/p>/u);
    assert.match(technical, /<p>Desk 不验证 CLI 连接、凭据、所有者身份或有效权限，也不授予重新打开任务的权限。<\/p>/u);
    assert.match(technical, /<p>Desk 不验证 CLI 连接、凭据或读取权限，也不授予读取完整讨论串或待处理计划的权限。<\/p>/u);
    assert.match(technical, /<p>结果不确定时不要重发；后续状态不能证明是哪次操作生效，也不能排除请求迟到。<\/p>/u);
    assert.match(technical, /<p>这是外部 Board 变更，不是 Desk 重试、放行、开始工作的证明，也不能继续原提交。<\/p>/u);
    const recipes = [...technical.matchAll(/<textarea id="technical-(read|ordinary-help|reopen)" readonly wrap="soft" rows="\d+">([^<]*)<\/textarea>/gu)];
    assert.deepEqual(recipes.map(([, kind]) => kind), ['read', 'ordinary-help', 'reopen']);
    const [, , read] = recipes[0]!;
    const [, , reopen] = recipes[2]!;
    const shared = '# 独立确认 CLI 连接同一个 Board，并使用调用者自己的现有凭据；无法确认就停止。';
    const readSyntax = new RegExp(`^${shared}\\n` +
      '# 此读取可能返回整个讨论串和待处理计划；使用或转发前，独立确认读者有权访问全部内容；无法确认就停止。\\n' +
      '# Desk 不验证 CLI 连接、凭据或读取权限，也不授予读取完整讨论串或待处理计划的权限。\\n' +
      'vb read &#39;([1-9][0-9]{0,15})&#39;(?![\\s\\S])', 'u');
    const reopenSyntax = new RegExp(`^${shared}\\n` +
      '# 独立确认使用该凭据的调用者是此任务的实际所有者，并且确实有权重新打开这一个任务；无法确认就停止。\\n' +
      '# Desk 不验证 CLI 连接、凭据、所有者身份或有效权限，也不授予重新打开任务的权限。\\n' +
      '# 变更前先重新读取，变更后再读取实际结果；本页状态只是一次观察。\\n' +
      '# 结果不确定时不要重发；后续状态不能证明是哪次操作生效，也不能排除请求迟到。\\n' +
      '# 这是外部 Board 变更，不是 Desk 重试、放行、开始工作的证明，也不能继续原提交。\\n' +
      'vb tasks reopen &#39;([1-9][0-9]{0,15})&#39;(?![\\s\\S])', 'u');
    const readId = readSyntax.exec(read!)?.[1];
    const reopenId = reopenSyntax.exec(reopen!)?.[1];
    assert(readId === id && reopenId === id && Number.isSafeInteger(Number(readId)), 'Unexpected recipe bytes or operand');

    const readBefore = await cli(['read', readId]);
    for (const line of [`#${id}  `, `  ↳ #${first.id}  `]) {
      assert(readBefore.split('\n').some((entry) => entry.startsWith(line)), 'Plain read did not identify the exact root and reply');
    }
    assert(readBefore.includes(title) && readBefore.includes(firstNote), 'Plain read did not return the original thread contents');

    assert.equal((await cli(['tasks', 'reopen', reopenId])).trim(), `reopened ${id}`);
    const readAfter = await cli(['read', readId]);
    assert(readAfter.includes(`#${id}  `) && readAfter.includes(`  ↳ #${first.id}  `), 'Plain readback lost the original thread');
    await observe('ready', null, [first]);
    const ready = await detailHtml(granted(), title, '待接单');
    const readyFields = [...ready.matchAll(/<textarea id="technical-(read|ordinary-help)" readonly wrap="soft" rows="\d+">[^<]+<\/textarea>/gu)];
    assert.deepEqual(readyFields.map(([, kind]) => kind), ['read', 'ordinary-help'],
      'Fresh authorized read must retain both read and ordinary-help fields');
    assert.doesNotMatch(ready, /<(?:textarea|label)\b[^>]*\s(?:id|for)="technical-reopen"|vb tasks reopen/u,
      'Fresh authorized read must remove the reopen field, label, and command');
    const next = await reply(nextNote);
    await observe('ready', null, [first, next]);
  }));
