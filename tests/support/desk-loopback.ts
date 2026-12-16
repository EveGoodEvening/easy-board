import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, ServerResponse, type RequestListener } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { board, BoardError, type Attachment, type Board, type Me, type ThreadView } from '@vercel/board';
import { local } from '@vercel/board/backend-local';
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type Request } from 'playwright';
import type { ConnectGuideInput } from '../../src/domain/connect-guide.js';
import type { SpaceSettingsRef, SpaceSettingsValue } from '../../src/domain/space-settings.js';
import type { BoardSpaceRights } from '../../src/server/access.js';
import { createAuth } from '../../src/server/auth.js';
import { createSelfSession, isSelfSessionPath } from '../../src/server/self-session.js';
import type { LocalBoardDownloadSource, LocalBoardEventSource } from '../../src/server/board/local-reader.js';
import type { CommandFile, CommandOwnership, CommandPhase, LocalRequestSource } from '../../src/server/board/local-requests.js';
import type { AccessConfig, SubjectId } from '../../src/server/config.js';
import { createDeskReadHandler, createDeskSettings, deskSessionCookie, DeskLocalBoard,
  type AgentRegistration, type GuideRegistration } from '../../src/server/desk-routes.js';
import type { SpaceSettingsAuthoritySnapshot, SpaceSettingsBinding } from '../../src/server/space-settings.js';
import { mapAuthLifecycle, type LifecycleHooks } from './auth-lifecycle.js';
import { sanitized, type SignInIssuer, type SignInKeyOptions, type SignInTrust, verify } from './sign-in-issuer.js';

const fixtureScope = { tenantId: 'local-team', installationId: 'local-installation', boardId: 'local-board' };
const issuer = 'https://desk-fixture.invalid';
const otherIssuer = 'https://second-desk-fixture.invalid';
const audience = 'desk-local';
const kid = 'local-key';
const reader = { issuer, subject: 'reader' };
const reviewer = { issuer, subject: 'reviewer' };
const emptyReader = { issuer, subject: 'empty-reader' };
const boardOnlyReader = { issuer, subject: 'board-only-reader' };
const otherReader = { issuer: otherIssuer, subject: reader.subject };
const otherReviewer = { issuer: otherIssuer, subject: reviewer.subject };
const guideReader = { issuer, subject: 'guide-reader' };
const audienceReader = { issuer, subject: 'audience-reader' };
const uninvited = { issuer, subject: 'entry-uninvited' };
const rosterAdmin = { issuer, subject: 'roster-admin' };
const rosterSurvivor = { issuer, subject: 'roster-survivor' };
const rosterLiteral = { issuer: otherIssuer, subject: '用户\r\n</code><script>\u202e' };
const rosterEmpty = { issuer: '', subject: '' };
type TeamObservation = Readonly<SubjectId & Pick<AccessConfig, 'tenantId' | 'installationId'> & {
  source: object; validFrom: number; expiresAt: number; eligible: boolean;
}>;
const agentViewers = {
  technical: { issuer, subject: 'agent-technical-reader' },
  list: { issuer, subject: 'agent-list-reader' },
  instruction: { issuer, subject: 'agent-instruction-reader' },
};
const spaces = {
  shared: { id: 'work', title: '产品请求' },
  restricted: { id: 'work/restricted-case', title: '受限盘点空间' },
  empty: { id: 'work/questions', title: '团队答疑' },
  noRights: { id: 'work/provider-denial', title: '未授予读取权的空间' },
  quiet: { id: 'work/quiet', title: '没有等待事项的空间' },
};

const pathOf = ({ id }: { id: string }) => `/spaces/${encodeURIComponent(id)}`;

const filterSpaces = {
  bugs: { id: 'work/bugs', title: '缺陷请求' },
  features: { id: 'work/features', title: '功能请求' },
  long: { id: 'a'.repeat(2048), title: '最长路径测试空间' },
};
type CreatorFact = {
  spaceId: string; rootId: string; version: number; principal: { issuer: string; subject: string };
};
type ReadOperation = {
  kind: 'poll' | 'summaries' | 'tasks' | 'detail';
  channel: string | undefined;
  cursor: string | undefined;
  rootId?: string;
  state?: string | readonly string[] | undefined;
};
type CommandOperation = { kind: 'me' | 'actors' | 'posted' | 'reply' | 'create' | 'target' | 'receipt' | 'upload';
  id?: string | undefined; channel?: string; needs?: readonly string[]; after?: string | undefined; limit?: number | undefined;
  file?: { name: string; type: string; size: number } };
type CommandFlight = { phase: CommandPhase['phase']; flight: string; submissionId?: string | undefined };
type CommandManifest = ReadonlySet<string>;

type RequestTrace = {
  id: number; path: string; kind: 'navigation' | 'fetch' | 'direct'; method: string;
  auth: { token: string; stores: string[]; operation?: 'read' | 'csrf' | 'mutation'; action?: string }[];
  operations: ReadOperation[];
  polls: { query: Parameters<Board['poll']>[0]; cursor: string | undefined }[];
  sdkMeCalls: number;
  status?: number;
  closed?: boolean;
  whenClosed?: Promise<void>;
  headersAttempted?: boolean;
  forwarding?: 'started' | 'settled' | 'closed-without-forward';
  nativeCommitted?: boolean;
  ownership?: CommandOwnership[];
  command?: CommandFlight;
  commandOps?: CommandOperation[];
  environmentMe?: number;
  environmentSettings?: string[];
};
type SelectRequest = (request: RequestTrace) => boolean;
type PageWire = { status: number; headers: Record<string, string>; bytes: Buffer };

type FramedCommand = Exclude<CommandPhase, { phase: 'reconcile' }>;
export type FixtureFile = CommandFile & { bytes: Buffer };

export function commandFrame(context: string, input: FramedCommand, files: readonly FixtureFile[]) {
  const envelope = { version: 1, phase: input.phase, flight: randomUUID().replaceAll('-', ''), context,
    ...('submissionId' in input && { submissionId: input.submissionId }), ...input.intent,
    files: files.map(({ name, dataMime, size }) => ({ name, dataMime, size })) };
  const metadata = Buffer.from(JSON.stringify(envelope));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(metadata.length);
  return Buffer.concat([prefix, metadata, ...files.map(({ bytes }) => bytes)]);
}

export async function nativeDeskFiles(t: TestContext, files: readonly { name: string; bytes: Buffer }[]) {
  const directory = await mkdtemp(join(tmpdir(), 'desk-selected.'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return await Promise.all(files.map(async (file, i) => {
    const parent = join(directory, String(i));
    await mkdir(parent);
    const path = join(parent, file.name);
    await writeFile(path, file.bytes);
    return { ...file, path };
  }));
}

export async function proveNativeDownloads(page: Page, links: Locator, sdk: Board,
  attachments: readonly Attachment[],
  fixture: readonly { name: string; bytes: Buffer }[]) {
  assert.equal(await links.count(), fixture.length);
  assert.equal(attachments.length, fixture.length);
  const literal: string[] = [];
  for (const [i, expected] of fixture.entries()) {
    const link = links.nth(i);
    const href = await link.getAttribute('href');
    assert(href);
    literal.push(href);
    const pending = page.waitForEvent('download');
    await link.press('Enter');
    const saved = await pending;
    const actual = attachments[i]!;
    assert.equal(saved.suggestedFilename(), expected.name);
    assert.equal(await saved.failure(), null);
    const sdkBytes = Buffer.from(await (await sdk.download(actual.id)).arrayBuffer());
    const disk = await readFile(await saved.path());
    assert.deepEqual(sdkBytes, expected.bytes);
    assert.deepEqual(disk, sdkBytes);
  }
  return literal;
}

async function provisionFilters(sdk: Board) {
  const alpha = sdk.as('fixture-filter-alpha');
  const beta = sdk.as('fixture-filter-beta');
  const later = sdk.as('fixture-unoffered-claimant');
  const privateWorker = sdk.as('fixture-forbidden-claimant');
  const unmapped = sdk.as('fixture-unmapped-claimant');
  const actors = {
    alpha: (await alpha.me()).actor, beta: (await beta.me()).actor, later: (await later.me()).actor,
    forbidden: (await privateWorker.me()).actor, unmapped: (await unmapped.me()).actor,
  };
  const ids = { alpha: 'filter-alpha', beta: 'filter-beta', later: 'later-assistant', forbidden: 'forbidden-assistant' };
  const { bugs, features } = filterSpaces;
  const create = async (channel: string, text: string) => (await sdk.tasks.create(channel, text)).task;
  const roots = {
    match: await create(bugs.id, '验证移动端按钮'),
    otherAssistant: await create(bugs.id, '验证深色主题'),
    otherCreator: await create(bugs.id, '验证历史记录'),
    ready: await create(bugs.id, '验证键盘导航'),
    otherSpace: await create(features.id, '验证主题设置'),
    inbox: await create(features.id, '确认功能范围'),
    unmapped: (await sdk.tasks.create(bugs.id, { text: '验证筛选标题', labels: { creator: reader.subject } })).task,
    forbidden: await create(spaces.restricted.id, '禁止出现的筛选请求'),
  };
  const alphaClaim = await alpha.tasks.claim(roots.match.id, { lease: 600 });
  await beta.tasks.claim(roots.otherAssistant.id, { lease: 600 });
  await alpha.tasks.claim(roots.otherCreator.id, { lease: 600 });
  await alpha.tasks.claim(roots.otherSpace.id, { lease: 600 });
  await privateWorker.tasks.claim(roots.forbidden.id, { lease: 600 });
  await unmapped.tasks.claim(roots.unmapped.id, { lease: 600 });
  await sdk.tasks.block(roots.inbox.id, '需要确认范围', { kind: 'needs_input' });
  const current = async (key: keyof typeof roots) => (await sdk.thread(roots[key].id)).message;
  const fact = async (key: keyof typeof roots, principal: SubjectId): Promise<CreatorFact> => {
    const message = await current(key);
    return { spaceId: message.channel, rootId: message.id, version: message.version, principal: { ...principal } };
  };
  const creators = await Promise.all([
    fact('match', reader), fact('otherAssistant', reader), fact('otherCreator', reviewer), fact('ready', reader),
    fact('otherSpace', reader), fact('forbidden', reader),
  ]);
  const hrefs = Object.fromEntries(Object.entries(roots).map(([key, root]) =>
    [key, `${pathOf({ id: root.channel })}/requests/${root.id}`])) as Record<keyof typeof roots, string>;
  return {
    spaces: filterSpaces, roots, hrefs, actors, ids, creators, current, fact, reader, reviewer,
    assistants: [
      [actors.alpha, { id: ids.alpha, name: '界面助手甲' }], [actors.beta, { id: ids.beta, name: '界面助手乙' }],
      [actors.later, { id: ids.later, name: '后加入的助手' }], [actors.forbidden, { id: ids.forbidden, name: '禁止出现的助手' }],
    ] as const,
    async changeClaimant() {
      await alphaClaim.release();
      await later.tasks.claim(roots.match.id, { lease: 600 });
    },
  };
}

async function provisionDependencies(sdk: Board) {
  async function seed(space: keyof typeof spaces, title: string, needs: string[] = []) {
    const { task } = await sdk.tasks.create(spaces[space].id, { text: title, needs });
    return { id: task.id, channel: task.channel, title, path: `${pathOf(spaces[space])}/requests/${task.id}` };
  }
  const sameC = await seed('shared', '甲：收尾确认');
  const crossA = await seed('empty', '跨空间 <b>核对</b> & "引号"');
  const sameB = await seed('shared', '乙：已经核对');
  const secret = await seed('restricted', '隐私：限审阅前置');
  const failed = await seed('shared', '前置失败');
  const canceled = await seed('shared', '前置取消');
  const ordered = await seed('shared', '交付前的顺序', [sameB.id, crossA.id, sameC.id]);
  const concealed = await seed('shared', '受限前置之间', [sameB.id, secret.id, sameC.id]);
  const combined = await seed('shared', '组合前置请求', [sameB.id, secret.id, crossA.id]);
  const states = await seed('shared', '状态来源核对', [sameB.id, failed.id, canceled.id, sameC.id]);
  const completedOnly = await seed('shared', '已完成前置的独立状态', [sameB.id]);
  const hiddenOnly = await seed('shared', '仅有隐藏前置', [secret.id]);
  const none = await seed('shared', '无前置的独立请求');
  const local = await seed('shared', '同空间前置请求', [sameC.id]);
  await (await sdk.tasks.claim(sameB.id, { lease: 600 })).complete('仅在目的页的前置结果');
  await (await sdk.tasks.claim(failed.id, { lease: 600 })).fail('仅在目的页的失败说明');
  await sdk.tasks.cancel(canceled.id, '仅在目的页的取消说明');
  await sdk.reply(secret.id, '不得泄露的受限需求正文');
  await sdk.reply(ordered.id, '依赖请求的第一条历史');
  await sdk.reply(ordered.id, '依赖请求的第二条历史');
  return { sameB, crossA, sameC, secret, failed, canceled, ordered, concealed, combined, states, completedOnly, hiddenOnly, none, local };
}

async function authFixture(issuer: string, now: () => number, hooks?: LifecycleHooks, installation = fixtureScope,
  lookupOutcome?: (outcome: 'present' | 'missing' | 'error') => void) {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sessions = mapAuthLifecycle({
    ...installation, issuer, audience, resource: 'desk-loopback-auth', incarnation: 1n,
  }, now, hooks);
  const { lifecycle } = sessions;
  const jwks = { keys: [{ ...key.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }] };
  const authOptions = { installation, issuer, audience, jwks };
  const credentialLifecycle = lookupOutcome ? {
    ...lifecycle,
    async readSession(...args: Parameters<typeof lifecycle.readSession>) {
      try {
        const session = await lifecycle.readSession(...args);
        lookupOutcome(session ? 'present' : 'missing');
        return session;
      } catch (error) {
        lookupOutcome('error');
        throw error;
      }
    },
  } : lifecycle;
  const auth = createAuth({ ...authOptions, now, lifecycle: credentialLifecycle });
  async function session({ subject }: SubjectId) {
    const attempt = await auth.beginLogin();
    assert.ok(attempt);
    const iat = now();
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({ iss: issuer, aud: audience, sub: subject, iat, exp: iat + 3600,
      nonce: attempt.nonce })).toString('base64url');
    const payload = `${header}.${claims}`;
    const jwt = `${payload}.${sign('RSA-SHA256', Buffer.from(payload), key.privateKey).toString('base64url')}`;
    const issued = await auth.completeLogin(attempt.browserSession, attempt.state, async () => jwt);
    assert.ok(issued);
    return issued.token;
  }
  return { auth, session, authOptions, sessions, credentialLifecycle };
}

type Grants = ConnectGuideInput['grants'];
const checks = ['creation', 'installation', 'attachment', 'membership'] as const;
export const connectFixture = {
  now: 1_800_000_000_000,
  candidateName: '#candidate-fixture',
  boundName: '#mapped-fixture',
  sourceClass: '本地观察夹具',
  command: '/invite @board_desk_fixture',
  target: {
    connectorId: 'fixture-connector', ownerProjectId: 'fixture-owner', slackInstallId: 'fixture-slack-install',
    workspaceId: 'fixture-workspace', appId: 'fixture-app', projectId: 'fixture-project',
    environmentId: 'fixture-environment', channelId: 'fixture-bound',
  },
} as const;
const candidate = { ...connectFixture.target, channelId: 'fixture-candidate' };

function connectSnapshot(boardRevision: string, spaceId: string, observationGeneration = 'observations-1'): GuideRegistration {
  const scopeInfo = { ...fixtureScope, deskInstallationId: fixtureScope.installationId, boardRevision, spaceId,
    sourceId: 'fixture-observer', sourceClass: connectFixture.sourceClass, observationGeneration };
  const { now, target, candidateName, boundName } = connectFixture;
  const mappingGeneration = 'mapping-1';
  const candidateGeneration = 'candidates-1';
  const fact = { scope: scopeInfo, observedAt: now - 1000, validUntil: now + 10_000, subject: target };
  const positive = { ...fact, status: 'present' } as const;
  const missing = { ...fact, status: 'absent' } as const;
  const setup: Grants['setup'] = {
    context: target, checks, candidates: [candidate], checkTargetGeneration: 'checks-1',
  };
  const bound: Grants['bound'] = { target, checks, incident: true, repair: true };
  return {
    scope: scopeInfo, candidateGeneration, mappingGeneration, admittedHistoryGenerations: [],
    grants: [
      { principal: reader, scope: scopeInfo, guideRead: { setup, bound }, audienceRead: [target] },
      { principal: guideReader, scope: scopeInfo, guideRead: { setup, bound } },
      { principal: audienceReader, scope: scopeInfo, audienceRead: [target] },
    ],
    observations: {
      creation: [positive], installation: [positive], attachment: [positive], membership: [missing],
      candidate: [{ ...fact, subject: candidate, candidateGeneration, channelName: candidateName,
        exists: true, eligible: true, suggested: true }],
      binding: [{ ...fact, validUntil: now + 20_000, mappingGeneration, channelName: boundName, verified: true }],
      audience: [
        { ...fact, count: 73, visibility: 'public', shared: false, external: false },
        { ...fact, subject: candidate, count: 17, visibility: 'private', shared: true, external: true },
      ],
      mention: [{ ...fact, trust: 'vetted', handle: 'board_desk_fixture' }],
      history: [{ ...fact, role: 'bound', roleGeneration: mappingGeneration, kind: 'confirmed-absent' }],
    },
  };
}

async function provisionAgents(sdk: Board) {
  const worker = sdk.as('ev18-observed-worker');
  const author = sdk.as('ev18-root-author');
  const owner = sdk.as('ev18-exact-owner');
  const secondOwner = sdk.as('ev18-other-owner');
  const labels = { topic: `<narrow> & keyboard ev18-hostile-topic '" \u202e\u2066 $(ev18-inert)`,
    'ev18-undisclosed-label': 'ev18-label-value-must-not-escape' };
  const post = await author.post(spaces.shared.id, { text: '验证助手观察和读取提示\nev18-body-canary', labels });
  await owner.tasks.create({ re: post.id });
  const second = (await secondOwner.tasks.create(spaces.shared.id, '验证其他任务所有者')).task;
  const hidden = (await secondOwner.tasks.create(spaces.restricted.id, 'ev18-forbidden-task-title')).task;
  const hiddenMessage = await sdk.as('ev18-forbidden-message-actor').reply(hidden.id, 'ev18-forbidden-message-text');
  const claim = await worker.tasks.claim(post.id, { lease: 600 });
  const otherReply = await worker.reply(second.id, '另一份指南的发言');
  const reply = await worker.reply(post.id, '该指南绑定的发言');
  const root = (await sdk.thread(post.id)).message;
  const other = (await sdk.thread(second.id)).message;
  const readReply = async (rootId: string, replyId: string) => {
    const message = (await sdk.thread(rootId, { after: rootId })).replies.find(({ id }) => id === replyId);
    assert(message);
    return message;
  };
  const first = await readReply(root.id, reply.id);
  const earlier = await readReply(other.id, otherReply.id);
  const hiddenFirst = await readReply(hidden.id, hiddenMessage.id);
  const fullScope = Object.freeze({});
  const now = connectFixture.now;
  function registrations(source: object, revision: object) {
    const spaceId = root.channel;
    const binding = { mode: 'local', source, revision, generation: 1 };
    const target = { ...binding, actor: first.by.actor, fullScope };
    const offline = { ...target, state: 'offline', observedAt: now - 5000, validUntil: now + 5000 } as const;
    const sample = (top: typeof root, message: typeof first, observedAt: number) => ({
      ...binding, spaceId: top.channel, rootId: top.id, version: top.version, messageId: message.id,
      messageVersion: message.version, author: message.by.actor, observedAt,
    });
    const scope = { ...binding, spaceId };
    const guides = [
      { rootId: root.id, firstMessage: { actor: first.by.actor, observations: [
        sample(root, first, now - 1000), sample(other, earlier, now - 2000),
        { ...sample(root, hiddenFirst, now - 3000), spaceId: hidden.channel, rootId: hidden.id },
      ] } },
      { rootId: other.id, firstMessage: { actor: earlier.by.actor, observations: [sample(other, earlier, now - 2000)] } },
    ];
    assert.equal(root.labels.topic, labels.topic);
    const technical = [
      { rootId: root.id, metadata: [{ ...sample(root, root, now), labels: { topic: root.labels.topic } }] },
      { rootId: other.id },
    ];
    const list = [{
      target, principal: first.by.principal, ...(first.by.profile && { profile: first.by.profile }),
      owner: root.task!.owner, current: [offline], visibleScope: [root.channel, hidden.channel],
      claim: { ...binding, rootId: root.id, spaceId, version: root.version },
      history: [
        { offline: [offline] },
        ...[
          { actor: hiddenFirst.by.actor }, { fullScope: {} }, { source: {} }, { revision: {} },
        ].map((key, index) => ({ offline: [{ ...offline, observedAt: now - 98765 - index, ...key }] })),
      ],
    }];
    return {
      reader: { ...scope, principal: reader, technical, guides, list },
      technical: { ...scope, principal: agentViewers.technical, technical },
      list: { ...scope, principal: agentViewers.list, list },
      instruction: { ...scope, principal: agentViewers.instruction, guides },
    } satisfies Record<string, AgentRegistration>;
  }
  const urls = {
    detail: `${pathOf(spaces.shared)}/requests/${root.id}`,
    other: `${pathOf(spaces.shared)}/requests/${other.id}`,
    assistants: `${pathOf(spaces.shared)}/assistants`,
    guide: `${pathOf(spaces.shared)}/requests/${root.id}/connect-agent`,
    otherGuide: `${pathOf(spaces.shared)}/requests/${other.id}/connect-agent`,
  };
  return { root, other, first, earlier, hidden, hiddenFirst, urls, now, registrations, claim,
    deleteRoot: () => author.delete(root.id), deleteFirst: () => worker.delete(first.id), deleteEarlier: () => worker.delete(earlier.id) };
}

export const deliveryName = `验证 'quoted' (report).html`;
export const deliveryText = ['<p>root</p>', '<p>repl</p>', '<p>note</p>'] as const;

async function provisionDelivery(sdk: Board, large: boolean) {
  const uploader = sdk.as('file-uploader');
  const files = await Promise.all(deliveryText.map((text) => uploader.upload({
    name: deliveryName, type: 'text/html', data: Buffer.from(text),
  })));
  const { task: root } = await uploader.tasks.create(spaces.shared.id, {
    text: '附件请求：本地文件验证', attachments: [files[0]!.id],
  });
  let after = root.id;
  for (let i = 0; i < 50; i++) after = (await uploader.reply(root.id, `分页历史 ${i + 1}`)).id;
  const reply = await uploader.reply(root.id, { text: '分页后的普通回复', attachments: [files[1]!] });
  const note = await uploader.reply(root.id, { text: '分页后的工作笔记', noSync: true, attachments: [files[2]!] });
  const boundary = large ? await uploader.upload({
    name: 'boundary.svg', type: 'image/svg+xml', data: Buffer.alloc(4_194_304, 65),
  }) : undefined;
  const tail = boundary && await uploader.reply(root.id, { text: '边界文件', attachments: [boundary] });
  const { message, replies } = await sdk.thread(root.id, { after });
  assert.equal(replies[1]?.id, note.id);
  const joins = [message, ...replies].map((carrying) => ({ carrying, file: carrying.attachments[0]! }));
  const path = `${pathOf(spaces.shared)}/requests/${root.id}`;
  return { root: message, reply, note, tail, after, path, uploader, joins };
}

async function provisionLegacy(sdk: Board, { delivery, large, filters, agents }:
  { delivery: boolean; large: boolean; filters: boolean; agents: boolean }) {
  const worker = sdk.as('technical-actor-without-public-name');
  const { actor } = await worker.me();
  const { task: finished } = await sdk.tasks.create(spaces.shared.id, '检查导出，补充移动端验证');
  const claim = await worker.tasks.claim(finished.id);
  const plan = await worker.reply(finished.id, '先复现，再验证修复。');
  const attachment = await sdk.upload({ name: 'provider-only-file-name.txt', data: new Uint8Array([65]), type: 'text/plain' });
  const noteText = '仅供项目成员查阅的验证步骤。';
  const note = await worker.reply(finished.id, { text: noteText, noSync: true });
  const attachedReply = await worker.reply(finished.id, { text: '未分类回复，不是进度或结果。', labels: { kind: 'result' }, attachments: [attachment] });
  await claim.complete('已用真实导出文件验证中文正常。');
  const { task: active } = await sdk.tasks.create(spaces.shared.id, '修复手机按钮遮挡');
  await worker.tasks.claim(active.id, { lease: 60 });
  const activePlanText = '先检查断点，再调整按钮布局。';
  const activePlan = await worker.reply(active.id, activePlanText);
  const progressText = '已复现问题，正在验证窄屏布局。';
  const progress = await worker.reply(active.id, progressText);
  const activeReplyText = '我会等窄屏验证完成。';
  await sdk.reply(active.id, activeReplyText);
  const { task: blocked } = await sdk.tasks.create(spaces.shared.id, '确认结算修复范围');
  const reason = '结算失败时是否自动重试？';
  await sdk.tasks.block(blocked.id, reason, { kind: 'needs_input' });
  const secretTitle = '受限请求：未公开的账目';
  const secretBody = '受限正文：不要出现在任何越权页面。';
  const { task: secret } = await sdk.tasks.create(spaces.restricted.id, secretTitle);
  await sdk.reply(secret.id, secretBody);
  await sdk.tasks.block(secret.id, '受限等待原因', { kind: 'awaiting_approval' });
  const readyTitle = '校对<span data-escape-check>移动端</span>标题';
  const { task: waiting } = await sdk.tasks.create(spaces.shared.id, { text: readyTitle, needs: [secret.id] });
  await sdk.tasks.create(spaces.noRights.id, '没有 Board 权限的标题');
  const deliveryData = delivery ? await provisionDelivery(sdk, large) : undefined;
  const quietTitle = '整理帮助页面';
  await sdk.tasks.create(spaces.quiet.id, quietTitle);
  const filterData = filters ? await provisionFilters(sdk) : undefined;
  const agentData = agents ? await provisionAgents(sdk) : undefined;

  const replyPresentation = new Map<string, { spaceId: string; rootId: string; version: number; kind: 'plan' | 'progress' | 'work-note' }>();
  for (const [root, message, kind] of [
    [finished, plan, 'plan'], [finished, note, 'work-note'], [active, activePlan, 'plan'], [active, progress, 'progress'],
  ] as const) {
    const { replies } = await sdk.thread(root.id, { after: root.id });
    const current = replies.find(({ id }) => id === message.id);
    assert.ok(current);
    replyPresentation.set(message.id, { spaceId: root.channel, rootId: root.id, version: current.version, kind });
  }
  if (deliveryData) {
    const { root, joins } = deliveryData;
    const carrying = joins[2]!.carrying;
    replyPresentation.set(carrying.id, { spaceId: root.channel, rootId: root.id, version: carrying.version, kind: 'work-note' });
  }

  return { actor, worker, note, finished, active, blocked, secret, waiting, deliveryData, filterData, agentData, replyPresentation,
    values: { actor, attachment, attachedReply, secretTitle, secretBody, noteText, progressText, activePlanText, activeReplyText,
      reason, readyTitle, quietTitle, secret: secret.id, waiting: waiting.id, finished: finished.id } };
}

async function provisionDetailFacts(sdk: Board) {
  const { task: root } = await sdk.tasks.create(spaces.shared.id, '验证导出的窄屏布局');
  const { task: failed } = await sdk.tasks.create(spaces.shared.id, '验证旧版导出');
  const worker = sdk.as('detail-facts-worker');
  await worker.tasks.claim(root.id);
  const earlier = await worker.reply(root.id, '已复现窄屏布局问题。');
  async function replyAfter(previous: { createdAt: string }, input: Parameters<Board['reply']>[1]) {
    while (Date.now() <= Date.parse(previous.createdAt)) await delay(1);
    return worker.reply(root.id, input);
  }
  const latest = await replyAfter(earlier, '已验证 <窄屏> 导出。\n等待后续安排。');
  const ordinary = await replyAfter(latest, { text: '普通补充，不是进度。', labels: { kind: 'progress' }, noSync: true });
  const stale = await replyAfter(ordinary, '随后被修改的进度。');
  const note = await replyAfter(stale, '仅在笔记里记录的校验步骤。');
  const receipt = sdk.as('detail-facts-receipt');
  const { replies } = await receipt.thread(root.id, { after: root.id });
  const roles = new Map([earlier, latest, stale, note].map(({ id }) => {
    const current = replies.find((reply) => reply.id === id);
    assert(current && !current.deleted);
    return [id, { spaceId: root.channel, rootId: root.id, version: current.version,
      kind: id === note.id ? 'work-note' as const : 'progress' as const }];
  }));
  await worker.edit(stale.id, '更新后的普通回复，旧进度类型已失效。');
  await (await worker.tasks.claim(failed.id)).fail('旧版格式不兼容。');
  await sdk.tasks.cancel(root.id, '暂停 <窄屏> 导出验证。');
  const base = `${pathOf(spaces.shared)}/requests/`;
  return { root, failed, earlier, latest, ordinary, stale, note, receipt, roles,
    canceledPath: base + root.id, failedPath: base + failed.id, deleteRoot: () => sdk.delete(root.id) };
}

function barrier<T>() {
  const entered = Promise.withResolvers<T>();
  const released = Promise.withResolvers<void>();
  return { entered, released, control: { entered: entered.promise, release: released.resolve } };
}

/** Test-only listener. Signed fixture logins and fault/barrier controls stay in process, not over HTTP. */
export async function deskLoopback(t: TestContext,
  { connect = false, filters = false, agents = false, delivery = false, large = false, replay = false, readRecovery = false,
    commands, create = false, emptyReply = false, rename = false, dependencies = false, detailFacts = false, environment, boardHttp, entry = false, browserSignIn,
    members = false, selfSession = false, observePageTransport, installationId = fixtureScope.installationId }: {
    connect?: boolean; filters?: boolean; agents?: boolean; delivery?: boolean; large?: boolean;
    replay?: boolean; commands?: 'local-compose'; create?: boolean; rename?: boolean; dependencies?: boolean;
    detailFacts?: boolean; emptyReply?: boolean;
    readRecovery?: boolean;
    environment?: 'full' | 'read-only' | 'exact-override';
    entry?: boolean | 'empty-roster';
    members?: boolean; selfSession?: boolean; installationId?: string;
    observePageTransport?: SelectRequest;
    browserSignIn?: { issuer: SignInIssuer; hooks?: LifecycleHooks; trust?: SignInTrust; keys?: SignInKeyOptions };
    boardHttp?: Pick<NonNullable<Parameters<typeof board>[0]>, 'authenticate' | 'basePath' | 'url'> } = {}) {
  assert(!replay || (!connect && !filters && !agents && !delivery && !large));
  assert(!commands || (!replay && !filters && !large));
  assert(!create || commands === 'local-compose');
  assert(!rename || (!replay && !filters));
  assert(!environment || (!commands && !replay && !boardHttp));
  assert(!browserSignIn || (entry && !boardHttp && !connect && !filters && !agents && !delivery && !replay &&
    !rename && !commands && !dependencies && (environment === undefined || environment === 'exact-override')));
  assert(!members || (entry && !browserSignIn && !replay && !environment && !boardHttp));
  const scope = { ...fixtureScope, installationId };
  const backend = local({ memory: true });
  const server = browserSignIn ? createHttpsServer(browserSignIn.issuer.desk) : createServer();
  const requestContext = new AsyncLocalStorage<RequestTrace>();
  const requests: RequestTrace[] = [];
  const loginTrace: { route: 'start' | 'callback' | 'entry' | 'other'; status: number;
    navigation: boolean; post: boolean; get: boolean; empty: boolean; origin: boolean; pending: boolean; session: boolean }[] = [];
  const signInJobs = new Set<Promise<void>>();
  const keySources = new Set<() => Promise<void>>();
  let signInFailure = false;
  const pending = new Set<Promise<void>>();
  const commandWork = new Set<Promise<unknown>>();
  const renameWork = new Set<Promise<void>>();
  const commandFailures: unknown[] = [];
  const forwardingFailures: unknown[] = [];
  let accepting = true;
  let registered: DeskLocalBoard;
  const retiredCommands: Promise<unknown>[] = [];
  async function joinCommands() {
    await Promise.allSettled(commandWork);
    if (commandFailures.length) throw new AggregateError(commandFailures, 'Desk command handlers');
  }
  const releases = new Set<() => void>();
  function controlled<T>() {
    const hold = barrier<T>();
    const release = () => { releases.delete(release); hold.control.release(); };
    releases.add(release);
    return { ...hold, control: { ...hold.control, release } };
  }
  async function closeListener() {
    if (!server.listening) return;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((error) => error ? reject(error) : resolve());
    if (browserSignIn) server.closeAllConnections();
    await promise;
  }
  async function teardown() {
    accepting = false;
    const latestRetirement = registered?.retireDownloads();
    try {
      for (const release of releases) release();
      if (browserSignIn) {
        try {
          const sources = Promise.all([...keySources].map((close) => close()));
          await Promise.all([sources, closeListener()]);
        } finally { await Promise.all(signInJobs); }
        verify(!signInFailure, 'Sign-in Desk listener failed');
      }
      const work = Promise.allSettled([...pending, ...retiredCommands, latestRetirement, joinCommands(), ...renameWork]);
      const deadline = new AbortController();
      try {
        const results = await Promise.race([work, delay(5000, undefined, { signal: deadline.signal, ref: false }).then(() => {
          server.closeAllConnections();
          throw new Error('Desk fixture handlers or forwards did not settle during teardown');
        })]);
        const rejected = results.filter((result) => result.status === 'rejected');
        if (rejected.length) throw new AggregateError(rejected.map(({ reason }) => reason), 'Desk fixture settlement');
      } finally { deadline.abort(); }
      if (forwardingFailures.length) throw new AggregateError(forwardingFailures, 'Desk response forwarding');
    } finally {
      try { await closeListener(); }
      finally { await backend.close(); }
    }
  }
  t.after(browserSignIn ? () => sanitized(teardown, 'Sign-in Desk teardown failed') : teardown);
  const writeCalls: string[] = [];
  const writes = ['upload', 'uploadStart', 'uploadFinish', 'post', 'edit', 'delete', 'react', 'label',
    'createTask', 'createTasks', 'claimReadyTask', 'claimTask', 'renewTask', 'releaseTask', 'completeTask',
    'failTask', 'blockTask', 'unblockTask', 'reopenTask', 'assignTask', 'setTaskNeeds', 'cancelTask'];
  const sdk = board({ backend: delivery || replay || commands || rename || dependencies || environment || entry ? new Proxy(backend, {
    get(target, key) {
      const method: unknown = Reflect.get(target, key);
      if (typeof key !== 'string' || !writes.includes(key) || typeof method !== 'function') return method;
      return (...args: unknown[]) => {
        writeCalls.push(key);
        return Reflect.apply(method, target, args);
      };
    },
  }) : backend, ...boardHttp });
  const legacy = replay || commands ? undefined : await provisionLegacy(sdk, { delivery, large, filters, agents });
  const detailData = detailFacts ? await provisionDetailFacts(sdk) : undefined;
  const deliveryData = legacy?.deliveryData ?? (commands && delivery ? await provisionDelivery(sdk, false) : undefined);
  const agentData = legacy?.agentData ?? (commands && agents ? await provisionAgents(sdk) : undefined);
  const dependencyData = dependencies ? await provisionDependencies(sdk) : undefined;
  const commandData = commands ? await (async () => {
    const seed = async (space: keyof typeof spaces, text: string) => {
      const { task } = await sdk.tasks.create(spaces[space].id, { text, noSync: false });
      return { id: task.id, path: `${pathOf(spaces[space])}/requests/${task.id}` };
    };
    const root = await seed('shared', '补充说明：真实等待请求');
    const other = await seed('shared', '补充说明：同空间另一请求');
    const restricted = await seed('restricted', '补充说明：仅限审阅者');
    const denied = await seed('noRights', '补充说明：无读取权');
    await sdk.tasks.block(root.id, '等待选择，不在补充说明中处理', { kind: 'needs_input' });
    for (let i = 0; i < 32; i++) await sdk.reply(root.id, `先前说明 ${i + 1}`);
    const createPaths = create ? { shared: `${pathOf(spaces.shared)}/requests`, empty: `${pathOf(spaces.empty)}/requests` } : undefined;
    const paths: CommandManifest = new Set([
      ...[root.path, other.path, restricted.path, ...(deliveryData ? [deliveryData.path] : [])].map((path) => `${path}/replies`),
      ...Object.values(createPaths ?? {}),
      ...(dependencyData ? Object.values(dependencyData).filter(({ channel }) => channel === spaces.shared.id)
        .map(({ path }) => `${path}/replies`) : []),
    ]);
    return { root, other, restricted, denied, paths, createPaths, seed };
  })() : undefined;
  const replayData = replay ? await (async () => {
    const create = async (space: keyof typeof spaces, title: string, needs: string[] = []) => {
      const { task } = await sdk.tasks.create(spaces[space].id, { text: title, ...(needs.length && { needs }) });
      return { id: task.id, title, href: `${pathOf(spaces[space])}/requests/${task.id}` };
    };
    const first = await create('shared', '重读：移动端标题');
    const removed = await create('shared', '重读：待删除标题', [first.id]);
    const secret = await create('restricted', '重读：不公开哨兵');
    await sdk.reply(first.id, '重读：原有历史');
    return { create, first, removed, secret };
  })() : undefined;
  writeCalls.length = 0;
  const refusedReader = entry ? sdk.as(null, { can: { [spaces.shared.id]: ['read'] } }) : undefined;
  let sdkRefusedChannel: string | undefined;
  // Seed above with the independent full SDK; every wrapper operation below uses this one handle.
  const writer = environment === 'read-only' ? sdk.as(null, { can: { [spaces.shared.id]: ['read'] } }) :
    environment === 'exact-override' ? sdk.as(null, { can: {
      '*': ['manage'], [spaces.shared.id]: ['read'], 'environment-private-pattern': ['read'],
    } }) : sdk;
  const filterData = legacy?.filterData;

  let authTime = Math.floor(Date.now() / 1000);
  let settingsTime = authTime;
  const lifecycleWrites: string[] = [];
  const now = () => authTime;
  const issuer = browserSignIn?.issuer.origin ?? reader.issuer;
  const readerIdentity = browserSignIn ? { ...reader, issuer } : reader;
  const reviewerIdentity = browserSignIn ? { ...reviewer, issuer } : reviewer;
  const emptyIdentity = browserSignIn ? { ...emptyReader, issuer } : emptyReader;
  const boardOnlyIdentity = browserSignIn ? { ...boardOnlyReader, issuer } : boardOnlyReader;
  const uninvitedIdentity = browserSignIn ? { ...uninvited, issuer } : uninvited;
  const makeSignInStore = (resource: string) => {
    assert(browserSignIn);
    return mapAuthLifecycle({ ...scope, resource, incarnation: 9007199254740993n, issuer,
      audience: browserSignIn.issuer.clientId }, now, browserSignIn.hooks);
  };
  const signInStore = browserSignIn && makeSignInStore('desk-loopback-auth');
  function composeSignIn(store = signInStore, resource = store && store.lifecycle.binding.resource) {
    assert(browserSignIn && store && resource);
    return browserSignIn.issuer.compose({
      deskOrigin: origin, installation: { ...store.lifecycle.binding, resource }, now, lifecycle: store.lifecycle,
    }, browserSignIn.trust, browserSignIn.keys, (close) => keySources.add(close));
  }
  let composedSignIn: ReturnType<typeof composeSignIn> | undefined;
  let preLookup: { key: string; calls: number; phase?: 'before' | 'after'; run: () => Promise<void> } | undefined;
  let lookupGate: { select: SelectRequest; ordinal: number; enter: (request: RequestTrace) => Promise<void> } | undefined;
  async function exactLookup(phase: 'before' | 'after', key: string) {
    if (!preLookup || preLookup.key !== key || (preLookup.phase ?? 'before') !== phase || --preLookup.calls !== 0) return;
    const { run } = preLookup;
    preLookup = undefined;
    await run();
  }
  function lookupHooks(store: string): LifecycleHooks {
    return {
      async before(operation, key) {
        if (operation !== 'read') {
          if (entry && requestContext.getStore()) lifecycleWrites.push(operation);
          return;
        }
        const trace = requestContext.getStore();
        trace?.auth.at(-1)?.stores.push(store + ':before');
        if (store !== 'primary') return;
        if (trace && lookupGate?.ordinal === trace.auth.length && lookupGate.select(trace)) {
          const { enter } = lookupGate;
          lookupGate = undefined;
          await enter(trace);
        }
        await exactLookup('before', key);
      },
      async after(operation, key) {
        if (members && store === 'primary' && operation === 'read') await exactLookup('after', key);
      },
    };
  }
  function observeLookup(store: string) {
    return (outcome: string) => requestContext.getStore()?.auth.at(-1)?.stores.push(`${store}:${outcome}`);
  }
  const primary = browserSignIn ? undefined :
    await authFixture(issuer, now, lookupHooks('primary'), scope, observeLookup('primary'));
  const sessions = signInStore ?? primary!.sessions;
  const memberSessions = members ? { ...sessions, lifecycle: primary!.credentialLifecycle, binding: sessions.lifecycle.binding } : undefined;
  function session(identity: SubjectId) {
    assert(primary, 'No preissued SI sessions');
    return primary.session(identity);
  }
  const alternate = !browserSignIn && (connect || filters || agents || delivery || replay || commands || rename || entry)
    ? await authFixture(otherIssuer, now, lookupHooks('alternate'), scope, observeLookup('alternate')) : undefined;
  const wrongScope = !browserSignIn && (delivery || replay || commands || rename || entry) ? await authFixture(issuer, now, lookupHooks('wrong-scope'),
    { ...scope, tenantId: 'different-team' }, observeLookup('wrong-scope')) : undefined;
  const wrongScopeToken = await wrongScope?.session(environment || members ? reviewer : reader);
  const tokens = { reader: await primary?.session(reader) ?? '', reviewer: await primary?.session(reviewer) ?? '',
    empty: await primary?.session(emptyReader) ?? '', boardOnly: await primary?.session(boardOnlyReader) ?? '',
    guide: connect ? await primary!.session(guideReader) : '',
    audience: connect ? await primary!.session(audienceReader) : '', otherIssuer: await alternate?.session(otherReader) ?? '',
    otherReviewer: commands ? await alternate!.session(otherReviewer) : '' };
  const uninvitedToken = entry ? await primary?.session(uninvited) : undefined;
  const rosterTokens = members ? {
    secondAdminToken: await session(rosterAdmin), survivorToken: await session(rosterSurvivor),
    secondTargetToken: await session(reader),
  } : undefined;
  const agentTokens = {
    technical: agents ? await primary!.session(agentViewers.technical) : '',
    list: agents ? await primary!.session(agentViewers.list) : '',
    instruction: agents ? await primary!.session(agentViewers.instruction) : '',
  };
  const integrationViewers = [
    ...(connect ? [guideReader, audienceReader] : []),
    ...(alternate && (members || !rename && !entry) ? [otherReader] : []),
    ...(commands ? [otherReviewer] : []),
    ...(agents ? Object.values(agentViewers) : []),
    ...(members ? [rosterLiteral, rosterEmpty] : []),
  ];
  const viewers = [readerIdentity, reviewerIdentity, emptyIdentity, boardOnlyIdentity, ...integrationViewers,
    ...(members ? [rosterAdmin, rosterSurvivor] : [])];
  const config: AccessConfig = {
    ...scope, roster: entry === 'empty-roster' ? [] :
      viewers.map((identity) => ({ identity, role: identity === reviewerIdentity || identity === rosterAdmin ? 'admin' : 'member' })),
    spaces: [
      { id: spaces.shared.id, audience: [readerIdentity, reviewerIdentity, ...(members ? [rosterSurvivor] : []),
        ...integrationViewers.filter((person) => !delivery || person !== otherReader)],
      approvers: members ? [readerIdentity, reviewerIdentity, rosterSurvivor, otherReader] : [] },
      { id: spaces.restricted.id, audience: [reviewerIdentity], approvers: [] },
      { id: spaces.empty.id, audience: [readerIdentity, reviewerIdentity, emptyIdentity], approvers: [] },
      { id: spaces.noRights.id, audience: [readerIdentity, reviewerIdentity], approvers: [] },
      { id: spaces.quiet.id, audience: [boardOnlyIdentity], approvers: [] },
      ...(filters ? Object.values(filterSpaces).map(({ id }) => ({
        id, audience: [reader, reviewer, otherReader], approvers: [],
      })) : []),
    ],
  };
  const rights = new Map(Object.values(filters ? { ...spaces, ...filterSpaces } : spaces).map(({ id, title }) => {
    const actions: BoardSpaceRights['actions'][number][] = id === spaces.noRights.id ||
      (environment === 'read-only' && id !== spaces.shared.id) ? []
      : commands && (id === spaces.shared.id || id === spaces.restricted.id || (emptyReply && id === spaces.empty.id))
        ? ['read', 'reply'] : ['read'];
    if (create && (id === spaces.shared.id || id === spaces.empty.id)) actions.push('create');
    const rights: BoardSpaceRights = { ...scope, spaceId: id, actions };
    return [id, { rights, title }];
  }));
  const channels: (string | undefined)[] = [];
  const pollAfter: (string | undefined)[] = [];
  const calls: string[] = [];
  let detailDenial: string | undefined;
  let readSummaries: LocalBoardEventSource['threads'] = (query) => writer.threads(query);
  let readTasks: LocalBoardEventSource['tasks']['list'] = (query) => writer.tasks.list(query);
  let deniedChannel: string | undefined;
  let fault: 'stale' | 'throttled' | 'unavailable' | 'not-visible' | 'selection-unavailable' | undefined;
  let gate: { channel: string; select: SelectRequest | undefined; entered: () => void; ready: Promise<void> } | undefined;
  const operations: ReadOperation[] = [];
  let operationFault: ((operation: ReadOperation, request: RequestTrace | undefined) => void) | undefined;
  function record(operation: ReadOperation) {
    operations.push(operation);
    const request = requestContext.getStore();
    request?.operations.push(operation);
    operationFault?.(operation, request);
  }
  const byteCalls: string[] = [];
  let sizeFaults: ReadonlyMap<string, number> | undefined;
  function sizes<T extends { attachments?: readonly { id: string; size: number }[] | undefined }>(message: T): T {
    if (!sizeFaults || !message.attachments?.some(({ id }) => sizeFaults!.has(id))) return message;
    return { ...message, attachments: message.attachments.map((file) => ({ ...file, size: sizeFaults!.get(file.id) ?? file.size })) };
  }
  function sizedRow<T extends { message: Parameters<typeof sizes>[0]; last: Parameters<typeof sizes>[0] | null }>(row: T): T {
    return { ...row, message: sizes(row.message), last: row.last && sizes(row.last) };
  }
  let downloadResult: ((response: Response, id: string) => Promise<Response> | Response) | undefined;
  let detailResult: ((page: Awaited<ReturnType<Board['thread']>>, id: string, after: string | undefined) =>
    Promise<Awaited<ReturnType<Board['thread']>>> | Awaited<ReturnType<Board['thread']>>) | undefined;
  let observedPoll: ((page: Awaited<ReturnType<Board['poll']>>, after: string | undefined) => void) | undefined;
  let rewritePoll: ((page: Awaited<ReturnType<Board['poll']>>, request: RequestTrace | undefined) => Awaited<ReturnType<Board['poll']>>) | undefined;
  let detailGate: { root: string; select: SelectRequest; enter: (request: RequestTrace) => Promise<void> } | undefined;
  let commandFault: ((operation: CommandOperation, trace: RequestTrace) => void | Promise<void>) | undefined;
  let commandGate: { kind: CommandOperation['kind']; select: SelectRequest; when: 'before' | 'after';
    wait: (trace: RequestTrace) => Promise<void> } | undefined;
  async function commandCall<T>(operation: CommandOperation, invoke: () => Promise<T>): Promise<T> {
    const trace = requestContext.getStore();
    if (trace?.command) (trace.commandOps ??= []).push(operation);
    if (trace?.command && commandGate?.when === 'before' && commandGate.kind === operation.kind && commandGate.select(trace)) {
      const { wait } = commandGate;
      commandGate = undefined;
      await wait(trace);
    }
    const result = await invoke();
    if (trace?.command) {
      if (commandGate?.when === 'after' && commandGate.kind === operation.kind && commandGate.select(trace)) {
        const { wait } = commandGate;
        commandGate = undefined;
        await wait(trace);
      }
      await commandFault?.(operation, trace);
    }
    return result;
  }
  const postedRoots = new WeakMap<RequestTrace, string>();
  let environmentFault: ((me: Me) => unknown) | undefined;
  let environmentGate: ((trace: RequestTrace) => Promise<void>) | undefined;
  function readWriter() {
    const trace = requestContext.getStore();
    if (trace) trace.sdkMeCalls++;
    return writer.me();
  }
  const source: LocalBoardDownloadSource & LocalRequestSource = {
    async me() {
      const trace = requestContext.getStore();
      if ((environment || entry) && trace) trace.environmentMe = (trace.environmentMe ?? 0) + 1;
      if (!environment || !trace?.path.endsWith('/environment')) return commandCall({ kind: 'me' }, readWriter);
      const value = await readWriter();
      if (environmentGate) {
        const wait = environmentGate;
        environmentGate = undefined;
        await wait(trace);
      }
      // Deliberately inject invalid SDK boundary data without replacing the handle.
      return environmentFault ? environmentFault(value) as Me : value;
    },
    actors: (query) => commandCall({ kind: 'actors' }, () => writer.actors(query)),
    posted: (id) => commandCall({ kind: 'posted', id }, async () => {
      const message = await writer.posted(id);
      const trace = requestContext.getStore();
      if (trace?.command && message.re === null) postedRoots.set(trace, message.id);
      return message;
    }),
    reply: (id, input) => commandCall({ kind: 'reply', id }, () => writer.reply(id, input)),
    upload: (input) => {
      assert(input.data instanceof Blob);
      return commandCall({ kind: 'upload', file: { name: input.name, type: input.data.type, size: input.data.size } },
        () => writer.upload(input));
    },
    async download(id, options) {
      byteCalls.push(id);
      const response = await writer.download(id, options);
      return downloadResult ? downloadResult(response, id) : response;
    },
    tasks: {
      create: (channel, input) => commandCall({ kind: 'create', channel, id: input.id, needs: input.needs ?? [] },
        () => writer.tasks.create(channel, input)),
      async list(query) {
        calls.push('tasks');
        if (dependencies || filters || replay || commands || rename || environment || entry || readRecovery)
          record({ kind: 'tasks', channel: query?.channel, cursor: query?.after, state: query?.state });
        if (fault === 'selection-unavailable' && query?.after !== undefined) {
          throw new BoardError('backend_unavailable', 'private upstream task continuation error', 503);
        }
        const page = await readTasks(query);
        return sizeFaults ? { ...page, tasks: page.tasks.map(sizedRow) } : page;
      },
    },
    async thread(id, query) {
      calls.push('detail');
      if (id === detailDenial) throw new BoardError('denied', 'private upstream selected-detail error', 403);
      const trace = requestContext.getStore();
      const receipt = query?.limit === 32 || (trace !== undefined && postedRoots.get(trace) === id);
      const actual = query?.limit === 1 || query?.limit === 32
        ? await commandCall({ kind: receipt ? 'receipt' : 'target', id, after: query.after, limit: query.limit },
          () => writer.thread(id, query)) : await writer.thread(id, query);
      const page = sizeFaults ? { ...actual, message: sizes(actual.message), replies: actual.replies.map(sizes) } : actual;
      if (dependencies || filters || delivery || replay || commands || rename || environment || entry || readRecovery)
        record({ kind: 'detail', channel: page.message.channel, cursor: query?.after, rootId: id });
      if (trace && detailGate?.root === id && detailGate.select(trace)) {
        const { enter } = detailGate;
        detailGate = undefined;
        await enter(trace);
      }
      return detailResult ? detailResult(page, id, query?.after) : page;
    },
    async threads(query) {
      calls.push('summaries');
      if (dependencies || filters || replay || commands || rename || environment || entry || readRecovery)
        record({ kind: 'summaries', channel: query?.channel, cursor: query?.before });
      const page = await readSummaries(query);
      if (fault === 'stale') return { ...page, cursor: '0' };
      return sizeFaults ? { ...page, threads: page.threads.map(sizedRow) } : page;
    },
    async poll(query) {
      calls.push('poll');
      pollAfter.push(query?.after);
      channels.push(query?.channel);
      const trace = requestContext.getStore();
      if (rename) record({ kind: 'poll', channel: query?.channel, cursor: query?.after });
      if (gate && gate.channel === query?.channel && (!gate.select || (trace && gate.select(trace)))) {
        const { entered, ready } = gate;
        gate = undefined;
        entered();
        await ready;
      }
      if (!rename && (dependencies || filters || replay || commands || environment || entry || readRecovery))
        record({ kind: 'poll', channel: query?.channel, cursor: query?.after });
      if (fault === 'throttled') throw new BoardError('rate_limited', 'private upstream throttle detail', 429,
        agents ? { retryAfter: 0 } : undefined);
      if (fault === 'unavailable') throw new BoardError('backend_unavailable', 'private upstream error detail', 503);
      if (fault === 'not-visible' || deniedChannel === query?.channel) {
        throw new BoardError('denied', 'private upstream no-access detail', 403);
      }
      // Local feed reads silently filter unreadable channels. The fixture gates this
      // exact channel on a real scoped SDK read of its known root instead.
      if (sdkRefusedChannel === spaces.restricted.id && sdkRefusedChannel === query?.channel)
        await refusedReader!.thread(legacy!.secret.id);
      const actual = await writer.poll(query);
      trace?.polls.push({ query, cursor: actual.cursor });
      const page = sizeFaults ? { ...actual, events: actual.events.map((event) => ({
        ...event, message: event.message && sizes(event.message),
        payload: event.type === 'message.posted' ? sizes(event.payload) : event.payload,
      }) as typeof event) } : actual;
      observedPoll?.(page, query?.after);
      return rewritePoll ? rewritePoll(page, trace) : page;
    },
  };
  registered = new DeskLocalBoard(scope, source);
  const settingsBoard = registered;
  type BoardRevisionInput = Parameters<DeskLocalBoard['revise']>;
  const revisionInputs = new WeakMap<object, BoardRevisionInput>();
  function revise(...args: BoardRevisionInput) {
    const revision = registered.revise(...args);
    if (rename || create) revisionInputs.set(revision, [new Map(args[0]), args[1]]);
    return revision;
  }
  const display = {
    assistants: new Map<string, { id: string; name: string }>([
      ...(legacy ? [[legacy.actor, { id: 'layout-assistant', name: '布局助手' }]] as const : []),
      ...(filterData?.assistants ?? [])]),
    replyPresentation: new Map([...(legacy?.replyPresentation ?? []), ...(detailData?.roles ?? [])]),
    creators: [
      ...(filterData?.creators.map((fact) => ({ ...fact, source })) ?? []),
      ...(members && commandData ? [{
        source, spaceId: spaces.shared.id, rootId: commandData.root.id, principal: reader,
        version: (await sdk.thread(commandData.root.id)).message!.version,
      }] : []),
    ],
  };
  const provisionedPolicy = registered.registerPolicy(config, revise(rights, display));
  let legacyPolicy = members ? undefined : provisionedPolicy;
  const policy = () => (members ? registered.activePolicy() : legacyPolicy)!;
  function snapshot(observationGeneration?: string, spaceId = spaces.shared.id) {
    const revision = registered.observationRevision(policy().boardRevision);
    assert.ok(revision);
    return connectSnapshot(revision, spaceId, observationGeneration);
  }
  const agentSnapshot = agentData?.registrations(source, provisionedPolicy.boardRevision);
  const provisionedPublication = registered.publish(provisionedPolicy, connect ? [connectSnapshot(
    registered.observationRevision(provisionedPolicy.boardRevision)!, spaces.shared.id)] : [],
    agentSnapshot ? Object.values(agentSnapshot) : []);
  let legacyAuthority: object | undefined = members ? undefined : provisionedPublication;
  const currentAuthority = () => members ? registered.activePublication() : legacyAuthority;
  let observationTime: number = connectFixture.now;
  let team = viewers;
  const eligibilitySource = Object.freeze({});
  let eligibilityTime = 10;
  // Only the independent team proof owns this fence. Auth and settings receive the raw clock.
  let latestTeamTime = authTime;
  const eligibilityNow = () => !members ? eligibilityTime :
    Number.isFinite(authTime) ? latestTeamTime = Math.max(latestTeamTime, authTime) : NaN;
  const exactObservation = (person: SubjectId): TeamObservation => Object.freeze({
    ...person, tenantId: scope.tenantId, installationId: scope.installationId, source: eligibilitySource,
    validFrom: members ? now() : 10, expiresAt: members ? now() + 7200 : 20, eligible: true,
  });
  let observations = entry ? [...viewers, uninvitedIdentity].map(exactObservation) : [];
  let eligibilityUnavailable = false;
  type TeamResult = (trace: RequestTrace | undefined) => unknown;
  let teamOverride: { identity: SubjectId; read: TeamResult } | undefined;
  const member = ({ issuer, subject }: SubjectId) => {
    if (!entry) return team.some((user) => user.issuer === issuer && user.subject === subject);
    if (eligibilityUnavailable) return false;
    const matching = observations.filter((proof) => proof.issuer === issuer && proof.subject === subject &&
      proof.tenantId === scope.tenantId && proof.installationId === scope.installationId && proof.source === eligibilitySource);
    const proof = matching.length === 1 ? matching[0] : undefined;
    const at = eligibilityNow();
    return proof?.eligible === true && Number.isFinite(at) && Number.isFinite(proof.validFrom) &&
      Number.isFinite(proof.expiresAt) && proof.validFrom <= at && at < proof.expiresAt;
  };
  const settingsBinding = Object.freeze<SpaceSettingsBinding>({
    auth: sessions.lifecycle.binding, source, principal: Object.freeze({}), resource: 'desk-loopback-settings', incarnation: 1n,
  });
  const settingsOwner = Object.freeze({});
  const retiredSettingsOwner = Object.freeze({});
  let settingsState: SpaceSettingsAuthoritySnapshot;
  let settingsRevision = 0n;
  let initial: SpaceSettingsAuthoritySnapshot['initial'] = [];
  let timedSettings: { id: string; window: { validFrom: number; expiresAt: number } } | undefined;
  function publishSettings() {
    if (!rename) return;
    const active = members ? registered.activePolicy() : legacyPolicy;
    const exactRights = active && revisionInputs.get(active.boardRevision)?.[0];
    const proof = (identity: SubjectId) => Object.freeze({
      identity, binding: settingsBinding, validFrom: 0, expiresAt: Number.MAX_SAFE_INTEGER,
    });
    settingsState = Object.freeze({
      owner: currentAuthority() && registered === settingsBoard && exactRights ? settingsOwner : retiredSettingsOwner,
      binding: settingsBinding, revision: ++settingsRevision, config: members ? provisionedPolicy.config : active!.config,
      eligibility: Object.freeze(team.map((person) => Object.freeze({ ...proof(person), eligible: true }))),
      rights: Object.freeze(team.flatMap((person) => Array.from(exactRights?.values() ?? [], ({ rights }) =>
        Object.freeze({ ...rights, ...proof(person), principal: settingsBinding.principal,
          ...(timedSettings?.id === rights.spaceId && timedSettings.window) })))),
      initial,
    });
  }
  const settingsAuthority = { owner: settingsOwner, current: () => settingsState };
  type Transition = 'read' | 'edit';
  let settingsGate: { phase: 'before' | 'after'; operation: Transition; select?: SelectRequest;
    run(trace: RequestTrace | undefined): Promise<void> } | undefined;
  async function settingsHook(phase: 'before' | 'after', operation: string) {
    const trace = requestContext.getStore();
    if (phase === 'before' && (environment && trace?.path.endsWith('/environment') || entry && trace?.path === '/entry'))
      (trace.environmentSettings ??= []).push(operation);
    if (settingsGate?.phase === phase && settingsGate.operation === operation &&
        (!settingsGate.select || (trace && settingsGate.select(trace)))) {
      const { run } = settingsGate;
      settingsGate = undefined;
      await run(trace);
    }
  }
  if (members) publishSettings();
  const settings = rename ? createDeskSettings({ auth: primary!.authOptions, sessions: memberSessions ?? sessions,
    binding: settingsBinding, authority: settingsAuthority, now: entry && !members ? () => settingsTime : now, hooks: {
      before: (operation) => settingsHook('before', operation),
      after: (operation) => settingsHook('after', operation),
    } }, primary!.auth.csrfToken, members ? settingsBoard : undefined) : undefined;
  const store = settings?.store;
  async function mutateSettings() {
    assert(store);
    const action = 'space.configure';
    const csrf = await primary!.auth.csrfToken(tokens.reviewer, action);
    const context = await store.authenticateConfigMutation(tokens.reviewer, action, csrf);
    assert(context);
    return context;
  }
  async function insertSettings(rows: readonly { id: string; value: SpaceSettingsValue }[]) {
    assert(store);
    initial = Object.freeze(rows.map(({ id }) => Object.freeze({
      identity: reviewer, binding: settingsBinding, spaceId: id, validFrom: 0, expiresAt: Number.MAX_SAFE_INTEGER,
    })));
    publishSettings();
    try {
      for (const { id, value } of rows)
        assert.equal((await store.insertSpaceSettings(await mutateSettings(), id, value)).kind, 'inserted');
    } finally {
      initial = [];
      publishSettings();
    }
  }
  if (store) {
    const provisioned = new Set((await sdk.channels()).channels.map(({ path }) => path));
    const seeded = [spaces.shared, spaces.restricted];
    assert(seeded.every(({ id }) => provisioned.has(id)));
    await insertSettings(seeded.map(({ id, title }) =>
      ({ id, value: { schemaVersion: 1, displayName: title, template: id === spaces.shared.id
        ? { version: 1, scenario: 'bug', defaultKind: 'bug', exampleText: '保留完整模板。' } : null } })));
  }
  function replacePolicy(nextConfig: AccessConfig, boardRevision = policy().boardRevision,
    provisionAgents?: (revision: object) => readonly AgentRegistration[]) {
    const next = registered.registerPolicy(nextConfig, boardRevision);
    const publication = registered.publish(next, [], provisionAgents?.(boardRevision));
    if (!members) {
      legacyPolicy = next;
      legacyAuthority = publication;
      publishSettings();
    }
  }
  let authGate: { token: string; calls: number; entered: () => void; ready: Promise<void> } | undefined;
  let openingNameAuth: ((trace: RequestTrace) => void) | undefined;
  let readTime = replay || filters || readRecovery ? 0 : undefined;
  async function commandAuth(operation: 'csrf' | 'mutation', token: string | undefined, action: string, csrf?: string) {
    requestContext.getStore()?.auth.push({ token: token ?? '', stores: [], operation, action });
    const invoke = (module: NonNullable<typeof primary>['auth']) => operation === 'csrf' ? module.csrfToken(token, action)
      : module.authenticateMutation(token, action, csrf);
    return await invoke(primary!.auth) ?? (alternate && await invoke(alternate.auth)) ?? (wrongScope && await invoke(wrongScope.auth));
  }
  let rosterRegistration: ReturnType<DeskLocalBoard['registerMembers']> | undefined;
  function makeHandler(owner: DeskLocalBoard, commandSource = source,
    registration = owner === settingsBoard ? settings?.registration : undefined, hasWriter = !!(commands || environment)): RequestListener {
    const sessionOwner = selfSession ? (composedSignIn?.auth ?? primary!.auth) : undefined;
    return createDeskReadHandler({
      ...(composedSignIn && { signIn: composedSignIn.signIn }),
      ...(sessionOwner && { selfSession: createSelfSession({ auth: sessionOwner, origin, now }) }),
      auth: sessionOwner ?? composedSignIn?.auth ?? { async authenticate(token) {
        const trace = requestContext.getStore();
        trace?.auth.push({ token, stores: [] });
        if (authGate && authGate.token === token && --authGate.calls === 0) {
          const { entered, ready } = authGate;
          authGate = undefined;
          entered();
          await ready;
        }
        const identity = await primary!.auth.authenticate(token) ?? await alternate?.auth.authenticate(token) ?? await wrongScope?.auth.authenticate(token);
        if (openingNameAuth && trace?.method === 'POST' && trace.path.endsWith('/settings') && trace.auth.length === 2) {
          const observed = openingNameAuth;
          openingNameAuth = undefined;
          // Observe after the route has resumed from this lookup and entered its first refresh.
          setImmediate(() => observed(trace));
        }
        return identity;
      } },
      currentAuthority: owner === registered ? currentAuthority : () => owner.activePublication(),
      isCurrentTeamMember: (identity) => teamOverride && identity.issuer === teamOverride.identity.issuer &&
        identity.subject === teamOverride.identity.subject ? teamOverride.read(requestContext.getStore()) as boolean : member(identity),
      observationNow: () => observationTime,
      readNow: () => readTime ?? performance.now(),
      board: owner,
      ...(registration && { settings: { origin, registration } }),
      ...(owner === settingsBoard && rosterRegistration && { members: rosterRegistration }),
      ...(hasWriter && { commands: { origin, source: commandSource, auth: {
        async csrfToken(token, action) {
          const result = await commandAuth('csrf', token, action);
          return typeof result === 'string' ? result : undefined;
        },
        async authenticateMutation(token, action, csrf) {
          const result = await commandAuth('mutation', token, action, csrf);
          return typeof result === 'string' ? undefined : result;
        },
      }, observePhase(phase, flight, submissionId) {
        const trace = requestContext.getStore();
        if (trace) trace.command = { phase, flight, submissionId };
      }, observeOwnership() {
        const trace = requestContext.getStore();
        return trace && ((entry) => { (trace.ownership ??= []).push(entry); });
      }, async stageFileResult(res, headers, content) {
        const trace = requestContext.getStore();
        assert(trace);
        const commit = fileCommits.get(res);
        assert(commit);
        const index = fileWireControls.findIndex(({ select }) => select(trace));
        const selected = index < 0 ? undefined : fileWireControls.splice(index, 1)[0];
        const wire = { status: 200, headers, bytes: Buffer.from(content) };
        trace.forwarding = 'started';
        const next = selected ? await selected.forward(wire, res, trace) : wire;
        return () => commit(next);
      } } }),
    });
  }
  let handler: RequestListener;
  let holdEnd: ((res: ServerResponse) => void) | undefined;
  let captureFileTransport: ((res: ServerResponse) => void) | undefined;
  const wireControls: { select: SelectRequest; forward: (wire: PageWire, res: ServerResponse, trace: RequestTrace) => Promise<PageWire> }[] = [];
  const fileWireControls: typeof wireControls = [];
  const fileCommits = new WeakMap<ServerResponse, (wire: PageWire) => void>();
  const fileSuppressions = new WeakMap<ServerResponse, () => void>();
  let captureCommandTransport: ((res: ServerResponse) => void) | undefined;
  let ingress: { select: SelectRequest; wait: (trace: RequestTrace) => Promise<void> } | undefined;
  server.on('request', (req, res) => {
    if (!accepting) { res.destroy(); return; }
    if (browserSignIn) {
      const url = req.url ?? '';
      const route = url === '/login/start' ? 'start' : url === '/login/callback' || url.startsWith('/login/callback?') ?
        'callback' : url === '/entry' ? 'entry' : 'other';
      const cookies = req.headersDistinct.cookie;
      const observation: (typeof loginTrace)[number] = { route, status: 0, navigation: req.headers['sec-fetch-mode'] === 'navigate',
        post: req.method === 'POST', get: req.method === 'GET', empty: false, origin: req.headersDistinct.origin?.length === 1 &&
          req.headersDistinct.origin[0] === origin,
        pending: cookies?.length === 1 && /(?:^|; *)__Host-desk-login=[A-Za-z0-9_.-]+/u.test(cookies[0]!),
        session: cookies?.length === 1 && /(?:^|; *)__Host-desk-session=[A-Za-z0-9_-]{43}(?:;|$)/u.test(cookies[0]!) };
      loginTrace.push(observation);
      if (route === 'start') {
        let empty = true;
        req.on('data', (chunk: Buffer) => { if (chunk.length) empty = false; });
        req.once('end', () => { observation.empty = empty; });
      }
      res.once('finish', () => { observation.status = res.statusCode; });
      const work = (async () => { await handler(req, res); })();
      signInJobs.add(work);
      void work.then(() => signInJobs.delete(work), () => {
        signInFailure = true;
        signInJobs.delete(work);
        res.destroy();
      });
      return;
    }
    if (captureFileTransport && req.url?.includes('/attachments/')) {
      const capture = captureFileTransport;
      captureFileTransport = undefined;
      capture(res);
    }
    if (holdEnd && req.url?.includes('/attachments/')) {
      const hold = holdEnd;
      holdEnd = undefined;
      hold(res);
    }
    const path = req.url ?? '';
    const commandRequest = !!commands && req.method === 'POST';
    const memberRequest = members && (path === '/members' || path.startsWith('/members/') || path === '/invitations' ||
      path.startsWith('/invitations/') || path === '/account/notifications') || (selfSession && isSelfSessionPath(path));
    const renameRequest = rename && req.method === 'POST' && /^\/spaces\/[^/?]+\/settings$/u.test(path);
    if (commandRequest && !memberRequest && !renameRequest && captureCommandTransport) {
      captureCommandTransport(res);
      captureCommandTransport = undefined;
    }
    const trace: RequestTrace = {
      id: requests.length + 1, path, method: req.method ?? '',
      kind: req.headers['sec-fetch-mode'] === 'navigate' ? 'navigation' : req.headers['sec-fetch-dest'] === 'empty' ? 'fetch' : 'direct',
      auth: [], operations: [], polls: [], sdkMeCalls: 0,
    };
    requests.push(trace);
    res.once('close', () => { trace.closed = true; });
    if (!path.includes('/attachments/')) {
      const writeHead = res.writeHead;
      const end = res.end.bind(res);
      const done = Promise.withResolvers<void>();
      pending.add(done.promise);
      let started = false;
      function settle() {
        pending.delete(done.promise);
        done.resolve();
      }
      fileSuppressions.set(res, () => {
        trace.forwarding = 'settled';
        settle();
      });
      const pageRequest = trace.method === 'GET' && !renameRequest && !memberRequest && !commandRequest;
      if (pageRequest && observePageTransport?.(trace)) {
        const closed = Promise.withResolvers<void>();
        trace.whenClosed = closed.promise;
        trace.headersAttempted = false;
        res.once('close', closed.resolve);
      }
      let handlerSettled = !pageRequest;
      let forwardingSettled = false;
      // Socket closure alone says nothing about a read still inside the SDK.
      function settlePage() {
        if (handlerSettled && (started ? forwardingSettled : trace.closed)) settle();
      }
      if (pageRequest) res.once('close', settlePage);
      else if (dependencies) res.once('close', () => { if (!started) settle(); });
      if (commandRequest || renameRequest || memberRequest) res.once('close', () => {
        if (trace.forwarding === 'started') return;
        if (started) return;
        trace.forwarding = 'closed-without-forward';
        settle();
      });
      fileCommits.set(res, (wire) => {
        assert(!started && !res.destroyed && !res.headersSent);
        started = true;
        trace.status = wire.status;
        trace.nativeCommitted = true;
        res.once('finish', () => { trace.forwarding = 'settled'; settle(); });
        res.once('close', () => { trace.forwarding = 'settled'; settle(); });
        writeHead.call(res, wire.status, wire.headers);
        end(wire.bytes);
      });
      let status = 0;
      let headers: Record<string, string> = {};
      res.writeHead = ((code: number, fields: Record<string, string>) => {
        if (trace.headersAttempted !== undefined) trace.headersAttempted = true;
        status = code;
        headers = fields;
        return res;
      }) as typeof res.writeHead;
      res.end = ((html: string | undefined) => {
        if (started || ((commandRequest || renameRequest) && res.destroyed)) return res;
        started = true;
        trace.forwarding = 'started';
        const index = wireControls.findIndex(({ select }) => select(trace));
        const selected = index < 0 ? undefined : wireControls.splice(index, 1)[0];
        void (async () => {
          let wire: PageWire = { status, headers, bytes: Buffer.from(html ?? '') };
          if (selected) wire = await selected.forward(wire, res, trace);
          trace.status = wire.status;
          if (!res.destroyed) {
            if (!res.headersSent) writeHead.call(res, wire.status, wire.headers);
            end(wire.bytes);
          }
        })().then(() => finishForward(), (error: unknown) => {
          forwardingFailures.push(error);
          finishForward();
        });
        return res;
      }) as typeof res.end;
      function finishForward() {
        trace.forwarding = 'settled';
        forwardingSettled = true;
        settlePage();
      }
      if (pageRequest) {
        function finishHandler() {
          handlerSettled = true;
          if (!started && !trace.closed && !res.destroyed) {
            forwardingFailures.push(new Error('Desk page handler returned without ending a live response'));
            res.destroy();
          }
          settlePage();
        }
        void requestContext.run(trace, async () => { await handler(req, res); }).then(finishHandler, (error: unknown) => {
          forwardingFailures.push(error);
          finishHandler();
        });
        return;
      }
    }
    if (renameRequest || memberRequest) {
      const job = requestContext.run(trace, async () => { await handler(req, res); });
      renameWork.add(job);
      void job.then(() => renameWork.delete(job), (error: unknown) => {
        forwardingFailures.push(error);
        renameWork.delete(job);
      });
    } else if (commandRequest) {
      const job = requestContext.run(trace, async () => {
        if (ingress?.select(trace)) {
          const { wait } = ingress;
          ingress = undefined;
          await wait(trace);
        }
        if (!res.destroyed && accepting) await (handler(req, res) as unknown);
      });
      commandWork.add(job);
      void job.then(() => commandWork.delete(job), (error: unknown) => {
        commandFailures.push(error);
        commandWork.delete(job);
      });
      void job.finally(() => {
        if (trace.forwarding === 'started' && !trace.nativeCommitted && res.destroyed) fileSuppressions.get(res)?.();
      }).catch(() => {});
    } else requestContext.run(trace, () => handler(req, res));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `${browserSignIn ? 'https' : 'http'}://127.0.0.1:${(server.address() as AddressInfo).port}`;
  if (browserSignIn) {
    browserSignIn.issuer.register(origin, now);
    composedSignIn = composeSignIn();
  }
  if (members) rosterRegistration = registered.registerMembers({
    origin, sessions: memberSessions!, auth: { ...primary!.authOptions, lifecycle: memberSessions!.lifecycle, now },
  });
  handler = makeHandler(registered);
  const readHandlers = new Map<string, RequestListener>([['default', handler]]);
  function postCommand(path: string, token: string, grant: { context: string; csrf: string }, input: CommandPhase, init?: RequestInit) {
    const headers = new Headers({ cookie: `${deskSessionCookie}=${token}`, origin, 'content-type': 'application/json',
      'x-desk-csrf': grant.csrf });
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    const envelope = { version: 1, phase: input.phase, flight: randomUUID().replaceAll('-', ''), context: grant.context,
      ...('submissionId' in input && { submissionId: input.submissionId }), ...('intent' in input && input.intent) };
    return fetch(origin + path, { method: 'POST', ...init, headers, body: init?.body ?? JSON.stringify(envelope) });
  }
  function postFileCommand(path: string, token: string, grant: { context: string; csrf: string }, input: FramedCommand,
    files: readonly FixtureFile[], init?: RequestInit) {
    const headers = new Headers({ 'content-type': 'application/octet-stream' });
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    return postCommand(path, token, grant, input, { ...init, headers, body: init?.body ?? commandFrame(grant.context, input, files) });
  }
  const fixtureSessionKey = (token: string) => createHash('sha256').update(JSON.stringify(['session', scope.tenantId,
    scope.installationId, issuer, audience, token])).digest('base64url');
  return {
    origin, tokens, auth: composedSignIn?.auth ?? primary!.auth, sdk, source, spaces, channels, calls, pollAfter, snapshot,
    delivery: deliveryData, byteCalls, wrongScopeToken,
    writeCalls,
    replay: replayData, dependencies: dependencyData, requests,
    members: rosterTokens && {
      ...rosterTokens,
      authTime: now,
      setAuthTime(value: number) { authTime = value; },
      teamEligible: member,
      target: reader,
      secondAdmin: rosterAdmin,
      survivor: rosterSurvivor,
      literal: rosterLiteral,
      namesake: otherReader,
      emptyIdentity: rosterEmpty,
      wrongScopeToken: wrongScopeToken!,
      sessionRows: sessions.sessionRows,
      config: () => registered.activePolicy()?.config,
      boardRevision: () => registered.activePolicy()?.boardRevision,
      settingsProof: () => settingsState,
      assertSettingsBindOrder() {
        const options = { origin, sessions: memberSessions!, auth: {
          ...primary!.authOptions, lifecycle: memberSessions!.lifecycle, now,
        } };
        const exercise = (owner: DeskLocalBoard, config: AccessConfig) => {
          const proof = Object.freeze({ ...settingsState, config });
          return createDeskSettings({ auth: primary!.authOptions, sessions: memberSessions!, binding: settingsBinding,
            authority: { owner: settingsOwner, current: () => proof }, now }, primary!.auth.csrfToken, owner);
        };
        const provision = () => {
          const owner = new DeskLocalBoard(scope, source);
          const policy = owner.registerPolicy(config, owner.revise(rights));
          owner.publish(policy);
          return { owner, config: policy.config };
        };
        const joined = provision();
        exercise(joined.owner, joined.config);
        assert.throws(() => joined.owner.registerMembers({ ...options, auth: { ...options.auth, now: () => now() } }),
          /Mismatched Desk member registration/u);
        assert.throws(() => joined.owner.registerMembers({ ...options, sessions: { ...options.sessions } }),
          /Mismatched Desk member registration/u);
        joined.owner.registerMembers(options);
        const late = provision();
        late.owner.registerMembers(options);
        assert.throws(() => exercise(late.owner, late.config), /Roster settings must bind before member registration/u);
      },
      assertBodyBound() {
        const active = policy();
        const oversized: AccessConfig = { ...active.config, roster: [...active.config.roster,
          { role: 'member', identity: { issuer, subject: '\u0000'.repeat(2900) } }] };
        const rejected = registered.registerPolicy(oversized, active.boardRevision);
        assert.throws(() => registered.publish(rejected), /Desk member identity exceeds removal body bound/u);
        const unregistered = new DeskLocalBoard(scope, source);
        unregistered.publish(unregistered.registerPolicy(oversized, unregistered.revise(rights)));
        assert.throws(() => unregistered.registerMembers({ origin, sessions: memberSessions!,
          auth: { ...primary!.authOptions, lifecycle: memberSessions!.lifecycle, now } }), /Desk member identity exceeds removal body bound/u);
      },
      publishOrdinaryPolicy(config = { ...policy().config }) { replacePolicy(config); },
      independentlyBindCurrentProof() {
        settingsState = Object.freeze({ ...settingsState, config: policy().config, revision: ++settingsRevision });
      },
      lifecycleWrites,
      newAdminSession: () => session(reviewer),
      foreignAdminSession: () => alternate!.session(otherReviewer),
      pauseLookup(token: string, calls: number, phase: 'before' | 'after', reject = false) {
        const hold = controlled<void>();
        preLookup = { key: fixtureSessionKey(token), calls, phase, async run() {
          hold.entered.resolve();
          await hold.released.promise;
          if (reject) throw new Error('private roster lookup failure');
        } };
        return hold.control;
      },
      revokeAdmin: () => primary!.auth.revokeSession(tokens.reviewer),
      rotateAdmin: () => primary!.auth.rotateSession(tokens.reviewer),
      replaceAdminHandle(expiresAt?: number) {
        const key = fixtureSessionKey(tokens.reviewer);
        sessions.replaceSessionExpiry(key, expiresAt ?? sessions.sessionRows().get(key)!.expiresAt);
      },
      setAdminProof(overrides: Partial<TeamObservation>) {
        observations = observations.map((proof) => proof.issuer === reviewer.issuer && proof.subject === reviewer.subject ?
          Object.freeze({ ...proof, ...overrides }) : proof);
      },
      withdrawAdmin() { observations = observations.filter((proof) => proof.issuer !== reviewer.issuer || proof.subject !== reviewer.subject); },
      demoteAdmin() { replacePolicy({ ...policy().config, roster: policy().config.roster.map((entry) =>
        entry.identity.issuer === reviewer.issuer && entry.identity.subject === reviewer.subject ? { ...entry, role: 'member' } : entry) }); },
      overrideAdmin(read?: TeamResult) { teamOverride = read && { identity: reviewerIdentity, read }; },
      expireSettingsProof(id: string, expiresAt = now()) {
        timedSettings = { id, window: { validFrom: 0, expiresAt } };
        publishSettings();
      },
      retire() { registered.retireDownloads(); },
      replaceHandler() { handler = makeHandler(registered); },
      originalOwner: {
        republish() { return registered.republish(provisionedPublication, { integrations: [] }); },
        publish() { return registered.publish(provisionedPolicy); },
        registerSeed() { return registered.registerPolicy(config, provisionedPolicy.boardRevision); },
      },
    },
    signIn: signInStore && {
      trace: loginTrace,
      store: signInStore,
      now,
      advance(seconds: number) { authTime += seconds; },
      async retireKeys() {
        const close = composedSignIn?.closeKeys;
        verify(close, 'Desk fixture has no fixed source');
        await Promise.all([close(), close()]);
        keySources.delete(close);
      },
      assertKeyRegistration() {
        assert(browserSignIn);
        const installation = signInStore.lifecycle.binding;
        const production = mapAuthLifecycle({ ...installation, issuer: 'https://vercel.com' }, now);
        return browserSignIn.issuer.assertKeyRegistration({ deskOrigin: origin, installation, now, lifecycle: signInStore.lifecycle },
          { deskOrigin: origin, installation, now, lifecycle: production.lifecycle });
      },
      assertMismatchedStore() { composeSignIn(signInStore, 'different-resource'); },
      assertMismatchedAuth() {
        createDeskReadHandler({ auth: { ...composedSignIn!.auth }, signIn: composedSignIn!.signIn, board: registered,
          currentAuthority, isCurrentTeamMember: member });
      },
      assertBoardScope(coordinate?: keyof typeof scope) {
        const alternateScope = coordinate ? { ...scope, [coordinate]: 'independent-board-scope' } : scope;
        const owner = new DeskLocalBoard(alternateScope, { ...source });
        const alternateRights = new Map([...rights].map(([id, value]) =>
          [id, { ...value, rights: { ...value.rights, ...alternateScope } }]));
        const alternatePolicy = owner.registerPolicy({ ...config, ...alternateScope }, owner.revise(alternateRights));
        const alternateAuthority = owner.publish(alternatePolicy);
        createDeskReadHandler({ auth: composedSignIn!.auth, signIn: composedSignIn!.signIn, board: owner,
          currentAuthority: () => alternateAuthority, isCurrentTeamMember: member });
      },
      assertIncompleteLifecycle(operation: 'saveLogin' | 'takeLogin' | 'readSession' | 'issueSession' | 'revokeSession') {
        const lifecycle = { ...signInStore.lifecycle, [operation]: undefined };
        composeSignIn({ ...signInStore, lifecycle: lifecycle as typeof signInStore.lifecycle });
      },
      replaceBinding() {
        const original = composedSignIn;
        const store = makeSignInStore('foreign-store');
        const temporary = composeSignIn(store);
        composedSignIn = temporary;
        handler = makeHandler(registered);
        return { store, async restore() {
          const close = temporary.closeKeys;
          const retired = close?.();
          composedSignIn = original;
          handler = makeHandler(registered);
          await retired;
          if (close) keySources.delete(close);
        } };
      },
      writer,
    },
    entry: entry ? {
      uninvitedToken: uninvitedToken!,
      lifecycleWrites,
      newReaderSession: () => session(reader),
      newAdminSession: () => session(reviewer),
      roster: () => policy().config.roster,
      selectSpaces(ids: readonly string[]) {
        const { config } = policy();
        replacePolicy({ ...config, spaces: config.spaces.map((space) => ({
          ...space, audience: ids.includes(space.id) ? [readerIdentity, reviewerIdentity] : [],
        })) });
      },
      eligibilityTime(at: number) { eligibilityTime = at; },
      teamResult(person: 'reader' | 'reviewer', read?: TeamResult) {
        teamOverride = read && { identity: person === 'reader' ? readerIdentity : reviewerIdentity, read };
      },
      unavailable(value: boolean) { eligibilityUnavailable = value; },
      observeReader(overrides: Partial<TeamObservation> | null = {}) {
        observations = observations.filter((proof) => proof.subject !== readerIdentity.subject || proof.issuer !== readerIdentity.issuer);
        if (overrides) observations.push(Object.freeze({ ...exactObservation(readerIdentity), ...overrides }));
      },
      duplicateReader() { observations.push(exactObservation(readerIdentity)); },
      refuseWithSdk(value: boolean) { sdkRefusedChannel = value ? spaces.restricted.id : undefined; },
      refusalOracle() { return refusedReader!.thread(legacy!.secret.id); },
      retireOwner() { registered.retireDownloads(); },
      withoutWriter() { handler = makeHandler(registered, source, settings?.registration, false); },
      scheduleSettingsProof(id: string, edge: 'starts' | 'expires') {
        assert(settings);
        const at = settingsTime + 1;
        timedSettings = { id, window: edge === 'starts' ? { validFrom: at, expiresAt: Number.MAX_SAFE_INTEGER } :
          { validFrom: 0, expiresAt: at } };
        publishSettings();
        return () => { settingsTime = at; };
      },
      restoreSettingsProof() {
        settingsTime = authTime;
        timedSettings = undefined;
        publishSettings();
      },
    } : undefined,
    environment: environment && {
      writer,
      changeMe(next?: typeof environmentFault) { environmentFault = next; },
      pauseMe() {
        const hold = controlled<RequestTrace>();
        environmentGate = async (trace) => { hold.entered.resolve(trace); await hold.released.promise; };
        return hold.control;
      },
      replaceHandler() { handler = makeHandler(registered); },
      mismatchWriterSource() { handler = makeHandler(registered, { ...source }); },
    },
    commands: commandData, joinCommands,
    settings: store && {
      root: commandData?.root ?? { id: legacy!.finished.id, path: `${pathOf(spaces.shared)}/requests/${legacy!.finished.id}` },
      async join() { await Promise.all(renameWork); },
      async read(id: string, token = tokens.reader) {
        const context = await store.authenticateConfigRead(token);
        assert(context);
        return store.readSpaceSettings(context, id);
      },
      async edit(id: string, ref: SpaceSettingsRef, input: SpaceSettingsValue) {
        return store.editSpaceSettings(await mutateSettings(), id, ref, input);
      },
      async remove(id: string, ref: SpaceSettingsRef) {
        return store.removeSpaceSettings(await mutateSettings(), id, ref);
      },
      insert: insertSettings,
      replaceHandler() { handler = makeHandler(settingsBoard); },
      bindToWrongSource() {
        const wrong = new DeskLocalBoard(scope, { ...source });
        return makeHandler(wrong, source, settings!.registration);
      },
      observeOpeningPost() {
        const observed = Promise.withResolvers<RequestTrace>();
        openingNameAuth = observed.resolve;
        return observed.promise;
      },
      pause(phase: 'before' | 'after', operation: Transition, options?: { select?: SelectRequest; fail?: boolean }) {
        const hold = controlled<RequestTrace | undefined>();
        settingsGate = { phase, operation, ...(options?.select && { select: options.select }), async run(trace) {
          hold.entered.resolve(trace);
          await hold.released.promise;
          if (options?.fail) throw new Error('private settings transition failure');
        } };
        return hold.control;
      },
      removeAdminMembership() {
        team = team.filter((person) => person !== reviewer);
        publishSettings();
      },
      demoteAdmin() {
        replacePolicy({ ...policy().config, roster: policy().config.roster.map((entry) =>
          entry.identity.issuer === reviewer.issuer && entry.identity.subject === reviewer.subject ? { ...entry, role: 'member' } : entry) });
      },
      revokeAdminAudience(id: string) {
        replacePolicy({ ...policy().config, spaces: policy().config.spaces.map((space) => space.id === id
          ? { ...space, audience: space.audience.filter(({ issuer, subject }) =>
            issuer !== reviewer.issuer || subject !== reviewer.subject) } : space) });
      },
      newAdminSession: () => session(reviewer),
      newMemberSession: () => session(reader),
    },
    async replyGrant(path: string, token = tokens.reader) {
      const response = await fetch(origin + path, { headers: { cookie: `${deskSessionCookie}=${token}` } });
      assert.equal(response.status, 200);
      const body = await response.text();
      const context = /data-context="([a-f0-9]{64})"/u.exec(body)?.[1];
      const csrf = /data-csrf="([A-Za-z0-9_-]+)"/u.exec(body)?.[1];
      assert(context && csrf);
      return { context, csrf };
    },
    async createGrant(path: string, token = tokens.reader) {
      const response = await fetch(`${origin}/`, { headers: { cookie: `${deskSessionCookie}=${token}` } });
      assert.equal(response.status, 200);
      const body = await response.text();
      const form = /<form id="desk-create"[^>]*data-csrf="([A-Za-z0-9_-]+)"[^>]*>([\s\S]*?)<\/form>/u.exec(body);
      const option = form?.[2]?.split(`data-path="${path}" data-context="`)[1];
      const context = /^[a-f0-9]{64}(?=")/u.exec(option ?? '')?.[0];
      const csrf = form?.[1];
      assert(context && csrf, `No admitted create grant for ${path}`);
      return { context, csrf };
    },
    postCommand, postFileCommand,
    postReply(path: string, token: string, grant: { context: string; csrf: string }, input: CommandPhase, init?: RequestInit) {
      return postCommand(`${path}/replies`, token, grant, input, init);
    },
    changeCommandFault(next?: typeof commandFault) { commandFault = next; },
    pauseCommand(kind: CommandOperation['kind'], select: SelectRequest, when: 'before' | 'after' = 'after') {
      const hold = controlled<RequestTrace>();
      commandGate = { kind, select, when, async wait(trace) { hold.entered.resolve(trace); await hold.released.promise; } };
      return hold.control;
    },
    pauseIngress(select: SelectRequest) {
      const hold = controlled<RequestTrace>();
      ingress = { select, async wait(trace) { hold.entered.resolve(trace); await hold.released.promise; } };
      return hold.control;
    },
    nextCommandTransport() {
      const captured = Promise.withResolvers<ServerResponse>();
      captureCommandTransport = captured.resolve;
      return captured.promise;
    },
    holdFileResult(select: SelectRequest) {
      const hold = controlled<{ request: RequestTrace; wire: PageWire; res: ServerResponse }>();
      fileWireControls.push({ select, async forward(wire, res, request) {
        hold.entered.resolve({ request, wire, res });
        await hold.released.promise;
        return wire;
      } });
      return hold.control;
    },
    rewriteFileResult(select: SelectRequest, rewrite: (wire: PageWire) => PageWire) {
      const original = Promise.withResolvers<PageWire>();
      fileWireControls.push({ select, async forward(wire) {
        original.resolve(wire);
        return rewrite(wire);
      } });
      return original.promise;
    },
    mismatchReplySource() {
      assert(commands);
      handler = makeHandler(registered, { ...source });
    },
    setCommandRegistration(registration: 'exact' | 'omitted') {
      assert(commands);
      // Binding the new handler also retires the previous command owner and registration key.
      handler = makeHandler(registered, source, undefined, registration === 'exact');
    },
    setSpaceTitle(id: string, title: string) {
      assert(create && !rename && !connect && !agents);
      const active = policy();
      const inputs = revisionInputs.get(active.boardRevision);
      const selected = inputs?.[0].get(id);
      assert(inputs && selected);
      const revised = new Map(inputs[0]);
      revised.set(id, { ...selected, title });
      replacePolicy(active.config, revise(revised, inputs[1]));
      rights.set(id, { ...rights.get(id)!, title });
    },
    revokeReply(id: string) {
      const revised = new Map(rights);
      const entry = revised.get(id)!;
      revised.set(id, { ...entry, rights: { ...entry.rights, actions: ['read'] } });
      replacePolicy(policy().config, revise(revised, display));
    },
    revokeCreate() {
      const revised = new Map(Array.from(rights, ([id, entry]) =>
        [id, { ...entry, rights: { ...entry.rights, actions: entry.rights.actions.filter((action) => action !== 'create') } }]));
      replacePolicy(policy().config, revise(revised, display));
    },
    restoreCreate() { replacePolicy(policy().config, revise(rights, display)); },
    republishCommandPolicy() { replacePolicy(policy().config); },
    replaceCommandOwner() {
      const publication = registered.publish(policy());
      if (!members) { legacyAuthority = publication; publishSettings(); }
    },
    newEmptySession() { return session(emptyReader); },
    advanceRead(ms: number) {
      assert(readTime !== undefined && Number.isFinite(ms) && ms >= 0);
      readTime += ms;
    },
    async joinPages() { await Promise.all(pending); },
    rebuildReader() {
      assert(replay && !pending.size, 'join foreground page reads before rebuilding');
      retiredCommands.push(registered.retireDownloads());
      handler = makeHandler(registered);
      readHandlers.set('default', handler);
    },
    selectReadHandler(name: string) {
      assert(replay, 'named readers require the replay fixture');
      let selected = readHandlers.get(name);
      if (!selected) {
        selected = makeHandler(registered);
        readHandlers.set(name, selected);
      }
      handler = selected;
    },
    pauseRequestLookup(select: SelectRequest, ordinal: number, reject = false) {
      const hold = controlled<RequestTrace>();
      lookupGate = { select, ordinal, async enter(trace) {
        hold.entered.resolve(trace);
        await hold.released.promise;
        if (reject) throw new Error('private original-cookie lookup failure');
      } };
      return hold.control;
    },
    pauseAfterDetail(select: SelectRequest, root: string) {
      const hold = controlled<RequestTrace>();
      detailGate = { select, root, async enter(trace) {
        hold.entered.resolve(trace);
        await hold.released.promise;
      } };
      return hold.control;
    },
    rewriteNextPage(select: SelectRequest, rewrite: (wire: PageWire) => PageWire) {
      const observed = Promise.withResolvers<PageWire>();
      wireControls.push({ select, async forward(wire) {
        observed.resolve(wire);
        return rewrite(wire);
      } });
      return observed.promise;
    },
    holdPage(select: SelectRequest, phase: 'headers' | 'body') {
      const hold = controlled<{ request: RequestTrace; wire: PageWire }>();
      wireControls.push({ select, async forward(wire, res, request) {
        const split = phase === 'body' ? wire.bytes.length - 1 : 0;
        if (split && !res.destroyed) {
          ServerResponse.prototype.writeHead.call(res, wire.status, wire.headers);
          res.write(wire.bytes.subarray(0, split));
        }
        hold.entered.resolve({ request, wire });
        await hold.released.promise;
        return { ...wire, bytes: wire.bytes.subarray(split) };
      } });
      return hold.control;
    },
    setPollRewrite(next?: typeof rewritePoll) { rewritePoll = next; },
    setFileSizes(next?: ReadonlyMap<string, number>) { sizeFaults = next; },
    nextFileTransport() {
      const transport = Promise.withResolvers<ServerResponse>();
      captureFileTransport = transport.resolve;
      return transport.promise;
    },
    setDownloadResult(next?: typeof downloadResult) { downloadResult = next; },
    setDetailResult(next?: typeof detailResult) { detailResult = next; },
    setPollObserver(next?: typeof observedPoll) { observedPoll = next; },
    pauseSessionLookup(token: string, calls: number, rejection = false) {
      const hold = barrier<void>();
      preLookup = { key: fixtureSessionKey(token), calls, async run() {
        hold.entered.resolve();
        await hold.released.promise;
        if (rejection) throw new Error('private lifecycle failure');
      } };
      return hold.control;
    },
    pauseFileEnd() {
      const hold = barrier<ServerResponse>();
      holdEnd = (res) => {
        const end = res.end;
        res.end = function (...args: Parameters<ServerResponse['end']>) {
          hold.entered.resolve(res);
          void hold.released.promise.then(() => { if (!res.destroyed) Reflect.apply(end, res, args); });
          return res;
        } as ServerResponse['end'];
      };
      return hold.control;
    },
    currentPublication: currentAuthority,
    selectPublication(publication: object) {
      assert(!members, 'Roster publication is owned by DeskLocalBoard');
      if (rename && publication !== legacyAuthority) { legacyAuthority = undefined; publishSettings(); }
      legacyAuthority = publication;
    },
    withdrawDelivery() {
      retiredCommands.push(registered.retireDownloads());
      if (!members) { legacyAuthority = undefined; publishSettings(); }
    },
    replaceDeliveryOwner() {
      assert(!members, 'Roster owner cannot be replaced with existing sessions');
      retiredCommands.push(registered.retireDownloads());
      legacyAuthority = undefined;
      publishSettings();
      const replacement = { ...source };
      registered = new DeskLocalBoard(scope, replacement);
      legacyPolicy = registered.registerPolicy(policy().config, revise(rights, display));
      legacyAuthority = registered.publish(legacyPolicy);
      handler = makeHandler(registered, replacement);
    },
    filters: filterData, operations,
    agents: agentData && agentSnapshot && { ...agentData, grants: agentSnapshot, tokens: agentTokens },
    publishAgents(...grants: AgentRegistration[]) {
      const publication = registered.republish(currentAuthority()!, { agents: grants });
      if (!members) legacyAuthority = publication;
    },
    grantReaderTechnical(spaceId: string, rootId: string) {
      const publication = registered.republish(currentAuthority()!, {
        agents: [{ source, revision: policy().boardRevision, generation: 1, principal: reader,
          spaceId, technical: [{ rootId }] }],
      });
      assert(!members);
      legacyAuthority = publication;
    },
    inactiveBoardRevision() {
      return registered.revise(rights, display);
    },
    pausePostReadAuth(token: string) {
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      authGate = { token, calls: 2, entered: started.resolve, ready: release.promise };
      return { entered: started.promise, release: release.resolve };
    },
    setOperationFault(next?: typeof operationFault) { operationFault = next; },
    setDependencyTaskReader(next?: typeof readTasks) {
      assert(dependencies);
      readTasks = next ?? ((query) => sdk.tasks.list(query));
    },
    registerCreators(facts: readonly (CreatorFact & { source?: object })[]) {
      const creators = facts.map((fact) => ({ ...fact, source: fact.source ?? source }));
      replacePolicy(policy().config, revise(rights, { ...display, creators }));
    },
    removeReaderMembership() { team = team.filter((person) => person !== reader); publishSettings(); },
    removeSpace(id: string) {
      replacePolicy({ ...policy().config, spaces: policy().config.spaces.filter((space) => space.id !== id) });
    },
    revokeReaderAudience(id: string, provisionAgents?: (revision: object) => readonly AgentRegistration[]) {
      const previous = policy();
      replacePolicy({ ...policy().config, spaces: policy().config.spaces.map((space) => space.id === id
        ? { ...space, audience: space.audience.filter(({ issuer, subject }) =>
          issuer !== reader.issuer || subject !== reader.subject) } : space) }, policy().boardRevision, provisionAgents);
      return () => replacePolicy(previous.config, previous.boardRevision, provisionAgents);
    },
    revokeSourceRead(id: string, provisionAgents?: (revision: object) => readonly AgentRegistration[]) {
      const revised = new Map(rights);
      const entry = revised.get(id);
      assert(entry);
      revised.set(id, { ...entry, rights: { ...entry.rights, actions: entry.rights.actions.filter((action) => action !== 'read') } });
      replacePolicy(policy().config, revise(revised, display), provisionAgents);
    },
    publishConnect(...snapshots: GuideRegistration[]) {
      const publication = registered.republish(currentAuthority()!, { integrations: snapshots });
      if (!members) legacyAuthority = publication;
    },
    observationTime(next: number) { observationTime = next; },
    expireSessions() { authTime += 30 * 24 * 60 * 60; },
    urls: {
      shared: pathOf(spaces.shared), restricted: pathOf(spaces.restricted), empty: pathOf(spaces.empty), noRights: pathOf(spaces.noRights),
      setup: `${pathOf(spaces.shared)}/setup/slack`, connections: `${pathOf(spaces.shared)}/connections/slack`,
      sharing: `${pathOf(spaces.shared)}/sharing`,
      get finished() { assert(legacy); return `${pathOf(spaces.shared)}/requests/${legacy.finished.id}`; },
      get blocked() { assert(legacy); return `${pathOf(spaces.shared)}/requests/${legacy.blocked.id}`; },
      get active() { assert(legacy); return `${pathOf(spaces.shared)}/requests/${legacy.active.id}`; },
      get secret() { assert(legacy); return `${pathOf(spaces.restricted)}/requests/${legacy.secret.id}`; },
      get wrongSpace() { assert(legacy); return `${pathOf(spaces.shared)}/requests/${legacy.secret.id}`; },
    },
    get values() { assert(legacy); return legacy.values; },
    detailFacts: detailData,
    changeFault(next: typeof fault) { fault = next; },
    setSummaryReader(read: LocalBoardEventSource['threads']) { readSummaries = read; },
    editFixtureNote(text: string) { assert(legacy); return legacy.worker.edit(legacy.note.id, text); },
    renewBoardWithoutDisplay() {
      replacePolicy(policy().config, revise(rights));
    },
    denyDetail(rootId: string | undefined) { detailDenial = rootId; },
    denyChannel(id: string | undefined) { deniedChannel = id; },
    async selectUnrelatedBoardRevision() {
      const otherBackend = local({ memory: true });
      t.after(() => otherBackend.close());
      const other = board({ backend: otherBackend });
      await other.tasks.create(spaces.shared.id, '其他 Board 中相同空间的请求');
      const unrelated = new DeskLocalBoard(scope, {
        tasks: { list(query) { calls.push('other tasks'); return other.tasks.list(query); } },
        thread(id, query) { calls.push('other detail'); return other.thread(id, query); },
        threads(query) { calls.push('other summaries'); return other.threads(query); },
        poll(query) { calls.push('other poll'); return other.poll(query); },
        download(id, options) { calls.push('other download'); return other.download(id, options); },
      });
      replacePolicy(policy().config, unrelated.revise(rights, display));
    },
    changePolicyBoardId() {
      replacePolicy({ ...policy().config, boardId: 'other-board' });
    },
    revokeSharedRights() {
      const revised = new Map(rights);
      revised.delete(spaces.shared.id);
      replacePolicy(policy().config, revise(revised));
    },
    revokeRestricted() {
      const current = policy().config;
      replacePolicy({ ...current,
        spaces: current.spaces.map((s) => s.id === spaces.restricted.id ? { ...s, audience: [] } : s),
      });
    },
    removeReader() {
      const current = policy().config;
      replacePolicy({ ...current, roster: current.roster.filter(({ identity }) =>
        identity.issuer !== readerIdentity.issuer || identity.subject !== readerIdentity.subject) });
    },
    pauseRead(channel: string = spaces.shared.id, select?: SelectRequest) {
      const hold = controlled<void>();
      gate = { channel, select, entered: hold.entered.resolve, ready: hold.released.promise };
      return hold.control;
    },
    get(path: string, token?: string, init?: RequestInit) {
      const headers = new Headers(init?.headers);
      if (token !== undefined) headers.set('cookie', `${deskSessionCookie}=${token}`);
      return fetch(origin + path, { ...init, headers });
    },
  };
}

/** One approved installed browser, owned by a serial evidence group. */
export async function launchDeskEvidenceBrowser(t: TestContext, persisted = false) {
  const executablePath = process.env.DESK_READ_BROWSER;
  assert(executablePath && executablePath.startsWith('/'), 'set DESK_READ_BROWSER to the approved installed browser');
  const browser = await chromium.launch({ executablePath,
    ...(persisted && { ignoreDefaultArgs: ['--disable-back-forward-cache'] }),
  });
  try {
    const control = await browser.newBrowserCDPSession();
    try {
      const { processInfo } = await control.send('SystemInfo.getProcessInfo');
      const process = processInfo.find(({ type }) => type === 'browser');
      assert(process);
      const args = (await readFile(`/proc/${process.id}/cmdline`, 'utf8')).replaceAll('\0', ' ').trim();
      assert.match(args, / --remote-debugging-pipe(?: |$)/u);
      assert.match(args, / --user-data-dir=/u);
      if (persisted) assert.doesNotMatch(args, / --disable-back-forward-cache(?: |$)/u);
      t.diagnostic(`${browser.version()} ${args}`);
    } finally { await control.detach(); }
    return browser;
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export interface PausedDeskPage {
  context: BrowserContext;
  page: Page;
  requests: { path: string; kind: string; document: number; method: string; command?: CommandFlight }[];
  errors: string[];
}

export async function useDeskCookie(context: BrowserContext, token: string) {
  await context.addCookies([{
    name: deskSessionCookie, value: token, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true, sameSite: 'Lax',
  }]);
}

function browserCommand(request: Request, origin: string, manifest?: CommandManifest): CommandFlight | undefined {
  const url = new URL(request.url());
  if (request.method() !== 'POST' || url.origin !== origin || !manifest?.has(url.pathname + url.search)) return;
  try {
    const type = request.headers()['content-type'];
    const body = type === 'application/octet-stream' ? request.postDataBuffer() : undefined;
    const value: unknown = body ? JSON.parse(body.toString('utf8', 4, 4 + body.readUInt32BE(0))) : request.postDataJSON();
    const { phase, flight, submissionId } = value as Partial<CommandFlight>;
    if ((phase === 'prepare' || phase === 'send' || phase === 'reconcile') && typeof flight === 'string' &&
      /^[a-f0-9]{32}$/u.test(flight) && (phase === 'prepare' ? submissionId === undefined : typeof submissionId === 'string'))
      return { phase, flight, submissionId };
  } catch { /* A malformed browser request isn't in the manifest. */ }
}

export async function openPausedDeskPage(browser: Browser, origin: string, token?: string,
  manifest?: CommandManifest, clock: 'paused' | 'native' = 'paused'): Promise<PausedDeskPage> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'zh-CN', hasTouch: true,
  });
  try {
    if (token) await useDeskCookie(context, token);
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    const requests: PausedDeskPage['requests'] = [];
    const errors: string[] = [];
    let document = 0;
    if (manifest) await context.route('**/*', async (route) => {
      const request = route.request();
      if ((new URL(request.url()).origin === origin && request.method() === 'GET') || browserCommand(request, origin, manifest))
        await route.continue();
      else await route.abort();
    });
    context.on('request', (request: Request) => {
      const url = new URL(request.url());
      const command = browserCommand(request, origin, manifest);
      if (url.origin !== origin || (request.method() !== 'GET' && !command)) errors.push(`${request.method()} ${url}`);
      if (request.isNavigationRequest()) document++;
      requests.push({ path: url.pathname + url.search, kind: request.resourceType(), document, method: request.method(),
        ...(command && { command }) });
    });
    page.on('pageerror', (error) => errors.push(error.message));
    if (clock === 'paused') {
      await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
      await page.clock.pauseAt(new Date('2025-01-01T00:00:01Z'));
    }
    return { context, page, requests, errors };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function captureDeskSurface(page: Page, label: string, width = 1440) {
  await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: horizontal overflow`);
  const directory = process.env.DESK_READ_ARTIFACTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${label}.png`), fullPage: true });
}

export async function fillCreate(page: Page, space: string, value: string, ids: readonly string[] = []) {
  const form = page.locator('#desk-create');
  await form.locator('[name="target"]').selectOption(space);
  await form.locator('#draft').fill(value);
  for (const id of ids) {
    await form.locator('[name="need"]').selectOption(id);
    await form.getByRole('button', { name: '添加前置请求' }).press('Enter');
  }
  return form;
}

export async function pasteDeskText(page: Page, field: Locator, value: string) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await page.evaluate((text) => navigator.clipboard.writeText(text), value);
  await field.press('Control+V');
}

/** Serial browser oracles for the actual signed-cookie Desk app. */
export async function connectBrowser(t: TestContext, run: (h: {
  fixture: Awaited<ReturnType<typeof deskLoopback>>;
  page: Page;
  goto: (path: string, status?: number) => Promise<string>;
  useToken: (value: string) => Promise<void>;
  capture: (label: string) => Promise<void>;
  narrow: (width: number) => Promise<void>;
}) => Promise<void>, options: { agents?: boolean; connect?: boolean; persisted?: boolean; delivery?: boolean;
  commands?: 'local-compose'; create?: boolean; detailFacts?: boolean } = {}) {
  const fixture = await deskLoopback(t, { agents: options.agents ?? false,
    connect: options.connect ?? (!options.commands && !options.agents), delivery: options.delivery ?? false,
    create: options.create ?? false,
    detailFacts: options.detailFacts ?? false,
    ...(options.commands && { commands: options.commands }) });
  const browser = await launchDeskEvidenceBrowser(t, options.persisted);
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'zh-CN', hasTouch: true,
    });
    try {
      const errors: string[] = [];
      const forbidden: string[] = [];
      if (!options.persisted) await context.route('**/*', async (route) => {
        const request = route.request();
        if (new URL(request.url()).origin !== fixture.origin ||
          (request.method() !== 'GET' && !browserCommand(request, fixture.origin, fixture.commands?.paths))) {
          forbidden.push(`${request.method()} ${request.url()}`);
          await route.abort();
        } else await route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(3000);
      page.on('pageerror', error => errors.push(error.message));
      if (options.persisted) page.on('request', (request) => {
        if (new URL(request.url()).origin !== fixture.origin ||
          (request.method() !== 'GET' && !browserCommand(request, fixture.origin, fixture.commands?.paths)))
          forbidden.push(`${request.method()} ${request.url()}`);
      });
      const useToken = (value: string) => context.addCookies([{
        name: deskSessionCookie, value, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true, sameSite: 'Lax',
      }]);
      const noOverflow = async () => assert.equal(await page.evaluate(() =>
        document.documentElement.scrollWidth > window.innerWidth), false);
      await useToken(fixture.tokens.reader);
      await run({
        fixture, page, useToken,
        async goto(path, status = 200) {
          const response = await page.goto(fixture.origin + path);
          assert(response);
          assert.equal(response.status(), status);
          await noOverflow();
          return response.text();
        },
        async capture(label) {
          await noOverflow();
          const directory = process.env.DESK_READ_ARTIFACTS;
          if (!directory) return;
          await mkdir(directory, { recursive: true });
          await page.screenshot({ path: join(directory, `${label}.png`), fullPage: true });
        },
        async narrow(width) {
          await page.setViewportSize({ width, height: 844 });
          await noOverflow();
        },
      });
      assert.deepEqual(errors, []);
      assert.deepEqual(forbidden, []);
    } finally { await context.close(); }
  } finally { await browser.close(); }
}

/** Dedicated, non-intercepted native history attempt; read samples in the restored renderer, not the replacement. */
export async function agentHistory(t: TestContext, route: 'failed-detail' | 'assistants' | 'guide' | 'attachments' | 'reply',
  prepare: (page: Page) => Promise<void>, revoke: (f: Awaited<ReturnType<typeof deskLoopback>>) => void,
  reduced?: (page: Page, html: string) => Promise<void>) {
  await connectBrowser(t, async ({ fixture: f, page, goto, capture }) => {
    const failedId = route === 'failed-detail' ? f.agents!.other.id : undefined;
    let failed: ThreadView | undefined;
    if (failedId) {
      await (await f.sdk.tasks.claim(failedId)).fail('用于历史恢复的实际失败记录');
      failed = await f.sdk.thread(failedId, { after: failedId });
      assert(failed.message.id === failedId && failed.message.task?.state === 'failed' && failed.message.task.claim === null);
    }
    const path = route === 'attachments' ? f.delivery!.path : route === 'reply' ? f.commands!.other.path
      : route === 'failed-detail' ? f.agents!.urls.other : f.agents!.urls[route];
    const current = f.origin + path;
    const claimedRoot = route === 'reply' ? f.commands!.other.id : undefined;
    if (claimedRoot) await f.sdk.as('fixture-history-worker').tasks.claim(claimedRoot, { lease: 600 });
    const claimed = claimedRoot ? await f.sdk.thread(claimedRoot, { after: claimedRoot }) : undefined;
    const prefix = 'Desk agent native restore ';
    type Sample = { phase: string; persistedHide: boolean; cloaked: boolean; focusable: boolean; cleared?: boolean; origin?: number };
    const preAdmission = new Map<number, object | null>();
    const admittedOrigins = new Set<number>();
    let deniedOrigin: number | undefined;
    let preparedOrigin: number | undefined;
    const samples: Sample[] = [];
    const requests: string[] = [];
    page.on('request', (request) => { if (request.isNavigationRequest()) requests.push(request.url()); });
    const traffic: [string, string, string][] = [];
    if (route === 'reply') page.on('request', (request) => {
      traffic.push([request.method(), request.url(), request.resourceType()]);
    });
    page.on('console', (message) => {
      const line = message.text();
      if (line.startsWith(prefix)) samples.push(JSON.parse(line.slice(prefix.length)) as Sample);
      if (line.startsWith('Desk reply before admission ')) {
        const [origin, state] = JSON.parse(line.slice('Desk reply before admission '.length)) as [number, object | null];
        preAdmission.set(origin, state);
      }
    });
    await page.context().addInitScript(({ prefix, path, reply, technical }) => {
      if (location.pathname !== path) return;
      addEventListener('pagehide', (event) => {
        if (event.isTrusted) sessionStorage.setItem('agent-pagehide', String(event.persisted));
      });
      let sample: ((phase: string) => void) | undefined;
      addEventListener('pageshow', (event) => {
        if (!event.isTrusted) return;
        if (!event.persisted) {
          if (!reply) return;
          const form = document.querySelector<HTMLFormElement>('#desk-reply');
          const fields = form && [...form.querySelectorAll<HTMLElement>('textarea,input,select,button,a')];
          const active = form?.contains(document.activeElement);
          const focusable = fields?.some((el) => { el.focus(); return document.activeElement === el; });
          const state = form && {
            hidden: form.hidden && form.inert && fields!.every((el) => el.getClientRects().length === 0),
            focusable: !!(active || focusable),
            text: form.querySelector('textarea')!.value === '',
            privacy: form.querySelector<HTMLInputElement>('[name="noSync"]')!.checked,
            filesEmpty: !form.querySelector<HTMLInputElement>('input[type=file]')?.files?.length &&
              !form.querySelector('[name="fileOrder"] option, [data-file-effects] li'),
            buttons: ['submitDraft', 'checkDraft', 'firstSend'].map((name) =>
              form.querySelector<HTMLButtonElement>(`button[name="${name}"]`)?.disabled),
            firstSendHidden: form.querySelector<HTMLButtonElement>('button[name="firstSend"]')?.hidden,
            readbackHidden: form.querySelector('a')?.hidden,
            currentGrant: form.dataset.path === location.pathname + '/replies' &&
              /^[a-f0-9]{64}$/u.test(form.dataset.context ?? '') && !!form.dataset.csrf,
          };
          console.debug('Desk reply before admission ' + JSON.stringify([performance.timeOrigin, state]));
          return;
        }
        const shell = document.getElementById('protected-surface')!;
        const controls = [...shell.querySelectorAll<HTMLElement>('a, button, summary, [tabindex], textarea, input, select')];
        sample = (phase) => {
          const contained = shell.contains(document.activeElement);
          const focusable = controls.some((el) => { el.focus(); return document.activeElement === el; });
          console.debug(prefix + JSON.stringify({
            phase, persistedHide: sessionStorage.getItem('agent-pagehide') === 'true',
            cloaked: shell.inert && shell.hidden && getComputedStyle(shell).display === 'none' &&
              controls.every((el) => {
                const inert = el.closest('[inert]');
                return (inert === shell || (reply && inert === el.closest('form#desk-reply') && shell.contains(inert)))
                  && el.getClientRects().length === 0;
              }),
            focusable: contained || focusable,
            ...(technical && { origin: performance.timeOrigin }),
            ...(reply && { cleared: shell.querySelector('textarea')?.value === '' &&
              shell.querySelector<HTMLInputElement>('[name="noSync"]')?.checked === true &&
              [...shell.querySelectorAll('#desk-reply button')].every((button) => (button as HTMLButtonElement).disabled) &&
              !shell.querySelector('[data-csrf], [data-context], [name="fileOrder"] option, [data-file-effects] li') }),
          }));
        };
        sample('entry');
        const timer = setInterval(() => sample?.('held'), 50);
        const observer = new MutationObserver((records) => {
          if (records.some(({ attributeName, target }) =>
            target === shell && (attributeName === 'hidden' || attributeName === 'inert'))) sample?.('cloak-changed');
        });
        observer.observe(shell, { attributes: true });
        const focus = () => sample?.('focus');
        shell.addEventListener('focusin', focus);
        addEventListener('pagehide', () => {
          clearInterval(timer);
          observer.disconnect();
          shell.removeEventListener('focusin', focus);
        }, { once: true });
      }, { capture: true });
      addEventListener('DOMContentLoaded', () => {
        addEventListener('pageshow', (event) => {
          if (event.isTrusted && event.persisted) sample?.('exit');
        });
      }, { once: true });
    }, { prefix, path, reply: route === 'reply', technical: route === 'failed-detail' });
    // Give Chrome a real prior Desk document in a separate browsing instance.
    const priorPath = route === 'attachments' ? f.urls.active :
      route === 'reply' || route === 'failed-detail' ? f.urls.shared : undefined;
    if (priorPath) await goto(priorPath);
    await goto(path);
    await prepare(page);
    if (failedId) preparedOrigin = await page.evaluate(() => performance.timeOrigin);
    if (route === 'reply') admittedOrigins.add(await page.evaluate(() => performance.timeOrigin));
    let deniedFreshTab: string | undefined;
    if (claimed) {
      assert.equal(claimed.message.task?.state, 'claimed');
      const annotation = page.locator('#current-board-read');
      const link = page.getByRole('link', { name: '重新读取请求（新标签页）', exact: true });
      const draft = page.locator('#desk-reply textarea');
      const retained = await draft.inputValue();
      const offset = f.requests.length;
      const hold = f.pauseRead(claimed.message.channel, (request) => request.path === path);
      const context = page.context();
      const next = context.waitForEvent('page', { timeout: 7000 });
      const fresh = context.waitForEvent('response', {
        predicate: (response) => response.url() === current && response.request().isNavigationRequest(), timeout: 7000,
      });
      void next.catch(() => {});
      void fresh.catch(() => {});
      let restoreAudience: (() => void) | undefined;
      try {
        await link.press('Enter');
        await Promise.race([hold.entered, fresh.then(() => assert.fail('new tab GET was not held'))]);
        const [authorized] = f.requests.slice(offset);
        assert(authorized?.auth.some(({ token }) => token === f.tokens.reader), 'new tab must use the same real session');
        assert.equal(await annotation.textContent(), '本次从 Board 读取：已接单。实际工作未确认。');
        assert.equal(await draft.inputValue(), retained);
        restoreAudience = f.revokeReaderAudience(claimed.message.channel);
        hold.release();
        const response = await fresh;
        assert.equal(response.status(), 404);
        deniedFreshTab = await response.text();
        const tab = await next;
        await tab.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        assert.equal(await tab.locator('#current-board-read, #desk-reply, section.result').count(), 0);
        assert(!deniedFreshTab.includes(claimed.message.text));
        assert.equal(await annotation.textContent(), '本次从 Board 读取：已接单。实际工作未确认。');
        assert.equal(await draft.inputValue(), retained);
        assert.equal(await page.getByLabel('不同步这条补充说明').isChecked(), false);
      } finally {
        hold.release();
        const tab = await next.catch(() => undefined);
        await tab?.close();
        restoreAudience?.();
      }
    }
    const savedLink = route === 'attachments' ? await page.locator('a[download]').first().getAttribute('href') : null;
    if (route === 'attachments') assert(savedLink);
    const generic = await goto('/absent', 404);
    if (claimed) assert.equal(deniedFreshTab, generic);
    for (const revoked of [false, true]) {
      samples.length = 0;
      const offset = requests.length;
      const hold = f.pauseRead();
      const fresh = page.waitForResponse((r) => r.url() === current && r.request().isNavigationRequest(), { timeout: 7000 });
      const direction = revoked && priorPath ? 'Forward' : 'Back';
      const navigate = { waitUntil: 'commit' as const, timeout: 7000 };
      const restore = direction === 'Forward' ? page.goForward(navigate) : page.goBack(navigate);
      void restore.catch(() => {});
      void fresh.catch(() => {});
      const countHeld = () => samples.filter(({ phase }) => phase === 'held').length;
      async function sampleWhileHeld(count: number) {
        const goal = countHeld() + count;
        for (let i = 0; i < 75 && countHeld() < goal; i++) await delay(40);
        assert(countHeld() >= goal, `${route}: native persisted restore not observed while held: ${JSON.stringify(samples)}`);
        assert.deepEqual(samples.slice(0, 2).map(({ phase }) => phase), ['entry', 'exit']);
        for (const { phase, ...state } of samples) {
          assert(['entry', 'exit', 'held'].includes(phase), phase);
          assert.deepEqual(state, { persistedHide: true, cloaked: true, focusable: false,
            ...(failedId && { origin: preparedOrigin }),
            ...(route === 'reply' && { cleared: true }) }, phase);
        }
      }
      try {
        await Promise.race([
          hold.entered, fresh.then(() => assert.fail('fresh GET did not stay held')),
          delay(6500, undefined, { ref: false }).then(() => assert.fail('fresh GET did not reach Board')),
        ]);
        await sampleWhileHeld(3);
        assert.deepEqual(requests.slice(offset), [current]);
        if (revoked) revoke(f);
        await sampleWhileHeld(1);
      } finally {
        hold.release();
        await Promise.allSettled([restore, fresh]);
      }
      const response = await fresh;
      const body = await response.text();
      assert.equal(response.status(), revoked ? 404 : 200);
      t.diagnostic(`${route}/${revoked ? 'revoked' : 'authorized'} trusted persisted ${direction}; actual GET held: ${samples.map(({ phase }) => phase).join(', ')}`);
      if (revoked) {
        assert.equal(body, generic);
        await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        if (route === 'reply') {
          await page.waitForLoadState('load');
          deniedOrigin = await page.evaluate(() => performance.timeOrigin);
          assert.equal(await page.locator('#desk-reply, [data-csrf], [data-context]').count(), 0);
        }
        await capture(`${route === 'reply' ? 'd20' : route === 'attachments' ? 'i3dr' : 'ev18'}-history-${route}-revoked`);
        if (savedLink) assert.equal(await goto(savedLink, 404), generic);
        if (reduced) await reduced(page, await goto(path));
      } else {
        await prepare(page);
        if (failedId) {
          const freshOrigin = await page.evaluate(() => performance.timeOrigin);
          assert.notEqual(freshOrigin, preparedOrigin, 'The admitted document must replace the original renderer document');
          preparedOrigin = freshOrigin;
        }
        if (route === 'reply') admittedOrigins.add(await page.evaluate(() => performance.timeOrigin));
        await capture(`${route === 'reply' ? 'd20' : route === 'attachments' ? 'i3dr' : 'ev18'}-history-${route}-authorized`);
        if (priorPath) {
          const prior = page.waitForResponse((response) =>
            response.url() === f.origin + priorPath && response.request().isNavigationRequest());
          const [, response] = await Promise.all([page.goBack(), prior]);
          assert.equal(response.status(), 200);
        } else {
          const forward = await page.goForward();
          if (forward) assert.equal(forward.status(), 404);
          await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        }
      }
    }
    if (failedId) {
      assert.deepEqual(await f.sdk.thread(failedId, { after: failedId }), failed);
      assert(f.requests.every(({ method }) => method === 'GET'), 'Viewing, selecting and restoring must not send a write');
    }
    if (claimedRoot) assert.deepEqual(await f.sdk.thread(claimedRoot, { after: claimedRoot }), claimed);
    if (route === 'reply') {
      assert.equal(admittedOrigins.size, 2);
      for (const origin of admittedOrigins) assert.deepEqual(preAdmission.get(origin), {
        hidden: true, focusable: false, text: true, privacy: true, filesEmpty: true, buttons: [true, true, true],
        firstSendHidden: true, readbackHidden: true, currentGrant: true,
      });
      assert(deniedOrigin !== undefined);
      assert.equal(preAdmission.get(deniedOrigin), null);
      assert.equal(preAdmission.size, 3);
      const permitted = [f.urls.shared, path, '/absent', path, f.urls.shared, path];
      assert.deepEqual(traffic, permitted.map((url) => ['GET', f.origin + url, 'document']));
      const serverTraffic = [f.urls.shared, path, path, '/absent', path, f.urls.shared, path];
      assert.deepEqual(f.requests.map(({ method, path, kind }) => [method, path, kind]),
        serverTraffic.map((url) => ['GET', url, 'navigation']));
      t.diagnostic(JSON.stringify({ preAdmission: [...preAdmission.values()], traffic, lastRestore: samples }));
    }
  }, { agents: route !== 'attachments' && route !== 'reply', delivery: route === 'attachments', persisted: true,
    ...(route === 'reply' && { commands: 'local-compose' as const }) });
}
