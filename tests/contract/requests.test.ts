import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { board, BoardError, HttpError, type Attachment, type Board, type MessageView, type ThreadView } from '@vercel/board';
import { local } from '@vercel/board/backend-local';
import type { BoardSpaceRights } from '../../src/server/access.js';
import { createAuth } from '../../src/server/auth.js';
import { LocalRequestPreparation, type LocalRequestSource } from '../../src/server/board/local-requests.js';
import type { AccessConfig } from '../../src/server/config.js';
import { mapAuthLifecycle, type LifecycleHooks } from '../support/auth-lifecycle.js';

const installation = { tenantId: 'tenant', installationId: 'desk', boardId: 'local-board' };
const ada = { issuer: 'https://issuer.example', subject: 'ada' };
const bob = { issuer: ada.issuer, subject: 'bob' };
const config: AccessConfig = {
  ...installation,
  roster: [ada, bob].map((identity) => ({ identity, role: 'member' })),
  spaces: ['work', 'deps'].map((id) => ({ id, audience: [ada, bob], approvers: [] })),
};
const rights = new Map<string, BoardSpaceRights>(config.spaces.map(({ id }) => [id, {
  ...installation, spaceId: id, actions: ['create', 'reply', 'read'],
}]));
const create = { operation: 'create', spaceId: 'work', text: 'Review the build' } as const;

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const kid = 'request-fixture';
const jwks = { keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] };
const audience = 'desk-fixture';
const clockStart = 1_800_000_000;
type Credential = Readonly<{ session?: string; csrf?: string }>;

async function fixture(t: TestContext, wrap: (source: LocalRequestSource) => LocalRequestSource = (source) => source) {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const source = wrap(sdk.as('desk-local'));
  const original = Object.freeze({ source, config, rights });
  let publication: typeof original | undefined = original;
  let eligible = true;
  let time = clockStart;
  const now = () => time;
  const hooks: LifecycleHooks = {};
  const issuer = ada.issuer;
  const store = mapAuthLifecycle({ ...installation, issuer, audience, resource: 'request-fixture', incarnation: 1n }, now, hooks);
  const auth = createAuth({ installation, issuer, audience, now, jwks, lifecycle: store.lifecycle });
  async function login(identity = ada) {
    const start = await auth.beginLogin();
    assert.ok(start);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = [encode({ alg: 'RS256', kid }), encode({
      iss: identity.issuer, sub: identity.subject, aud: audience, iat: time, exp: time + 600, nonce: start.nonce,
    })].join('.');
    return auth.completeLogin(start.browserSession, start.state, () => Promise.resolve(
      `${token}.${sign('RSA-SHA256', Buffer.from(token), rsa.privateKey).toString('base64url')}`));
  }
  const session = await login();
  assert.ok(session);
  async function credentials(token: string) {
    const createCsrf = await auth.csrfToken(token, 'create');
    const replyCsrf = await auth.csrfToken(token, 'reply');
    assert.ok(createCsrf && replyCsrf);
    return { create: { session: token, csrf: createCsrf }, reply: { session: token, csrf: replyCsrf } };
  }
  const credentialsForSession = await credentials(session.token);
  function provision(handle: LocalRequestSource) {
    return new LocalRequestPreparation(installation, handle, {
      auth, publication: () => publication, teamMember: () => eligible,
    });
  }
  return { sdk, auth, source, session, hooks, login, credentials, credential: credentialsForSession,
    requests: provision(source), provision,
    publish(next?: Partial<typeof original>) { publication = next && Object.freeze({ ...original, ...next }); },
    setTeamMember(value: boolean) { eligible = value; },
    expire() { time = session.expiresAt; },
  };
}

async function prepare(requests: LocalRequestPreparation, credential: Credential, draft: unknown) {
  const prepared = await requests.prepare(credential, draft);
  assert.equal(prepared.kind, 'prepared');
  return prepared.submissionId;
}

test('[EV04.prepare EV09.prepare EV18.prepare] local create recovers a real lost acknowledgment by the same SDK client ID without a second write', async (t) => {
  let sent = 0;
  const { sdk, requests, credential } = await fixture(t, (source) => ({
    ...source,
    tasks: {
      async create(...args) {
        sent++;
        await source.tasks.create(...args);
        throw new Error('acknowledgment lost after commit');
      },
    },
  }));
  const { task: prerequisite } = await sdk.tasks.create('deps', 'Build candidate');
  const original = { ...create, text: "  Review Ada's `build`  ", needs: [prerequisite.id], noSync: true };
  const id = await prepare(requests, credential.create, original);
  const exact = { ...original, needs: [prerequisite.id] };
  original.needs.push('9999');
  assert.deepEqual(await requests.submit(credential.create, id, original), { kind: 'changed' });
  assert.deepEqual(await requests.submit(credential.create, id, exact), { kind: 'indeterminate', draft: exact });

  const roots = await sdk.tasks.list({ channel: 'work', state: 'all' });
  assert.equal(roots.tasks.length, 1);
  const root = roots.tasks[0]!.message;
  const thread = await sdk.thread(root.id);
  assert.deepEqual(thread.replies, []);
  assert.equal(thread.message.text, exact.text);
  assert.equal(thread.message.noSync, true);
  assert.equal(thread.message.task?.owner, 'board:client:desk-local');
  assert.equal(thread.message.task?.state, 'waiting');
  assert.deepEqual(thread.message.task?.needs, [prerequisite.id]);
  const originalReceipt = await sdk.as('desk-local').posted(id);
  assert.equal(originalReceipt.id, root.id);
  const success = await requests.submit(credential.create, id, exact);
  assert.deepEqual(success, {
    kind: 'confirmed', id: root.id, rootId: root.id, owner: thread.message.task.owner,
    technical: {
      labels: thread.message.labels, readCommand: `vb read '${root.id}'`,
      scope: 'only on a CLI connected to the same Board',
    },
  });
  assert.deepEqual(await requests.submit(credential.create, id, exact), success);
  assert.equal(sent, 1);
  assert.deepEqual((await sdk.threads({ channel: 'work' })).threads.map(({ message }) => message.id), [root.id]);
});

test('[EV05.prepare EV09.prepare EV18.prepare] ordinary reply retains its draft and private choice; scope, actor, target and payload cannot change on retry', async (t) => {
  let sent = 0;
  let releases = 0;
  const f = await fixture(t, (source) => ({
    ...source,
    tasks: { ...source.tasks, unblock() { releases++; throw new Error('ordinary replies cannot release holds'); } },
    async reply(...args) {
      sent++;
      await source.reply(...args);
      throw new Error('reply acknowledgment lost after commit');
    },
  }));
  const { sdk, requests, credential } = f;
  const { task: root } = await sdk.tasks.create('work', { text: 'Summarize the build', noSync: false });
  const { task: other } = await sdk.tasks.create('work', 'Other task');
  await sdk.tasks.block(root.id, 'Choose the next step', { kind: 'needs_input' });
  const publicReply = await sdk.reply(root.id, { text: 'Existing context', noSync: false });
  const draft = { operation: 'reply', spaceId: 'work', rootId: root.id, text: 'Internal build note' } as const;
  const id = await prepare(requests, credential.reply, draft);
  const first = await requests.submit(credential.reply, id, draft);
  assert.deepEqual(first, { kind: 'indeterminate', draft: { ...draft, noSync: true } });
  assert.equal(first.kind, 'indeterminate');
  assert(first.draft);

  for (const changed of [
    { ...draft, text: 'Edited context' }, { ...draft, noSync: false },
    { ...draft, rootId: other.id }, { ...draft, spaceId: 'deps' }, create,
  ]) assert.deepEqual(await requests.submit(credential.reply, id, changed), { kind: 'changed' });
  const otherUser = await f.login(bob);
  assert.ok(otherUser);
  const bobCredential = await f.credentials(otherUser.token);
  assert.equal(await f.login({ ...ada, issuer: 'https://other.example' }), undefined);
  for (const foreign of [bobCredential.reply, {}, credential.create]) {
    assert.deepEqual(await requests.submit(foreign, id, draft), { kind: 'denied' });
  }
  f.setTeamMember(false);
  assert.deepEqual(await requests.submit(credential.reply, id, draft), { kind: 'denied' });
  f.setTeamMember(true);
  for (const key of ['tenantId', 'installationId', 'boardId']) {
    f.publish({ config: { ...config, [key]: 'other' } });
    assert.deepEqual(await requests.submit(credential.reply, id, draft), { kind: 'denied' });
  }
  f.publish({ rights: new Map() });
  assert.deepEqual(await requests.submit(credential.reply, id, draft), { kind: 'denied' });
  f.publish({});

  // A new preparation scope cannot use the old handle's attempt, even on the same backend.
  for (const profile of ['desk-local', 'other-profile']) {
    const handle = sdk.as(profile);
    f.publish({ source: handle });
    const replacement = f.provision(handle);
    assert.deepEqual(await replacement.submit(credential.reply, id, draft), { kind: 'indeterminate' });
  }
  f.publish({});
  const recovered = await requests.submit(credential.reply, id, first.draft);
  const observed = await sdk.thread(root.id);
  assert.equal(observed.message.noSync, false);
  assert.deepEqual(observed.message.task?.blocked, { kind: 'needs_input', reason: 'Choose the next step' });
  assert.equal(observed.replies.length, 2);
  const [prior, reply] = observed.replies;
  assert.equal(prior?.id, publicReply.id);
  assert.equal(prior.noSync, false);
  assert.equal(reply?.text, draft.text);
  assert.equal(reply?.noSync, true);
  assert.equal(reply?.re, root.id);
  assert.equal(reply?.by.actor, 'board:client:desk-local');
  assert.deepEqual(recovered, {
    kind: 'confirmed', id: reply.id, rootId: root.id, owner: null,
    technical: {
      labels: reply.labels, readCommand: `vb read '${reply.id}'`,
      scope: 'only on a CLI connected to the same Board',
    },
  });
  assert.equal(sent, 1);
  assert.equal(releases, 0);
  assert.deepEqual((await sdk.thread(other.id)).replies, []);
});

test('[EV04.prepare EV09.prepare] validation uses UTF-16 code units and no-write results preserve the canonical draft', async (t) => {
  const f = await fixture(t);
  const { sdk, requests, credential } = f;
  const atLimit = '🧪'.repeat(5_000);
  for (const invalid of [
    { ...create, text: `${atLimit}x` }, { ...create, text: ' \r\n ' },
    { ...create, noSync: 'yes' }, { ...create, attachments: ['unverified'] },
    { ...create, for: 'assistant' }, { ...create, needs: ['1', '1'] },
    { ...create, needs: Array.from({ length: 21 }, (_, i) => String(i + 1)) },
    { operation: 'reply', spaceId: 'work', text: 'Hi', rootId: '1; echo not-a-ref' },
  ]) assert.deepEqual(await requests.prepare(invalid.operation === 'reply' ? credential.reply : credential.create, invalid), { kind: 'invalid' });
  f.publish({ rights: new Map() });
  assert.deepEqual(await requests.prepare(credential.create, create), { kind: 'denied' });
  f.publish({});
  assert.deepEqual((await sdk.tasks.list({ channel: 'work', state: 'all' })).tasks, []);

  const accepted = { ...create, text: atLimit, noSync: false };
  const done = await requests.submit(credential.create, await prepare(requests, credential.create, accepted), accepted);
  assert.equal(done.kind, 'confirmed');
  const task = (await sdk.thread(done.id)).message;
  assert.equal(task.text, atLimit);
  assert.equal(task.noSync, false);

  const { task: hidden } = await sdk.tasks.create('unapproved', 'Hidden prerequisite');
  for (const invalidTarget of [
    { ...create, needs: ['9999'], noSync: true },
    { ...create, needs: [hidden.id], noSync: true },
    { operation: 'reply' as const, spaceId: 'deps', rootId: task.id, text: 'Wrong space', noSync: false },
  ]) {
    const id = await prepare(requests, credential[invalidTarget.operation], invalidTarget);
    const noWrite = { kind: 'no-write', draft: invalidTarget };
    assert.deepEqual(await requests.submit(credential[invalidTarget.operation], id, invalidTarget), noWrite);
    assert.deepEqual(await requests.submit(credential[invalidTarget.operation], id, invalidTarget), noWrite);
  }
  assert.deepEqual((await sdk.tasks.list({ channel: 'work', state: 'all' })).tasks.map(({ message }) => message.id), [task.id]);
  assert.deepEqual((await sdk.thread(task.id)).replies, []);
});

test('[EV04.prepare EV18.prepare] an ambiguous send without a correlated object is not inferred from similar content or retried as a write', async (t) => {
  let sends = 0;
  const { sdk, requests, credential } = await fixture(t, (source) => ({
    ...source,
    tasks: {
      create() {
        sends++;
        throw new Error('unknown acknowledgment boundary');
      },
    },
  }));
  await sdk.as('desk-local').tasks.create('work', { text: create.text, noSync: true });
  const id = await prepare(requests, credential.create, create);
  const unknown = { kind: 'indeterminate', draft: { ...create, needs: [], noSync: true } };
  assert.deepEqual(await requests.submit(credential.create, id, create), unknown);
  assert.deepEqual(await requests.submit(credential.create, id, create), unknown);
  assert.equal(sends, 1);
  assert.equal((await sdk.threads({ channel: 'work' })).threads.length, 1);
});

test('[EV04.prepare EV09.prepare EV18.prepare] a changed provider receipt cannot be adopted, even when its content and author otherwise match', async (t) => {
  let sends = 0;
  let reads = 0;
  let lookups = 0;
  let wrongAck = true;
  const { sdk, requests, credential } = await fixture(t, (source) => ({
    ...source,
    async me() {
      reads++;
      return source.me();
    },
    async posted(id) {
      lookups++;
      return source.posted(id);
    },
    async thread(...args) {
      assert.fail(`mismatching lookup must not reach detail: ${args[0]}`);
    },
    tasks: {
      async create(channel, input) {
        sends++;
        assert.deepEqual([channel, input], ['work', { id, text: create.text, needs: [], noSync: true }]);
        const ack = await source.tasks.create(channel, input);
        // A wrong acknowledgment names a different existing task with the same frozen payload.
        return wrongAck ? { ...ack, task: { ...ack.task, id: priorId, thread: priorThread } } : ack;
      },
    },
  }));
  const { task: prior } = await sdk.as('desk-local').tasks.create('work', { text: create.text, noSync: true });
  const { id: priorId, thread: priorThread } = prior;
  const id = await prepare(requests, credential.create, create);
  const unknown = { kind: 'indeterminate', draft: { ...create, needs: [], noSync: true } };
  assert.deepEqual(await requests.submit(credential.create, id, create), unknown);
  assert.equal(lookups, 1);
  const readsAtStop = reads;
  wrongAck = false;
  assert.deepEqual(await requests.submit(credential.create, id, create), unknown);
  assert.equal(reads, readsAtStop);
  assert.equal(lookups, 1);
  assert.equal(sends, 1);
  const landed = await sdk.as('desk-local').posted(id);
  assert.notEqual(landed.id, prior.id);
  assert.equal((await sdk.threads({ channel: 'work' })).threads.length, 2);
});

test('[EV18.prepare] SDK principal loss during target preflight or before reconciliation permanently stops the attempt', async (t) => {
  for (const phase of ['target preflight', 'reconciliation', 'rejected pre-dispatch me']) {
    await t.test(phase, async (t) => {
      let hidePrincipal = false;
      let reads = 0;
      let identityReads = 0;
      let sends = 0;
      let lookups = 0;
      const { sdk, requests, credential } = await fixture(t, (source) => ({
        ...source,
        async me() {
          identityReads++;
          if (hidePrincipal && phase === 'rejected pre-dispatch me') throw boardRefusal(403, 'forbidden');
          const identity = await source.me();
          return hidePrincipal ? { ...identity, principal: '' } : identity;
        },
        async thread(...args) {
          const detail = await source.thread(...args);
          reads++;
          if (phase !== 'reconciliation') hidePrincipal = true;
          return detail;
        },
        async posted(id) {
          lookups++;
          return source.posted(id);
        },
        tasks: {
          async create(...args) {
            sends++;
            const ack = await source.tasks.create(...args);
            if (phase === 'target preflight') return ack;
            hidePrincipal = true;
            throw new Error('acknowledgment lost after commit');
          },
        },
      }));
      const { task: prerequisite } = await sdk.tasks.create('deps', 'Build candidate');
      const draft = { ...create, needs: [prerequisite.id], noSync: true };
      const id = await prepare(requests, credential.create, draft);
      const retained = { kind: 'indeterminate', draft };
      assert.deepEqual(await requests.submit(credential.create, id, draft), retained);
      assert.equal(reads, 1);
      assert.equal(hidePrincipal, true);
      assert.deepEqual(await requests.submit(credential.create, id, draft), retained);
      assert.equal(identityReads, phase === 'reconciliation' ? 3 : 2);
      const identityReadsAtStop = identityReads;
      hidePrincipal = false;
      assert.deepEqual(await requests.submit(credential.create, id, draft), retained);
      assert.equal(identityReads, identityReadsAtStop);
      assert.equal(reads, 1);
      assert.equal(lookups, 0);
      const { threads } = await sdk.threads({ channel: 'work' });
      if (phase !== 'reconciliation') {
        assert.equal(sends, 0);
        assert.deepEqual(threads, []);
      } else {
        const landed = await sdk.as('desk-local').posted(id);
        assert.equal(sends, 1);
        assert.deepEqual(threads.map(({ message }) => message.id), [landed.id]);
      }
    });
  }
});

test('[EV04.prepare EV05.prepare] registered actor mentions are frozen before create/reply; unsupported mentions never dispatch', async (t) => {
  const sentText: { operation: 'create' | 'reply'; text: unknown }[] = [];
  let directoryReads = 0;
  const { sdk, requests, credential } = await fixture(t, (source) => ({
    ...source,
    async actors() {
      directoryReads++;
      return source.actors();
    },
    tasks: {
      async create(...args) {
        sentText.push({ operation: 'create', text: args[1].text });
        return source.tasks.create(...args);
      },
    },
    async reply(...args) {
      sentText.push({ operation: 'reply', text: typeof args[1] === 'string' ? args[1] : args[1].text });
      await source.reply(...args);
      throw new Error('reply acknowledgment lost after commit');
    },
  }));
  const { task: root } = await sdk.as('build-reviewer').tasks.create('work', 'Register the reviewer');
  const actor = root.by.actor;
  const registered = (await sdk.actors()).find(({ id }) => id === actor);
  assert.equal(registered?.handle, 'build-reviewer');
  const rawText = '  Ask @Build-Reviewer (`@literal`)  ';
  const storedText = `  Ask @[${actor}] (\`@literal\`)  `;
  // Independent control: the pinned SDK settles raw prose the same way.
  assert.equal((await sdk.reply(root.id, rawText)).text, storedText);

  const task = { ...create, text: rawText };
  const taskId = await prepare(requests, credential.create, task);
  const reply = { operation: 'reply', spaceId: 'work', rootId: root.id, text: rawText, noSync: true } as const;
  const replyId = await prepare(requests, credential.reply, reply);
  assert.equal(directoryReads, 2);
  assert.deepEqual(await requests.submit(credential.create, taskId, { ...task, text: storedText }), { kind: 'changed' });
  const made = await requests.submit(credential.create, taskId, task);
  assert.equal(made.kind, 'confirmed');
  assert.equal((await sdk.thread(made.id)).message.text, storedText);
  const first = await requests.submit(credential.reply, replyId, reply);
  assert.deepEqual(first, { kind: 'indeterminate', draft: reply });
  const recovered = await requests.submit(credential.reply, replyId, reply);
  assert.equal(recovered.kind, 'confirmed');
  const landed = await sdk.as('desk-local').posted(replyId);
  assert.equal(recovered.id, landed.id);
  assert.equal(landed.text, storedText);
  assert.equal(directoryReads, 2);

  const unsupportedMention = { kind: 'unsupported', reason: 'unfrozen-mentions' };
  const atLimit = `${'x'.repeat(9_984)} @build-reviewer`;
  assert.equal(atLimit.length, 10_000);
  const longTask = { ...task, text: atLimit, needs: [], noSync: true };
  const unknownReply = { ...reply, text: 'Ask @not-registered' };
  assert.deepEqual(await requests.prepare(credential.create, longTask), { ...unsupportedMention, draft: longTask });
  assert.deepEqual(await requests.prepare(credential.reply, unknownReply), { ...unsupportedMention, draft: unknownReply });

  await sdk.createSchema({
    name: 'desk-test', version: 1, schema: { type: 'object', properties: { note: { type: 'string' } } },
  });
  const block = (note: string) => `  Keep this draft.\n\n\`\`\`json#desk-test@1\n${JSON.stringify({ note })}\n\`\`\`\n`;
  const plainBlock = block('Build note');
  // The actual SDK can land this input, so absence of a write isn't SDK schema rejection.
  const { task: control } = await sdk.as('desk-local').tasks.create('deps', { text: plainBlock, noSync: true });
  assert.equal((await sdk.thread(control.id)).message.text, plainBlock);
  const beforeDataBlocks = directoryReads;
  for (const text of [plainBlock, block('@Build-Reviewer')]) {
    for (const draft of [{ ...task, text, needs: [], noSync: true }, { ...reply, text }]) {
      assert.deepEqual(await requests.prepare(credential[draft.operation], draft), { kind: 'unsupported', reason: 'data-block', draft });
    }
  }
  assert.equal(directoryReads, beforeDataBlocks);
  assert.deepEqual(sentText, [{ operation: 'create', text: storedText }, { operation: 'reply', text: storedText }]);
  assert.deepEqual(new Set((await sdk.threads({ channel: 'work' })).threads.map(({ message }) => message.id)),
    new Set([root.id, made.id]));
  assert.deepEqual((await sdk.thread(root.id)).replies.filter(({ by }) => by.actor === 'board:client:desk-local')
    .map(({ id }) => id), [landed.id]);
});

type Operation = 'create' | 'reply';
type DetailArgs = Parameters<LocalRequestSource['thread']>;
type Detail = ThreadView;
type Faults = {
  me?: () => never;
  ack?: (message: MessageView) => unknown;
  posted?: (message: MessageView) => unknown;
  detail?: (args: DetailArgs, read: () => Promise<Detail>) => unknown;
};
const operations = ['create', 'reply'] as const;
const absentId = String(Number.MAX_SAFE_INTEGER);

function boardRefusal(status: number, code: string) {
  return new BoardError(code, 'Injected Board refusal', status, { origin: 'board' });
}

async function receiptFixture(t: TestContext, operation: Operation, fault: Faults = {}) {
  const calls = {
    me: 0, actors: 0, preflight: [] as DetailArgs[], posted: [] as string[],
    detail: [] as DetailArgs[], sends: [] as unknown[],
  };
  const { sdk, requests, credential } = await fixture(t, (source) => ({
    ...source,
    async actors() {
      calls.actors++;
      return source.actors();
    },
    async me() {
      calls.me++;
      if (fault.me) fault.me();
      return source.me();
    },
    tasks: {
      async create(...args) {
        calls.sends.push(args);
        const ack = await source.tasks.create(...args);
        return fault.ack ? await fault.ack(ack.task) as typeof ack : ack;
      },
    },
    async reply(...args) {
      calls.sends.push(args);
      const ack = await source.reply(...args);
      return fault.ack ? await fault.ack(ack) as typeof ack : ack;
    },
    async posted(id) {
      calls.posted.push(id);
      const receipt = await source.posted(id);
      return fault.posted ? await fault.posted(receipt) as typeof receipt : receipt;
    },
    async thread(...args) {
      const read = () => source.thread(...args);
      if (!calls.sends.length) {
        calls.preflight.push(args);
        return read();
      }
      calls.detail.push(args);
      return fault.detail ? await fault.detail(args, read) as Detail : read();
    },
  }));
  const root = operation === 'reply' ? (await sdk.tasks.create('work', 'Reply root')).task : undefined;
  const draft = root
    ? { operation: 'reply', spaceId: 'work', rootId: root.id, text: '  Desk note  ', noSync: true } as const
    : { ...create, needs: [
      (await sdk.tasks.create('deps', 'First prerequisite')).task.id,
      (await sdk.tasks.create('deps', 'Second prerequisite')).task.id,
    ], noSync: true };
  const writer = sdk.as('desk-local');
  const id = await prepare(requests, credential[operation], draft);
  const submit = () => requests.submit(credential[operation], id, draft);
  const retained = { kind: 'indeterminate', draft };
  const unknown = async () => assert.deepEqual(await submit(), retained);
  const snapshot = () => structuredClone(calls);
  const terminal = async () => {
    const before = snapshot();
    await unknown();
    assert.deepEqual(calls, before, 'terminal attempt must not acquire or dispatch');
  };
  const outbound = draft.operation === 'reply'
    ? [draft.rootId, { id, text: draft.text, noSync: draft.noSync }]
    : [draft.spaceId, { id, text: draft.text, noSync: draft.noSync, needs: draft.needs }];
  const observed = async (otherIds: string[] = []) => {
    assert.deepEqual(calls.sends, [outbound]);
    assert(calls.posted.every((key) => key === id), 'all lookups use the original submission key');
    const { id: landedId } = await writer.posted(id);
    const records = draft.operation === 'create'
      ? (await sdk.tasks.list({ channel: draft.spaceId, state: 'all' })).tasks.map(({ message }) => message)
      : (await sdk.thread(draft.rootId, { after: draft.rootId, limit: 100 })).replies
        .filter(({ by }) => by.actor === 'board:client:desk-local');
    assert.deepEqual(records.map(({ id }) => id).sort(), [landedId, ...otherIds].sort());
    const landed = records.find(({ id }) => id === landedId)!;
    assert.equal(landed.text, draft.text);
    assert.equal(landed.noSync, draft.noSync);
    assert.equal(landed.channel, draft.spaceId);
    assert.equal(landed.by.actor, 'board:client:desk-local');
    if (draft.operation === 'create') {
      assert.equal(landed.re, null);
      assert.equal(landed.task?.owner, landed.by.actor);
      assert.deepEqual(landed.task?.needs, draft.needs);
    } else {
      assert.equal(landed.re, draft.rootId);
      assert.equal(landed.thread, root?.thread);
      assert.equal(landed.replyTo, null);
    }
    return landed;
  };
  return { sdk, writer, root, draft, id, calls, snapshot, submit, unknown, terminal, observed };
}

function lostAck(): never {
  throw new Error('Acknowledgment lost after the real commit');
}

function confirmed(exact: MessageView) {
  return {
    kind: 'confirmed', id: exact.id, rootId: exact.re ?? exact.id, owner: exact.task?.owner ?? null,
    technical: {
      labels: exact.labels, readCommand: `vb read '${exact.id}'`,
      scope: 'only on a CLI connected to the same Board',
    },
  };
}

test('[EV04.prepare EV09.prepare EV18.prepare] R1 absent canonical create receipt is terminal', async (t) => {
  let refusal: unknown;
  const fault: Faults = {
    ack: lostAck,
    posted: (message) => ({ ...message, id: absentId }),
    async detail(args, read) {
      assert.deepEqual(args, [absentId, { limit: 1 }]);
      try {
        return await read();
      } catch (error) {
        refusal = error;
        throw error;
      }
    },
  };
  const f = await receiptFixture(t, 'create', fault);
  await f.unknown();
  await f.unknown();
  assert(refusal instanceof BoardError);
  assert.equal(refusal.origin, 'board');
  assert.equal(refusal.status, 404);
  assert.equal(refusal.code, 'message_not_found');
  assert.deepEqual(f.calls.detail, [[absentId, { limit: 1 }]]);
  assert.deepEqual(f.calls.posted, [f.id]);
  delete fault.posted;
  delete fault.detail;
  await f.terminal();
  assert.notEqual((await f.observed()).id, absentId);
});

test('[EV05.prepare EV09.prepare EV18.prepare] R2 reply omission and exact bound-root refusal are terminal', async (t) => {
  for (const mode of ['qualified omission', 'typed bound-root refusal']) {
    await t.test(mode, async (t) => {
      const fault: Faults = { ack: lostAck };
      const f = await receiptFixture(t, 'reply', fault);
      const root = f.root!;
      await f.unknown();
      const exact = await f.observed();
      if (mode === 'qualified omission') fault.posted = (message) => ({ ...message, id: absentId });
      fault.detail = async (args, read) => {
        assert.deepEqual(args, [root.id, { after: root.id, limit: 32 }]);
        if (mode === 'typed bound-root refusal') throw boardRefusal(404, 'message_not_found');
        const detail = await read();
        assert.deepEqual(detail.replies.map(({ id }) => id), [exact.id]);
        return detail;
      };
      await f.unknown();
      assert.deepEqual(f.calls.detail, [[root.id, { after: root.id, limit: 32 }]]);
      delete fault.posted;
      delete fault.detail;
      await f.terminal();
      await f.observed();
    });
  }
});

const unavailable = [
  ['401 authentication', () => boardRefusal(401, 'unauthenticated')],
  ['403 authorization', () => boardRefusal(403, 'forbidden')],
  ['429 rate limit', () => boardRefusal(429, 'rate_limited')],
  ['503 transient', () => boardRefusal(503, 'unavailable')],
  ['transport error', () => new Error('Transport offline')],
  ['unknown rejection', () => 'Unknown rejection'],
] as const;

test('[EV04.prepare EV05.prepare EV09.prepare EV18.prepare] R3 rejected reads remain recoverable without cached success', async (t) => {
  const phases = {
    me: [...unavailable, ['exact detail triple at me', () => boardRefusal(404, 'message_not_found')]] as const,
    posted: [...unavailable,
      ['post_not_found', () => boardRefusal(404, 'post_not_found')],
      ['exact detail triple at posted', () => boardRefusal(404, 'message_not_found')],
    ] as const,
    detail: [...unavailable,
      ['wrong-code 404', () => boardRefusal(404, 'post_not_found')],
      ['generic 404', () => boardRefusal(404, 'not_found')],
      ['invalid_request', () => boardRefusal(400, 'invalid_request')],
      ['mismatched status', () => boardRefusal(400, 'message_not_found')],
      ['handle-origin BoardError', () => new BoardError('message_not_found', 'Injected handle refusal', 404, { origin: 'handle' })],
      ['raw backend HttpError', () => new HttpError(404, 'message_not_found', 'Injected backend refusal', { origin: 'board' })],
      ['error-shaped lookalike', () => ({ origin: 'board', status: 404, code: 'message_not_found' })],
    ] as const,
  };
  for (const operation of operations) {
    for (const [stage, errors] of Object.entries(phases) as [keyof typeof phases, typeof phases[keyof typeof phases]][]) {
      for (const [name, error] of errors) {
        await t.test(`${operation} ${stage}: ${name}`, async (t) => {
          const fault: Faults = {};
          const f = await receiptFixture(t, operation, fault);
          const first = await f.submit();
          const exact = await f.observed();
          assert.deepEqual(first, confirmed(exact));
          const before = f.snapshot();
          fault[stage] = () => { throw error(); };
          await f.unknown();
          assert.equal(f.calls.me, before.me + 1);
          assert.deepEqual(f.calls.posted.slice(before.posted.length), stage === 'me' ? [] : [f.id]);
          assert.equal(f.calls.detail.length - before.detail.length, stage === 'detail' ? 1 : 0);
          delete fault[stage];
          assert.deepEqual(await f.submit(), confirmed(exact));
          await f.observed();
        });
      }
    }
    await t.test(`${operation} writer: exact detail triple is inconclusive`, async (t) => {
      const f = await receiptFixture(t, operation, { ack: () => { throw boardRefusal(404, 'message_not_found'); } });
      await f.unknown();
      assert.deepEqual(f.calls.posted, []);
      assert.deepEqual(await f.submit(), confirmed(await f.observed()));
    });
  }
});

type MessageFault = readonly [string, (message: MessageView) => unknown];

function without(key: keyof MessageView): MessageFault[1] {
  return (message) => {
    const fields: Partial<MessageView> = { ...message };
    delete fields[key];
    return fields;
  };
}
const commonMalformed: readonly MessageFault[] = [
  ['null candidate', () => null],
  ['missing author', without('by')],
  ['malformed author', (message) => ({ ...message, by: null })],
  ['wrong author', (message) => ({ ...message, by: { ...message.by, principal: 'different' } })],
  ['missing labels', without('labels')],
  ['malformed labels', (message) => ({ ...message, labels: { status: false } })],
  ['noncanonical id', (message) => ({ ...message, id: `0${message.id}` })],
  ['wrong channel', (message) => ({ ...message, channel: 'deps' })],
  ['tombstone', (message) => ({ ...message, deleted: true })],
  ['missing live flag', without('deleted')],
  ['edit', (message) => ({ ...message, editedAt: message.createdAt })],
  ['wrong text', (message) => ({ ...message, text: `${message.text}!` })],
  ['wrong privacy', (message) => ({ ...message, noSync: !message.noSync })],
];
const createMalformed: readonly MessageFault[] = [
  ['missing task', without('task')],
  ['malformed task', (message) => ({ ...message, task: [] })],
  ['wrong owner', (message) => ({ ...message, task: { ...message.task, owner: 'different' } })],
  ['wrong prerequisite order', (message) => ({ ...message, task: { ...message.task, needs: [...message.task!.needs].reverse() } })],
];
const replyMalformed: readonly MessageFault[] = [
  ['wrong thread', (message) => ({ ...message, thread: `${message.thread}!` })],
  ['wrong root', (message) => ({ ...message, re: absentId })],
  ['root id as reply', (message) => ({ ...message, id: message.re })],
  ['reply has task', (message) => ({ ...message, task: {} })],
];

test('[EV04.prepare EV05.prepare EV09.prepare EV18.prepare] R4 malformed or contradictory successful observations are terminal', async (t) => {
  for (const operation of operations) {
    for (const [stage, cases] of [
      ['ack', operation === 'create' ? createMalformed : commonMalformed],
      ['posted', operation === 'create' ? commonMalformed : replyMalformed],
      ['detail', operation === 'create' ? [...createMalformed, ...commonMalformed] : [...commonMalformed, ...replyMalformed]],
    ] as const) {
      for (const [name, alter] of cases) {
        await t.test(`${operation} ${stage}: ${name}`, async (t) => {
          const fault: Faults = stage === 'ack' ? {} : { ack: lostAck };
          const f = await receiptFixture(t, operation, fault);
          if (stage === 'ack') fault.ack = (message) => operation === 'create' ? { task: alter(message) } : alter(message);
          else {
            await f.unknown();
            if (stage === 'posted') fault.posted = alter;
            else fault.detail = async (...[, read]) => {
              const detail = await read();
              return operation === 'create' ? { ...detail, message: alter(detail.message) }
                : { ...detail, replies: detail.replies.map(alter) };
            };
          }
          await f.unknown();
          assert.equal(f.calls.posted.length, stage === 'ack' ? 0 : 1);
          assert.equal(f.calls.detail.length, stage === 'detail' ? 1 : 0);
          delete fault[stage];
          await f.terminal();
          await f.observed();
        });
      }
    }
    for (const [name, alter] of [
      ['null envelope', () => null],
      ['missing message', ({ replies }: Detail) => ({ replies })],
      ['missing replies', ({ message }: Detail) => ({ message })],
      ['malformed replies', (detail: Detail) => ({ ...detail, replies: null })],
      ['wrong detail root ID', (detail: Detail) => ({ ...detail, message: { ...detail.message, id: absentId } })],
      ['tombstoned detail root', (detail: Detail) => ({ ...detail, message: { ...detail.message, deleted: true } })],
      ['detail root lost task', (detail: Detail) => ({ ...detail, message: { ...detail.message, task: null } })],
      ['detail root has empty task', (detail: Detail) => ({ ...detail, message: { ...detail.message, task: {} } })],
    ] as const) {
      await t.test(`${operation} detail: ${name}`, async (t) => {
        const fault: Faults = { ack: lostAck, detail: async (...[, read]) => alter(await read()) };
        const f = await receiptFixture(t, operation, fault);
        await f.unknown();
        await f.unknown();
        assert.equal(f.calls.detail.length, 1);
        delete fault.detail;
        await f.terminal();
        await f.observed();
      });
    }
  }
  for (const mode of ['null create ACK envelope', 'missing create ACK task', 'create-thread mismatch'] as const) {
    await t.test(mode, async (t) => {
      const fault: Faults = { ack: mode === 'create-thread mismatch' ? lostAck : () => mode.startsWith('null') ? null : {} };
      const f = await receiptFixture(t, 'create', fault);
      await f.unknown();
      if (mode === 'create-thread mismatch') {
        const other = (await f.sdk.thread(f.draft.operation === 'create' ? f.draft.needs[0]! : f.draft.rootId)).message;
        fault.posted = (message) => ({ ...message, thread: other.thread });
        await f.unknown();
        assert.deepEqual(f.calls.posted, [f.id]);
        assert.equal(f.calls.detail.length, 1);
      }
      delete fault.ack;
      delete fault.posted;
      await f.terminal();
      await f.observed();
    });
  }
});

test('[EV04.prepare EV05.prepare EV09.prepare EV18.prepare] R5 first candidate survives failed detail but cannot be replaced', async (t) => {
  for (const operation of operations) {
    for (const replacement of [false, true]) {
      await t.test(`${operation}: ${replacement ? 'different coherent candidate is terminal' : 'same candidate recovers'}`, async (t) => {
        const fault: Faults = { ack: lostAck, detail: () => { throw new Error('Detail unavailable'); } };
        const f = await receiptFixture(t, operation, fault);
        await f.unknown();
        const exact = await f.observed();
        await f.unknown();
        assert.deepEqual(f.calls.posted, [f.id]);
        assert.equal(f.calls.detail.length, 1);
        delete fault.detail;
        if (!replacement) {
          assert.deepEqual(await f.submit(), confirmed(exact));
          await f.observed();
          return;
        }
        const { draft } = f;
        const options = { text: draft.text, noSync: draft.noSync };
        const other = draft.operation === 'create'
          ? (await f.writer.tasks.create(draft.spaceId, { ...options, needs: draft.needs })).task
          : await f.writer.reply(draft.rootId, options);
        assert.notEqual(other.id, exact.id);
        fault.posted = () => other;
        await f.unknown();
        assert.deepEqual(f.calls.posted, [f.id, f.id]);
        assert.equal(f.calls.detail.length, 1, 'sticky mismatch must not reach detail for the replacement');
        delete fault.posted;
        await f.terminal();
        await f.observed([other.id]);
      });
    }
  }
});

test('[EV05.prepare EV09.prepare EV18.prepare] R6 lost-ACK recovery finds the exact reply beyond the first detail page in a busy thread', async (t) => {
  for (const mode of [
    'page-two positive', 'later page rejected then restarted', 'short omission', 'empty omission',
    'repeated continuation', 'backward continuation', 'noncanonical continuation', 'cross-root after match',
    'conflicting duplicate match', 'overfull page with match', 'overfull page without match', 'malformed row after match',
  ]) {
    await t.test(mode, async (t) => {
      const fault: Faults = { ack: lostAck };
      const f = await receiptFixture(t, 'reply', fault);
      const root = f.root!;
      for (let index = 0; index < 32; index++) await f.sdk.reply(root.id, `Prior note ${index}`);
      await f.unknown();
      const newer = await f.sdk.reply(root.id, 'Newer note');
      const landed = await f.observed();
      const first = await f.writer.thread(root.id, { after: root.id, limit: 32 });
      assert.equal(first.replies.length, 32);
      assert(first.replies.every(({ id }) => id !== landed.id));
      assert.deepEqual((await f.writer.thread(landed.id, { limit: 1 })).replies.map(({ id }) => id), [newer.id]);
      const next = first.replies.at(-1)!;
      const second = await f.writer.thread(root.id, { after: next.id, limit: 32 });
      assert.deepEqual(second.replies.map(({ id }) => id), [landed.id, newer.id]);
      const windows = [[root.id, { after: root.id, limit: 32 }], [root.id, { after: next.id, limit: 32 }]];
      fault.detail = async ([, range], read) => {
        const detail = await read();
        if (range?.after === root.id) {
          if (mode === 'overfull page with match') return { ...detail, replies: [...detail.replies, landed] };
          if (mode === 'overfull page without match') return { ...detail, replies: [...detail.replies, newer] };
          return detail;
        }
        const [exact, tail] = detail.replies;
        switch (mode) {
          case 'later page rejected then restarted': throw boardRefusal(400, 'invalid_request');
          case 'short omission': return { ...detail, replies: [tail] };
          case 'empty omission': return { ...detail, replies: [] };
          case 'repeated continuation': return { ...detail, replies: [next, exact, tail] };
          case 'backward continuation': return { ...detail, replies: [first.replies[0], exact, tail] };
          case 'noncanonical continuation': return { ...detail, replies: [{ ...exact, id: `0${exact!.id}` }, tail] };
          case 'cross-root after match': return { ...detail, replies: [exact, { ...tail, re: absentId }] };
          case 'conflicting duplicate match': return { ...detail, replies: [exact, { ...exact, text: 'Conflicting body' }] };
          case 'malformed row after match': return { ...detail, replies: [exact, null] };
          default: return detail;
        }
      };
      if (mode === 'page-two positive') {
        // A real unrelated nested reply and tombstone remain admissible page members.
        const nested = await f.sdk.reply(newer.id, 'Nested note');
        assert.equal(nested.replyTo, newer.id);
        await f.sdk.delete(newer.id);
        assert.deepEqual(await f.submit(), confirmed(landed));
      } else {
        await f.unknown();
      }
      assert.deepEqual(f.calls.detail, mode.startsWith('overfull') ? windows.slice(0, 1) : windows);
      delete fault.detail;
      if (mode === 'later page rejected then restarted') {
        assert.deepEqual(await f.submit(), confirmed(landed));
        assert.deepEqual(f.calls.detail, [...windows, ...windows]);
      } else if (mode !== 'page-two positive') {
        await f.terminal();
      }
      await f.observed();
    });
  }
});

test('[EV04.prepare EV05.prepare EV09.prepare EV18.prepare] R7 concurrent and sequential duplicates never send twice or echo stale results', async (t) => {
  for (const operation of operations) {
    await t.test(operation, async (t) => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let paused = false;
      const fault: Faults = {
        async posted(message) {
          if (paused) return message;
          paused = true;
          entered.resolve();
          await release.promise;
          assert.equal(message.labels.review, undefined);
          await f.writer.label(message.id, { set: { review: 'from exact detail' } });
          return message;
        },
      };
      const f = await receiptFixture(t, operation, fault);
      const first = f.submit();
      try {
        await Promise.race([entered.promise, first.then(() => assert.fail('first submit ended before readback pause'))]);
        const before = f.snapshot();
        await f.unknown();
        assert.deepEqual(f.calls, before, 'busy duplicate must not acquire or dispatch');
      } finally {
        release.resolve();
      }
      const firstResult = await first;
      delete fault.posted;
      const exact = await f.observed();
      assert.equal(exact.labels.review, 'from exact detail');
      assert.deepEqual(firstResult, confirmed(exact));
      assert.deepEqual(await f.submit(), confirmed(exact));
      fault.detail = () => { throw new Error('Detail temporarily unavailable'); };
      await f.unknown();
      delete fault.detail;
      assert.deepEqual(await f.submit(), confirmed(exact));
      fault.posted = (message) => ({ ...message, text: 'Contradictory body' });
      await f.unknown();
      delete fault.posted;
      await f.terminal();
      assert.deepEqual(f.calls.posted, Array.from({ length: 5 }, () => f.id));
      await f.observed();
    });
  }
});

type Upload = LocalRequestSource['upload'];
const utf8 = new TextEncoder();
const tiny = (content = 'local note', name = 'note.txt') => ({ data: utf8.encode(content), name });
const initialFiles = (...contents: string[]) => contents.map((value, slot) => tiny(value, 'note-' + slot + '.txt'));
type FixtureFile = { data: Uint8Array; name: string; type?: string; dataMime?: string };
type FileIntent = { operation: Operation; noSync?: boolean; files: object; needs?: readonly string[] };

async function assertFileResult(value: object, expected: object, intent: FileIntent, files: readonly FixtureFile[]) {
  const draft = 'draft' in value ? value.draft : undefined;
  assert.ok(draft && typeof draft === 'object' && 'files' in draft && Array.isArray(draft.files));
  assert.deepEqual({ ...value, draft: undefined }, { ...expected, draft: undefined });
  const readable = draft as { files: readonly { name: string; data: Blob; type?: string }[] };
  const views = readable.files;
  assert.deepEqual({ ...readable, files: undefined }, {
    ...(intent.operation === 'create' ? { needs: [] } : {}), ...intent, noSync: intent.noSync ?? true, files: undefined,
  });
  assert.equal(views.length, files.length);
  for (const [slot, { name, type, data, dataMime }] of files.entries()) {
    const view = views[slot]!;
    assert.equal(view.name, name);
    assert.equal(Object.hasOwn(view, 'type'), type !== undefined);
    assert.equal(view.type, type);
    assert.equal(view.data.type, dataMime?.toLowerCase() ?? '');
    assert.deepEqual(new Uint8Array(await view.data.arrayBuffer()), data);
  }
  return readable;
}

async function downloaded(sdk: Pick<Board, 'download'>, attachment: Attachment, expected: Uint8Array) {
  const response = await sdk.download(attachment.id);
  assert.equal(response.ok, true);
  assert.equal(response.headers.get('content-type'), attachment.type);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), expected);
}

function gate() {
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  return {
    async hold<T>(value: T, rejected = false) {
      entered.resolve();
      await released.promise;
      if (rejected) throw boardRefusal(503, 'unavailable');
      return value;
    },
    async during<T>(pending: Promise<T>, intervene: () => void | Promise<void>) {
      try {
        await Promise.race([entered.promise, pending.then(() => assert.fail('operation ended before the held response'))]);
        await intervene();
      } finally {
        released.resolve();
        await pending;
      }
      return pending;
    },
  };
}

function holdSessionLookup(hooks: LifecycleHooks, hold: () => Promise<void>) {
  hooks.before = (op) => {
    if (op !== 'read') return;
    delete hooks.before;
    return hold();
  };
}

function fileCalls() {
  const uploads: Attachment[] = [];
  const calls = { me: 0, actors: 0, uploads: 0, creates: 0, replies: 0, releases: 0,
    lookups: [] as string[], pages: [] as DetailArgs[] };
  const wrap = (source: LocalRequestSource, overrides: {
    upload?: (ack: Attachment, slot: number, input: Parameters<Upload>[0]) => Attachment | Promise<Attachment>;
    message?: (message: MessageView) => MessageView | Promise<MessageView>;
    posted?: (message: MessageView) => MessageView;
    detail?: (page: ThreadView, args: DetailArgs) => ThreadView | Promise<ThreadView>;
  } = {}) => ({
    ...source,
    me() {
      calls.me++;
      return source.me();
    },
    actors() {
      calls.actors++;
      return source.actors();
    },
    async upload(input: Parameters<Upload>[0]) {
      const slot = calls.uploads++;
      const ack = await source.upload(input);
      uploads.push(ack);
      return overrides.upload ? overrides.upload(ack, slot, input) : ack;
    },
    tasks: {
      async create(...args: Parameters<LocalRequestSource['tasks']['create']>) {
        calls.creates++;
        const { task } = await source.tasks.create(...args);
        return { task: overrides.message ? await overrides.message(task) : task };
      },
      unblock() { calls.releases++; throw new Error('ordinary requests cannot release holds'); },
    },
    async reply(...args: Parameters<LocalRequestSource['reply']>) {
      calls.replies++;
      const reply = await source.reply(...args);
      return overrides.message ? overrides.message(reply) : reply;
    },
    async posted(id: string) {
      calls.lookups.push(id);
      const message = await source.posted(id);
      return overrides.posted ? overrides.posted(message) : message;
    },
    async thread(...args: DetailArgs) {
      calls.pages.push(args);
      const page = await source.thread(...args);
      return overrides.detail ? overrides.detail(page, args) : page;
    },
  });
  return { calls, uploads, wrap };
}

function fileEffects(known: readonly Attachment[], ...later: ('not-invoked' | 'invoked' | 'uncertain')[]) {
  return [...known.map((attachment, slot) => ({ slot, state: 'acknowledged', attachment })),
    ...later.map((state, index) => ({ slot: known.length + index, state }))];
}

test('[EV04.files EV05.files] local supporting preparation: real create and held task reply round-trip ordered bytes and privacy', async (t) => {
  for (const operation of operations) await t.test(operation, async (t) => {
    const counted = fileCalls();
    const f = await fixture(t, (source) => counted.wrap(source, { upload(ack, slot, input) {
      if (slot === 1) assert.equal(Object.hasOwn(input, 'type'), false);
      return ack;
    } }));
    const root = operation === 'reply' ? (await f.sdk.tasks.create('work', { text: 'Independent owner', noSync: false })).task : undefined;
    if (root) await f.sdk.tasks.block(root.id, 'Need a decision', { kind: 'awaiting_approval' });
    const files = [{ ...tiny('first notes', 'reports/note.txt'), type: 'Text/Plain; charset=utf-8' },
      { data: Uint8Array.of(0x7b, 0x7d), dataMime: 'Application/JSON; charset=utf-8', name: 'note.txt' }];
    const capture = f.requests.captureFiles(files);
    const draft = root ? { operation, spaceId: 'work', rootId: root.id, text: 'Supplement', files: capture }
      : { ...create, files: capture };
    const prepared = await f.requests.prepare(f.credential[operation], draft);
    assert.equal(prepared.kind, 'prepared');
    const retained = await assertFileResult(prepared, {
      kind: 'prepared', submissionId: prepared.submissionId, messageState: 'not-invoked',
      fileEffects: fileEffects([], 'not-invoked', 'not-invoked'),
    }, draft, files);
    assert.equal(retained.files![1]!.data.type, 'application/json; charset=utf-8');
    assert.deepEqual(new Uint8Array(await retained.files![1]!.data.arrayBuffer()), Uint8Array.of(0x7b, 0x7d));
    assert.equal(counted.calls.uploads, 0);
    const result = await f.requests.submit(f.credential[operation], prepared.submissionId, retained);
    assert.equal(result.kind, 'confirmed');
    const page = await f.sdk.thread(result.rootId);
    const message = root ? page.replies.find(({ id }) => id === result.id) : page.message;
    assert.ok(message);
    assert.deepEqual(result, { ...confirmed(message), messageState: 'confirmed', fileEffects: fileEffects(message.attachments) });
    assert.equal(message.text, draft.text);
    assert.equal(message.noSync, true);
    assert.equal(message.by.actor, 'board:client:desk-local');
    assert.deepEqual(message.attachments.map(({ name, type, size }) => ({ name, type, size })), [
      { name: 'note.txt', type: 'text/plain', size: 11 }, { name: 'note.txt', type: 'application/json', size: 2 },
    ]);
    assert.deepEqual(await f.requests.submit(f.credential[operation], prepared.submissionId, {
      ...draft, files: f.requests.captureFiles([files[0], { ...files[1], dataMime: 'application/json; charset=utf-8' }]),
    }), result);
    assert.deepEqual(message.attachments, counted.uploads);
    assert.notEqual(message.attachments[0]!.id, message.attachments[1]!.id);
    for (const [slot, file] of message.attachments.entries()) await downloaded(f.sdk, file, files[slot]!.data);
    if (root) {
      assert.equal(result.rootId, root.id);
      assert.notEqual(message.id, root.id);
      assert.notEqual(page.message.task?.owner, message.by.actor);
      assert.equal(page.message.task?.owner, root.task?.owner);
      assert.equal(page.message.noSync, false);
      assert.deepEqual(page.message.task?.blocked, { kind: 'awaiting_approval', reason: 'Need a decision' });
    }
    assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies, counted.calls.releases],
      [2, root ? 0 : 1, root ? 1 : 0, 0]);
  });
});

test('[EV04.files] local supporting preparation: validate complete selection before effect; exact inline/count/text limits', async (t) => {
  const counted = fileCalls();
  const { sdk, requests, credential } = await fixture(t, counted.wrap);
  const noSdk = { me: 0, actors: 0, uploads: 0, creates: 0, replies: 0, releases: 0, lookups: [], pages: [] };
  const mentionDraft = { ...create, text: `${create.text} @build-reviewer` };
  const small = tiny();
  const edge = '🧪'.repeat(5_000);
  const badNames = ['', '.note', 'reports/.note', 'a\u0000b', 'a\u007fb', 'a\ud800b', 'a\u202eb', 'a\u2028b', 'a'.repeat(256)];
  const badTypes = [undefined, null, 'text/plain\r', 'text/\udc00', 'text/\u2029', 'text/\u200b', '文本/plain', 'x'.repeat(256)];
  const badDataMime = [undefined, null, 'text/plain\r', 'text/é', 'text/\u007f', 'x'.repeat(256), 23];
  const detached = new ArrayBuffer(4);
  const detachedView = new Uint8Array(detached);
  detached.transfer();
  const resizable = new ArrayBuffer(4, { maxByteLength: 8 });
  const outOfBounds = new Uint8Array(resizable, 2, 2);
  resizable.resize(2);
  const badFiles = [
    ...[new Blob(['memory']), Uint8Array.of(), new Uint8Array(new SharedArrayBuffer(4)),
      detachedView, outOfBounds, Object.create(Uint8Array.prototype)].map((data: unknown) => ({ ...small, data })),
    { ...small, size: 10 }, { ...small, id: 'untrusted' }, ...badNames.map((name) => ({ ...small, name })),
    ...badTypes.map((type) => ({ ...small, type })), ...badDataMime.map((dataMime) => ({ ...small, dataMime })),
  ];
  const oversized = { ...small, data: new Uint8Array(4_194_305) };
  for (const selection of [
    ...badFiles.map((file) => [small, file]), Array.from({ length: 11 }, () => small),
    [oversized, badFiles[0]], [badFiles[0], oversized],
  ]) assert.deepEqual(await requests.prepare(credential.create, { ...mentionDraft, files: requests.captureFiles(selection) }), { kind: 'invalid' });
  const one = requests.captureFiles([small]);
  for (const draft of [{ ...create, text: edge + 'x', files: one }, { ...create, text: ' \n ', files: one }]) {
    assert.deepEqual(await requests.prepare(credential.create, draft), { kind: 'invalid' });
  }
  assert.deepEqual(counted.calls, noSdk);
  const cap = 4_194_304;
  const limitDraft = { ...mentionDraft, files: requests.captureFiles([small, oversized]) };
  assert.deepEqual(await requests.prepare(credential.create, limitDraft), {
    kind: 'unsupported', reason: 'local-inline-limit', messageState: 'not-invoked', fileEffects: fileEffects([], 'not-invoked', 'not-invoked'),
  });
  assert.deepEqual(counted.calls, noSdk);
  const { task: reviewer } = await sdk.as('build-reviewer').tasks.create('deps', 'Fixture reviewer');
  const mention = ' @build-reviewer';
  const frozen = ' @[' + reviewer.by.actor + ']';
  const settledLimit = 'x'.repeat(10_000 - frozen.length) + mention;
  const expanded = { ...create, text: 'x' + settledLimit, files: one };
  const unsupported = await assertFileResult(await requests.prepare(credential.create, expanded), {
    kind: 'unsupported', reason: 'unfrozen-mentions', messageState: 'not-invoked', fileEffects: fileEffects([], 'not-invoked'),
  }, expanded, [small]);
  const afterMention = structuredClone(counted.calls);
  assert.deepEqual(await requests.prepare(credential.create, { ...expanded, text: 'Now valid', files: unsupported.files }), { kind: 'invalid' });
  assert.deepEqual(counted.calls, afterMention);
  assert.deepEqual([counted.calls.uploads, counted.calls.creates], [0, 0]);
  const ten = { ...create, text: edge, files: requests.captureFiles(Array.from({ length: 10 }, () => small)) };
  const exact = await requests.submit(credential.create, await prepare(requests, credential.create, ten), ten);
  assert.equal(exact.kind, 'confirmed');
  const landed = (await sdk.thread(exact.id)).message;
  assert.equal(landed.text, edge);
  assert.equal(new Set(landed.attachments.map(({ id }) => id)).size, 10);
  for (const file of landed.attachments) await downloaded(sdk, file, small.data);
  const near = [cap - 1, cap].map((size) => ({ name: 'bounds.bin', data: new Uint8Array(size).fill(17) }));
  const draft = { ...create, text: settledLimit, files: requests.captureFiles(near) };
  const result = await requests.submit(credential.create, await prepare(requests, credential.create, draft), draft);
  assert.equal(result.kind, 'confirmed');
  const message = (await sdk.thread(result.id)).message;
  assert.equal(message.text, 'x'.repeat(10_000 - frozen.length) + frozen);
  assert.deepEqual(message.attachments.map(({ size }) => size), [cap - 1, cap]);
  for (const [slot, file] of message.attachments.entries()) await downloaded(sdk, file, near[slot]!.data);
  assert.deepEqual([counted.calls.uploads, counted.calls.creates], [12, 2]);
});

test('[EV04.files EV19.files] local supporting preparation: mutable selections are owned and same-ID equality is byte exact', async (t) => {
  const held = gate();
  const counted = fileCalls();
  let pause = true;
  let actorReads = 0;
  const f = await fixture(t, (source) => ({
    ...counted.wrap(source),
    async actors() { actorReads++; return source.actors(); },
    async me() { const value = await source.me(); return pause ? held.hold(value) : value; },
  }));
  const mutable = Uint8Array.of(8, 1, 3, 4);
  const first = { data: mutable.subarray(1, 3), name: 'run/one.txt' };
  for (const field of ['buffer', 'byteOffset', 'byteLength']) Object.defineProperty(first.data, field, {
    get() { assert.fail(`producer view's public ${field} was read`); },
  });
  const pooled = Buffer.from([8, 5, 7, 9]).subarray(1, 3);
  const resizable = new ArrayBuffer(65_540, { maxByteLength: 65_542 });
  const last = new Uint8Array(resizable, 1, 65_538).fill(12);
  const raw = [first, {
    get name() {
      mutable.fill(9);
      raw.push(tiny('not admitted'));
      return 'two.txt';
    },
    data: pooled,
  }, { name: 'last.bin', data: last }];
  Object.defineProperty(raw, Symbol.iterator, { value: () => assert.fail('producer iterator used') });
  const withFiles = (files: unknown) => ({ ...create, text: 'Ask @build-reviewer', files: f.requests.captureFiles(files) });
  await f.sdk.as('build-reviewer').tasks.create('deps', 'Review fixture');
  const input = withFiles(raw);
  resizable.resize(1);
  const prepared = await held.during(f.requests.prepare(f.credential.create, input), () => {
    mutable.buffer.transfer();
    pooled.fill(0);
    first.name = 'changed.txt';
    raw.reverse();
    pause = false;
  });
  assert.equal(prepared.kind, 'prepared');
  const submit = (payload: unknown) => f.requests.submit(f.credential.create, prepared.submissionId, payload);
  const one = { name: 'run/one.txt', data: Uint8Array.of(1, 3) };
  const two = { name: 'two.txt', data: Uint8Array.of(5, 7) };
  const three = { name: 'last.bin', data: new Uint8Array(65_538).fill(12) };
  const files = [one, two, three];
  const retained = await assertFileResult(prepared, { kind: 'prepared', submissionId: prepared.submissionId,
    messageState: 'not-invoked', fileEffects: fileEffects([], 'not-invoked', 'not-invoked', 'not-invoked') }, input, files);
  assert.ok(Object.isFrozen(retained) && Object.isFrozen(retained.files) && Object.isFrozen(retained.files![0]));
  const display = retained.files![0]!.data;
  Object.defineProperty(display, 'type', { value: 'text/plain' });
  assert.equal(retained.files![0]!.data.type, '');
  const match = withFiles([{ ...one, dataMime: '' }, two, three]);
  const otherId = await prepare(f.requests, f.credential.create, match);
  assert.deepEqual(await f.requests.submit(f.credential.create, otherId, retained), { kind: 'changed' });
  assert.deepEqual(await f.requests.prepare(f.credential.create, retained), { kind: 'invalid' });
  const dataBlock = { ...match, text: 'Before json#schema' };
  const unbound = await assertFileResult(await f.requests.prepare(f.credential.create, dataBlock), {
    kind: 'unsupported', reason: 'data-block', messageState: 'not-invoked',
    fileEffects: fileEffects([], 'not-invoked', 'not-invoked', 'not-invoked'),
  }, dataBlock, files);
  assert.deepEqual(await submit({ ...match, files: unbound.files }), { kind: 'changed' });
  const foreign = f.provision(f.source);
  const foreignCapture = foreign.captureFiles(files);
  const rawBlob = [{ name: one.name, data: new Blob([one.data]) }];
  for (const invalid of [rawBlob, files, [...retained.files!], {}, foreignCapture]) {
    assert.deepEqual(await f.requests.prepare(f.credential.create, { ...input, files: invalid }), { kind: 'invalid' });
    assert.deepEqual(await submit({ ...input, files: invalid }), { kind: 'changed' });
  }
  for (const index of [65_536, three.data.length - 1]) {
    const changed = three.data.slice();
    changed[index] = 11;
    assert.deepEqual(await submit(withFiles([one, two, { ...three, data: changed }])), { kind: 'changed' });
  }
  for (const variant of [withFiles([two, one, three]),
    withFiles([{ ...one, data: Uint8Array.of(1, 2) }, two, three]),
    withFiles([{ ...one, name: 'one.txt' }, two, three]), withFiles([{ ...one, type: '' }, two, three]),
    withFiles([{ ...one, type: 'text/plain' }, two, three]), withFiles([{ ...one, dataMime: 'text/plain' }, two, three]),
    { ...match, text: 'Different note' }, { ...match, noSync: false }, { ...match, spaceId: 'deps' },
  ]) assert.deepEqual(await submit(variant), { kind: 'changed' });
  const bobSession = await f.login(bob);
  assert.ok(bobSession);
  assert.deepEqual(await f.requests.submit((await f.credentials(bobSession.token)).create, prepared.submissionId, match), { kind: 'denied' });
  f.publish({ source: f.sdk.as('replacement') });
  assert.deepEqual(await submit(match), { kind: 'denied' });
  f.publish({});
  assert.deepEqual([counted.calls.uploads, counted.calls.creates], [0, 0]);
  const actorReadsBeforeSubmit = actorReads;
  const done = await submit(retained);
  assert.equal(done.kind, 'confirmed');
  const stored = (await f.sdk.thread(done.id)).message.attachments;
  for (const [slot, file] of stored.entries()) await downloaded(f.sdk, file, files[slot]!.data);
  assert.deepEqual(await submit(match), done);
  assert.equal(actorReads, actorReadsBeforeSubmit);
  assert.deepEqual(await submit({ ...match, files: stored }), { kind: 'changed' });
  assert.deepEqual(await f.requests.prepare(f.credential.create, { ...create, files: stored }), { kind: 'invalid' });
  assert.deepEqual(await foreign.submit(f.credential.create, prepared.submissionId, retained), { kind: 'indeterminate' });
  const other = await fixture(t);
  assert.deepEqual(await other.requests.submit(other.credential.create, prepared.submissionId, match), { kind: 'indeterminate' });
  assert.deepEqual([counted.calls.uploads, counted.calls.creates], [3, 1]);
});


test('[EV05.files EV19.files] local supporting preparation: a real lost second upload ACK is terminal, including busy duplicates', async (t) => {
  const held = gate();
  const counted = fileCalls();
  const f = await fixture(t, (source) => counted.wrap(source, { upload: (ack, slot) => slot === 1 ? held.hold(ack, true) : ack }));
  const files = initialFiles('first', 'second', 'third');
  const draft = { ...create, files: f.requests.captureFiles(files) };
  const id = await prepare(f.requests, f.credential.create, draft);
  const submit = () => f.requests.submit(f.credential.create, id, draft);
  const result = await held.during(submit(), async () => {
    const duplicate = await assertFileResult(await submit(), { kind: 'indeterminate', messageState: 'not-invoked',
      fileEffects: fileEffects(counted.uploads.slice(0, 1), 'invoked', 'not-invoked') }, draft, files);
    assert.deepEqual(await f.requests.prepare(f.credential.create, duplicate), { kind: 'invalid' });
    assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies], [2, 0, 0]);
  });
  const terminal = { kind: 'indeterminate', messageState: 'not-invoked',
    fileEffects: fileEffects(counted.uploads.slice(0, 1), 'uncertain', 'not-invoked') };
  const retained = await assertFileResult(result, terminal, draft, files);
  await assertFileResult(await f.requests.submit(f.credential.create, id, retained), terminal, draft, files);
  await assertFileResult(await submit(), terminal, draft, files);
  assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies], [2, 0, 0]);
  assert.deepEqual(counted.calls.lookups, []);
  for (const [slot, ack] of counted.uploads.entries()) await downloaded(f.sdk, ack, files[slot]!.data);
  assert.deepEqual((await f.sdk.threads({ channel: 'work' })).threads, []);
});

test('[EV04.files EV19.files] local supporting preparation: only exact safe ACKs advance an entered upload', async (t) => {
  for (const mode of ['valid', 'missing id', 'array', 'bad id', 'wrong size', 'invalid size', 'unsafe name',
    'wrong safe name', 'unsafe MIME', 'wrong safe MIME', 'duplicate id'] as const) await t.test(mode, async (t) => {
    const counted = fileCalls();
    const f = await fixture(t, (source) => counted.wrap(source, { upload(ack, slot) {
      if (!slot) return { ...ack, transportOnly: 'not part of an admitted descriptor' } as Attachment;
      switch (mode) {
        case 'valid': return ack;
        case 'missing id': return { ...ack, id: undefined } as unknown as Attachment;
        case 'array': return [] as unknown as Attachment;
        case 'bad id': return { ...ack, id: '42' };
        case 'wrong size': return { ...ack, size: ack.size + 1 };
        case 'invalid size': return { ...ack, size: NaN };
        case 'unsafe name': return { ...ack, name: 'reports/.note' };
        case 'wrong safe name': return { ...ack, name: 'unrelated.txt' };
        case 'unsafe MIME': return { ...ack, type: 'TEXT/PLAIN; charset=utf-8' };
        case 'wrong safe MIME': return { ...ack, type: 'application/json' };
        case 'duplicate id': return { ...ack, id: counted.uploads[0]!.id };
      }
    } }));
    const files = initialFiles('first', 'second', 'third');
    const draft = { ...create, files: f.requests.captureFiles(files) };
    const id = await prepare(f.requests, f.credential.create, draft);
    const submit = () => f.requests.submit(f.credential.create, id, draft);
    const outcome = await submit();
    if (mode === 'valid') {
      assert.equal(outcome.kind, 'confirmed');
      const observed = (await f.sdk.thread(outcome.id)).message;
      assert.deepEqual(outcome.fileEffects, fileEffects(observed.attachments));
      assert.equal(counted.calls.creates, 1);
    } else {
      const terminal = { kind: 'indeterminate', messageState: 'not-invoked',
        fileEffects: fileEffects(counted.uploads.slice(0, 1), 'uncertain', 'not-invoked') };
      await assertFileResult(outcome, terminal, draft, files);
      await assertFileResult(await submit(), terminal, draft, files);
      assert.deepEqual([counted.calls.uploads, counted.calls.creates], [2, 0]);
      assert.deepEqual((await f.sdk.threads({ channel: 'work' })).threads, []);
    }
    for (const [slot, ack] of counted.uploads.entries()) await downloaded(f.sdk, ack, files[slot]!.data);
  });
});

test('[EV05.files EV10.files] local supporting preparation: recheck the reply root and each actual prerequisite space after known upload', async (t) => {
  for (const mode of ['same root', 'delete root', 'same prerequisite', 'cancel prerequisite', 'delete prerequisite', 'remove prerequisite read'] as const) {
    await t.test(mode, async (t) => {
      const held = gate();
      const counted = fileCalls();
      const f = await fixture(t, (source) => counted.wrap(source, { upload: (ack, slot) => slot ? ack : held.hold(ack) }));
      const reply = mode.endsWith('root');
      const { task: anchor } = await f.sdk.tasks.create(reply ? 'work' : 'deps', 'Actual target');
      const files = initialFiles('retained', 'later');
      const capture = f.requests.captureFiles(files);
      const draft = reply ? { operation: 'reply', spaceId: 'work', rootId: anchor.id, text: 'Additional note', files: capture } as const
        : { ...create, needs: [anchor.id], files: capture };
      const credential = f.credential[draft.operation];
      const id = await prepare(f.requests, credential, draft);
      const submit = () => f.requests.submit(credential, id, draft);
      const result = await held.during(submit(), async () => {
        if (mode.startsWith('delete')) await f.sdk.delete(anchor.id);
        if (mode.startsWith('cancel')) await f.sdk.tasks.cancel(anchor.id, 'No longer needed');
        if (mode === 'remove prerequisite read') f.publish({ rights: new Map([...rights].filter(([space]) => space !== 'deps')) });
      });
      if (mode.startsWith('same')) {
        assert.equal(result.kind, 'confirmed');
        assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies], [2, reply ? 0 : 1, reply ? 1 : 0]);
        assert.deepEqual(counted.calls.pages.slice(0, 3).map(([id]) => id), Array(3).fill(anchor.id));
        return;
      }
      const retained = { kind: 'no-write', messageState: 'not-invoked', fileEffects: fileEffects(counted.uploads, 'not-invoked') };
      if (mode === 'remove prerequisite read') assert.deepEqual(result, { kind: 'denied' });
      else await assertFileResult(result, retained, draft, files);
      await assertFileResult(await submit(), retained, draft, files);
      await assertFileResult(await submit(), retained, draft, files);
      assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies], [1, 0, 0]);
      await downloaded(f.sdk, counted.uploads[0]!, files[0]!.data);
    });
  }
});

test('[EV10.files] prerequisite preflight keeps its observed target across live authorization', async (t) => {
  const held = gate();
  const counted = fileCalls();
  let backing: MessageView | undefined;
  const f = await fixture(t, (source) => counted.wrap(source, { detail(page, [id]) {
    if (id === firstId && counted.calls.uploads === 1 && !backing) {
      backing = page.message;
      holdSessionLookup(f.hooks, () => held.hold(undefined));
    }
    return page;
  } }));
  const { task: { id: firstId } } = await f.sdk.tasks.create('deps', 'First prerequisite');
  const { task: second } = await f.sdk.tasks.create('deps', 'Second prerequisite');
  const files = initialFiles('retained', 'later');
  const draft = { ...create, needs: [firstId, second.id], files: f.requests.captureFiles(files) };
  const credential = f.credential.create;
  const id = await prepare(f.requests, credential, draft);
  const result = await held.during(f.requests.submit(credential, id, draft), async () => {
    assert.ok(backing);
    assert.equal(backing.channel, 'deps');
    assert.deepEqual(counted.calls.pages.map(([id]) => id), [firstId, second.id, firstId]);
    // Make the old response unusable without introducing a newly authorized target.
    backing.channel = 'outside-desk';
    backing.deleted = true;
    await f.sdk.tasks.cancel(second.id, 'No longer needed');
  });
  await assertFileResult(result, {
    kind: 'no-write', messageState: 'not-invoked', fileEffects: fileEffects(counted.uploads, 'not-invoked'),
  }, draft, files);
  // The first observation still passes; the next live target stops all further effects.
  assert.deepEqual(counted.calls.pages.map(([id]) => id), [firstId, second.id, firstId, second.id]);
  assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies], [1, 0, 0]);
  await downloaded(f.sdk, counted.uploads[0]!, files[0]!.data);
});

test('[EV04.files EV05.files] local supporting preparation: lost message ACK reconciles only original ID and complete exact detail', async (t) => {
  for (const operation of operations) await t.test(operation, async (t) => {
    const counted = fileCalls();
    const held = gate();
    let nextDetail: 'hold' | 'transient' | 'omit' | undefined;
    let previous = '';
    const f = await fixture(t, (source) => counted.wrap(source, { message: lostAck, detail(page, [, range]) {
      if ((counted.calls.creates || counted.calls.replies) && (operation === 'create' || range?.after === previous)) {
        if (nextDetail === 'hold') return held.hold(page);
        if (nextDetail === 'transient') throw boardRefusal(503, 'unavailable');
        if (nextDetail === 'omit') return operation === 'reply' ? { ...page, replies: [] } : { ...page, message: { ...page.message, deleted: true } };
      }
      return page;
    } }));
    const root = operation === 'reply' ? (await f.sdk.tasks.create('work', 'Owner root')).task : undefined;
    if (root) for (let i = 0; i < 32; i++) previous = (await f.sdk.reply(root.id, 'Earlier ordinary reply ' + i)).id;
    const files = initialFiles('one', 'two');
    const capture = f.requests.captureFiles(files);
    const draft = root ? { operation, spaceId: 'work', rootId: root.id, text: 'Bound reply', files: capture } as const
      : { ...create, files: capture, needs: [] };
    const credential = f.credential[operation];
    const id = await prepare(f.requests, credential, draft);
    const submit = () => f.requests.submit(credential, id, draft);
    const first = await submit();
    const retained = { kind: 'indeterminate', messageState: 'uncertain', fileEffects: fileEffects(counted.uploads) };
    await assertFileResult(first, retained, draft, files);
    assert.deepEqual(counted.calls.lookups, []);
    const writer = f.sdk.as('desk-local');
    const landed = await writer.posted(id);
    const page = await f.sdk.thread(root?.id ?? landed.id, root ? { after: previous, limit: 32 } : { limit: 1 });
    const exact = root ? page.replies[0]! : page.message;
    assert.equal(exact.id, landed.id);
    assert.deepEqual(exact.attachments, counted.uploads);
    for (const [slot, ack] of exact.attachments.entries()) await downloaded(f.sdk, ack, files[slot]!.data);
    nextDetail = 'hold';
    const confirmedResult = { ...confirmed(exact), messageState: 'confirmed', fileEffects: fileEffects(exact.attachments) };
    assert.deepEqual(await held.during(submit(), () => {
      assert.deepEqual(counted.calls.lookups, [id]);
      if (root) assert.deepEqual(counted.calls.pages.slice(-2), [[root.id, { after: root.id, limit: 32 }], [root.id, { after: previous, limit: 32 }]]);
    }), confirmedResult);
    nextDetail = 'transient';
    await assertFileResult(await submit(), retained, draft, files);
    nextDetail = undefined;
    assert.deepEqual(await submit(), confirmedResult);
    nextDetail = 'omit';
    const contradiction = { ...retained, messageState: 'contradicted' };
    await assertFileResult(await submit(), contradiction, draft, files);
    nextDetail = undefined;
    await assertFileResult(await submit(), contradiction, draft, files);
    assert.deepEqual(counted.calls.lookups, [id, id, id, id]);
    assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies], [2, root ? 0 : 1, root ? 1 : 0]);
  });
});

test('[EV04.files EV05.files] local supporting preparation: substituted receipt attachment lists never confirm', async (t) => {
  for (const mode of ['text-only extra', 'missing', 'extra', 'duplicate', 'reorder', 'substitute', 'stored name', 'stored MIME', 'stored size'] as const) {
    await t.test(mode, async (t) => {
      const counted = fileCalls();
      let substitute = true;
      let writerReads = 0;
      const f = await fixture(t, (source) => ({
        ...counted.wrap(source, { detail(page) {
          if (!substitute) return page;
          const [a, b] = page.message.attachments;
          const attachments = mode === 'text-only extra' ? [other] : mode === 'missing' ? [a]
            : mode === 'extra' ? [a, b, other] : mode === 'duplicate' ? [a, a] : mode === 'reorder' ? [b, a]
              : mode === 'substitute' ? [a, other] : mode === 'stored name' ? [{ ...a, name: 'folder/' + a!.name }, b]
                : mode === 'stored MIME' ? [{ ...a, type: a!.type.toUpperCase() }, b] : [{ ...a, size: a!.size + 1 }, b];
          return { ...page, message: { ...page.message, attachments: attachments as Attachment[] } };
        } }),
        async me() { writerReads++; return source.me(); },
      }));
      const other = await f.sdk.upload({ data: new Blob(['independent legitimate file']), name: 'extra.txt' });
      const files = mode === 'text-only extra' ? [] : initialFiles('one', 'two');
      const draft = { ...create, files: f.requests.captureFiles(files), needs: [], noSync: true };
      const id = await prepare(f.requests, f.credential.create, draft);
      const submit = () => f.requests.submit(f.credential.create, id, draft);
      const result = await submit();
      const terminal = { kind: 'indeterminate', messageState: 'contradicted', fileEffects: fileEffects(counted.uploads) };
      const check = async (result: object) => {
        if (files.length) await assertFileResult(result, terminal, draft, files);
        else assert.deepEqual(result, { kind: 'indeterminate', draft: { ...create, needs: [], noSync: true } });
      };
      await check(result);
      substitute = false;
      const before = writerReads;
      await check(await submit());
      if (!files.length) assert.equal(writerReads, before);
      assert.deepEqual(counted.calls.lookups, [id]);
      assert.equal(counted.calls.creates, 1);
      const actual = (await f.sdk.as('desk-local').posted(id)).attachments;
      assert.deepEqual(actual, counted.uploads);
      for (const [slot, ack] of actual.entries()) await downloaded(f.sdk, ack, files[slot]!.data);
    });
  }
});


test('[EV05.files EV10.files] local supporting preparation: original session gates fulfilled and rejected SDK work', async (t) => {
  for (const stage of ['prepare', 'upload', 'receipt page one', 'receipt page two'] as const) {
    for (const loss of ['unchanged', 'expire', 'revoke'] as const) {
      for (const rejected of [false, true]) await t.test([stage, loss, rejected ? 'rejection' : 'fulfillment'].join(' / '), async (t) => {
        const held = gate();
        const counted = fileCalls();
        let pause = true;
        let actorReads = 0;
        let rootId = '';
        let previous = '';
        const f = await fixture(t, (source) => ({
          ...counted.wrap(source, {
            upload: (ack, slot) => pause && stage === 'upload' && !slot ? held.hold(ack, rejected) : ack,
            detail(page, [, range]) {
              const cursor = stage === 'receipt page one' ? rootId : stage === 'receipt page two' ? previous : undefined;
              return pause && cursor && cursor === range?.after ? held.hold(page, rejected) : page;
            },
          }),
          async actors() {
            actorReads++;
            const value = await source.actors();
            return pause && stage === 'prepare' ? held.hold(value, rejected) : value;
          },
        }));
        const { task: root } = await f.sdk.tasks.create('work', 'Owned root');
        rootId = root.id;
        if (stage.startsWith('receipt')) {
          for (let i = 0; i < 32; i++) previous = (await f.sdk.reply(root.id, 'Prior note ' + i)).id;
        }
        const files = initialFiles('selection-1', 'selection-2');
        const draft = { operation: 'reply', rootId, spaceId: 'work', text: stage === 'prepare' ? 'Ask @missing' : 'Keep this',
          files: f.requests.captureFiles(files) } as const;
        const credential = { ...f.credential.reply };
        const id = stage === 'prepare' ? undefined : await prepare(f.requests, credential, draft);
        const pending: Promise<{ kind: string }> = id ? f.requests.submit(credential, id, draft) : f.requests.prepare(credential, draft);
        const result = await held.during(pending, async () => {
          if (loss === 'expire') f.expire();
          if (loss === 'revoke') {
            await f.auth.revokeSession(f.session.token);
            // A newly valid same-subject credential must not replace the invocation's original credential.
            const replacement = await f.login();
            assert.ok(replacement);
            Object.assign(credential, (await f.credentials(replacement.token)).reply);
          }
        });
        pause = false;
        if (loss !== 'unchanged') assert.deepEqual(result, { kind: 'denied' });
        else if (stage === 'prepare' && !rejected) {
          await assertFileResult(result, { kind: 'unsupported', reason: 'unfrozen-mentions',
            messageState: 'not-invoked', fileEffects: fileEffects([], 'not-invoked', 'not-invoked') }, draft, files);
        } else if (rejected) assert.equal(result.kind, 'indeterminate');
        else assert.equal(result.kind, 'confirmed');
        const stoppedAtUpload = stage === 'upload' && (rejected || loss !== 'unchanged');
        const expected = stage === 'prepare' ? [0, 0] : stoppedAtUpload ? [1, 0] : [2, 1];
        assert.deepEqual([counted.calls.uploads, counted.calls.replies], expected);
        assert.equal(actorReads, stage === 'prepare' ? 1 : 0);
        if (stage === 'receipt page one' && (rejected || loss !== 'unchanged')) {
          assert.deepEqual(counted.calls.pages.filter(([, range]) => range?.after !== undefined), [[rootId, { after: rootId, limit: 32 }]]);
        }
        if (expected[1]) {
          const landed = await f.sdk.as('desk-local').posted(id!);
          assert.deepEqual(landed.attachments, counted.uploads);
        }
        for (const [slot, ack] of counted.uploads.entries()) await downloaded(f.sdk, ack, files[slot]!.data);
        if (id && loss === 'revoke') {
          const resumed = await f.requests.submit(credential, id, draft);
          if (stage === 'upload' && rejected) {
            await assertFileResult(resumed, { kind: 'indeterminate', messageState: 'not-invoked',
              fileEffects: fileEffects([], 'uncertain', 'not-invoked') }, draft, files);
            assert.deepEqual([counted.calls.uploads, counted.calls.replies], [1, 0]);
          } else {
            assert.equal(resumed.kind, 'confirmed');
            assert.deepEqual([counted.calls.uploads, counted.calls.replies], [2, 1]);
          }
        }
      });
    }
  }
});

test('[EV04.files EV05.files EV10.files] local supporting preparation: last writer read cannot authorize dispatch after a local change', async (t) => {
  for (const change of ['unchanged', 'team', 'publication', 'roster', 'audience', 'read', 'create', 'reply',
    'installation', 'source', 'unavailable', 'writer', 'session'] as const) await t.test(change, async (t) => {
    const held = gate();
    const counted = fileCalls();
    let pause = false;
    const f = await fixture(t, (source) => ({
      ...counted.wrap(source),
      async me() {
        const writer = await source.me();
        if (!pause) return writer;
        await held.hold(writer);
        return change === 'writer' ? { ...writer, profile: 'another-profile' } : writer;
      },
    }));
    const root = change === 'reply' ? (await f.sdk.tasks.create('work', 'Reply target')).task : undefined;
    const files = initialFiles('one');
    const capture = f.requests.captureFiles(files);
    const draft = root ? { operation: 'reply', rootId: root.id, spaceId: 'work', text: 'Reply body', files: capture } as const
      : { ...create, files: capture };
    const credential = f.credential[draft.operation];
    const id = await prepare(f.requests, credential, draft);
    pause = true;
    const result = await held.during(f.requests.submit(credential, id, draft), async () => {
      pause = false;
      switch (change) {
        case 'team': f.setTeamMember(false); break;
        case 'publication': f.publish({}); break;
        case 'roster': f.publish({ config: { ...config, roster: config.roster.filter(({ identity }) => identity !== ada) } }); break;
        case 'audience': f.publish({ config: { ...config, spaces: config.spaces.map((space) => ({ ...space, audience: [bob] })) } }); break;
        case 'read': case 'create': case 'reply': {
          const updated = new Map(rights);
          const work = updated.get('work')!;
          updated.set('work', { ...work, actions: work.actions.filter((action) => action !== change) });
          f.publish({ rights: updated });
          break;
        }
        case 'installation': f.publish({ config: { ...config, installationId: 'different' } }); break;
        case 'source': f.publish({ source: f.sdk.as('another-source') }); break;
        case 'unavailable': f.publish(); break;
        case 'session': await f.auth.revokeSession(f.session.token); break;
      }
    });
    if (change === 'unchanged') assert.equal(result.kind, 'confirmed');
    else assert.deepEqual(result, { kind: change === 'writer' || change === 'unavailable' ? 'indeterminate' : 'denied' });
    assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies], change === 'unchanged' ? [1, 1, 0] : [0, 0, 0]);
  });
});

test('[EV04.files EV05.files EV10.files] local supporting preparation: even immediate or terminal results use a last credential gate', async (t) => {
  for (const state of ['invalid', 'unsupported', 'inline-limit', 'changed', 'no-write', 'terminal', 'busy'] as const) {
    for (const loss of [false, true]) await t.test(state + (loss ? ' / revoked' : ' / unchanged'), async (t) => {
      const upload = gate();
      const final = gate();
      const counted = fileCalls();
      let armWriter = false;
      const f = await fixture(t, (source) => {
        const countedSource = counted.wrap(source, { upload: (ack) => state === 'terminal' ? lostAck() : state === 'busy' ? upload.hold(ack) : ack });
        return {
          ...countedSource,
          async me() {
            const writer = await countedSource.me();
            if (armWriter) {
              armWriter = false;
              holdSessionLookup(f.hooks, () => final.hold(undefined));
            }
            return writer;
          },
        };
      });
      const files = initialFiles('retained');
      const draft = { ...create, files: f.requests.captureFiles(files), needs: state === 'no-write' ? [absentId] : [], noSync: true };
      const credential = f.credential.create;
      const id = await prepare(f.requests, credential, draft);
      const submit = () => f.requests.submit(credential, id, draft);
      const unsupported = { ...draft, text: 'Before json#schema' };
      const inlineLimit = state === 'inline-limit'
        ? { ...draft, files: f.requests.captureFiles([{ ...tiny(), data: new Uint8Array(4_194_305) }]) } : undefined;
      if (state === 'no-write' || state === 'terminal') {
        const initial = await submit();
        assert.equal(initial.kind, state === 'no-write' ? 'no-write' : 'indeterminate');
      }
      async function exercise() {
        if (state === 'invalid' || state === 'unsupported' || state === 'inline-limit' || state === 'changed') {
          // These branches do no SDK work. Arm before the next real lookup once the admission lookup has run.
          f.hooks.after = (op) => {
            if (op !== 'read') return;
            delete f.hooks.after;
            holdSessionLookup(f.hooks, () => final.hold(undefined));
          };
        } else {
          armWriter = true;
        }
        const pending: Promise<object> = state === 'invalid' ? f.requests.prepare(credential, { ...draft, text: '' })
          : inlineLimit ? f.requests.prepare(credential, inlineLimit)
            : state === 'unsupported' ? f.requests.prepare(credential, unsupported)
              : state === 'changed' ? f.requests.submit(credential, id, { ...draft, text: 'A different request' }) : submit();
        const result = await final.during(pending, async () => {
          if (loss) await f.auth.revokeSession(f.session.token);
        });
        if (loss) assert.deepEqual(result, { kind: 'denied' });
        else if (state === 'invalid' || state === 'changed') assert.deepEqual(result, { kind: state });
        else if (state === 'inline-limit') assert.deepEqual(result, {
          kind: 'unsupported', reason: 'local-inline-limit', messageState: 'not-invoked', fileEffects: fileEffects([], 'not-invoked'),
        });
        else await assertFileResult(result, {
          kind: state === 'no-write' || state === 'unsupported' ? state : 'indeterminate',
          ...(state === 'unsupported' ? { reason: 'data-block' } : {}),
          messageState: 'not-invoked',
          fileEffects: fileEffects([], state === 'busy' ? 'invoked' : state === 'terminal' ? 'uncertain' : 'not-invoked'),
        }, state === 'unsupported' ? unsupported : draft, files);
      }
      if (state === 'busy') {
        const main = await upload.during(submit(), exercise);
        assert.equal(main.kind, loss ? 'denied' : 'confirmed');
        assert.deepEqual([counted.calls.uploads, counted.calls.creates], [1, loss ? 0 : 1]);
      } else {
        const before = structuredClone(counted.calls);
        await exercise();
        const closingWriterReads = state === 'no-write' || state === 'terminal' ? 1 : 0;
        assert.deepEqual(counted.calls, { ...before, me: before.me + closingWriterReads });
      }
    });
  }
});

test('[EV05.files EV10.files] local supporting preparation: retained data requires a current fixed writer', async (t) => {
  for (const state of ['busy', 'no-write', 'stopped', 'contradicted', 'uncertain', 'confirmed'] as const) {
    for (const fault of ['unchanged', 'actor', 'principal', 'profile', 'capabilities', 'rejected', 'malformed'] as const) {
      await t.test(`${state} / ${fault}`, async (t) => {
        const held = gate();
        const counted = fileCalls();
        let faultActive = false;
        let closeAfterLookup = 0;
        let rejectPosted = state === 'uncertain';
        let omitReceipt = state === 'contradicted';
        let cancelTarget: (() => Promise<unknown>) | undefined;
        const f = await fixture(t, (source) => ({
          ...counted.wrap(source, {
            async upload(ack) {
              if (state === 'no-write') await cancelTarget!();
              if (state === 'stopped') lostAck();
              return state === 'busy' ? held.hold(ack) : ack;
            },
            posted(message) {
              if (rejectPosted) throw boardRefusal(404, 'post_not_found');
              return message;
            },
            detail(page) {
              return omitReceipt && counted.calls.creates ? { ...page, message: { ...page.message, deleted: true } } : page;
            },
          }),
          async me() {
            const writer = await source.me();
            if (!faultActive || counted.calls.lookups.length < closeAfterLookup) return writer;
            faultActive = false;
            switch (fault) {
              case 'unchanged': return writer;
              case 'actor': return { ...writer, actor: 'board:client:replacement' };
              case 'principal': return { ...writer, principal: 'board:client:replacement' };
              case 'profile': return { ...writer, profile: 'replacement' };
              case 'capabilities': return { ...writer, can: { '*': ['read'] as const } };
              case 'malformed': return { ...writer, principal: '', actor: 'board:client:replacement' };
              case 'rejected': throw boardRefusal(503, 'unavailable');
            }
          },
        }));
        const files = initialFiles('owned');
        const need = state === 'no-write' ? (await f.sdk.tasks.create('deps', 'Live prerequisite')).task.id : undefined;
        if (need) cancelTarget = () => f.sdk.tasks.cancel(need, 'no longer needed');
        const draft = { ...create, needs: need ? [need] : [], files: f.requests.captureFiles(files) };
        const id = await prepare(f.requests, f.credential.create, draft);
        const submit = () => f.requests.submit(f.credential.create, id, draft);
        const mismatch = fault === 'actor' || fault === 'principal' || fault === 'profile' || fault === 'capabilities';
        const hidden = { kind: 'indeterminate' };
        const expected = () => ({
          kind: state === 'no-write' ? 'no-write' : 'indeterminate',
          messageState: state === 'contradicted' ? 'contradicted' : state === 'uncertain' ? 'uncertain' : 'not-invoked',
          fileEffects: state === 'busy' ? fileEffects([], 'invoked')
            : state === 'stopped' ? fileEffects([], 'uncertain') : fileEffects(counted.uploads),
        });
        const readConfirmed = async () => {
          const landed = await f.sdk.as('desk-local').posted(id);
          const { message } = await f.sdk.thread(landed.id);
          return { ...confirmed(message), messageState: 'confirmed', fileEffects: fileEffects(message.attachments) };
        };
        if (state === 'busy') {
          const owner = await held.during(submit(), async () => {
            faultActive = true;
            const duplicate = await submit();
            if (fault === 'unchanged') await assertFileResult(duplicate, expected(), draft, files);
            else assert.deepEqual(duplicate, hidden);
            assert.equal(faultActive, false);
            const restored = await submit();
            if (mismatch) assert.deepEqual(restored, hidden);
            else await assertFileResult(restored, expected(), draft, files);
            assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.lookups.length], [1, 0, 0]);
          });
          assert.deepEqual(owner, mismatch ? hidden : await readConfirmed());
        } else {
          const initial = await submit();
          if (state === 'confirmed') assert.deepEqual(initial, await readConfirmed());
          else await assertFileResult(initial, expected(), draft, files);
          const before = counted.calls.lookups.length;
          const readBack = state === 'confirmed' || state === 'uncertain';
          closeAfterLookup = before + Number(readBack);
          faultActive = true;
          const observed = await submit();
          if (fault !== 'unchanged') assert.deepEqual(observed, hidden);
          else if (state === 'confirmed') assert.deepEqual(observed, await readConfirmed());
          else await assertFileResult(observed, expected(), draft, files);
          assert.equal(faultActive, false);
          rejectPosted = false;
          omitReceipt = false;
          const restored = await submit();
          if (mismatch) assert.deepEqual(restored, hidden);
          else if (readBack) assert.deepEqual(restored, await readConfirmed());
          else await assertFileResult(restored, expected(), draft, files);
          assert.deepEqual(counted.calls.lookups, Array<string>(before + Number(readBack) * (mismatch ? 1 : 2)).fill(id));
        }
        const sent = state === 'busy' ? !mismatch : state !== 'stopped' && state !== 'no-write';
        assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.replies], [1, Number(sent), 0]);
        await downloaded(f.sdk, counted.uploads[0]!, files[0]!.data);
      });
    }
  }
});

test('[EV05.files EV10.files] local supporting preparation: closing writer settles before the last original-session lookup', async (t) => {
  for (const loss of ['unchanged', 'expired', 'revoked', 'team', 'installation', 'read', 'publication', 'source'] as const) {
    for (const rejected of [false, true]) await t.test(`${loss} / ${rejected ? 'rejected' : 'fulfilled'}`, async (t) => {
      const held = gate();
      const final = gate();
      const counted = fileCalls();
      let arm = false;
      let receipt: MessageView | undefined;
      const f = await fixture(t, (source) => ({
        ...counted.wrap(source, { detail(page) {
          receipt = { ...page.message, labels: { ...page.message.labels, review: 'admitted' } };
          return { ...page, message: receipt };
        } }),
        async me() {
          const writer = await source.me();
          if (!arm || !receipt) return writer;
          arm = false;
          try {
            return await held.hold(writer, rejected);
          } finally {
            holdSessionLookup(f.hooks, () => final.hold(undefined));
          }
        },
      }));
      const files = initialFiles('owned');
      const draft = { ...create, files: f.requests.captureFiles(files) };
      const credential = { ...f.credential.create };
      const id = await prepare(f.requests, credential, draft);
      const submit = () => f.requests.submit(credential, id, draft);
      const observed = await submit();
      assert.equal(observed.kind, 'confirmed');
      assert.equal(observed.technical.labels.review, 'admitted');
      receipt = undefined;
      arm = true;
      const pending = submit();
      const atLookup = final.during(pending, async () => {
        switch (loss) {
          case 'expired': f.expire(); break;
          case 'revoked': {
            await f.auth.revokeSession(f.session.token);
            const replacement = await f.login();
            assert.ok(replacement);
            Object.assign(credential, (await f.credentials(replacement.token)).create);
            break;
          }
        }
      });
      const [result] = await Promise.all([held.during(pending, () => {
        assert.ok(receipt);
        receipt.id = absentId;
        receipt.labels.review = 'mutated after admission';
        receipt.labels.injected = 'not admitted';
        switch (loss) {
          case 'team': f.setTeamMember(false); break;
          case 'installation': f.publish({ config: { ...config, installationId: 'replacement' } }); break;
          case 'read': f.publish({ rights: new Map([['work', { ...rights.get('work')!, actions: ['create'] }]]) }); break;
          case 'publication': f.publish({}); break;
          case 'source': f.publish({ source: f.sdk.as('replacement') }); break;
        }
      }), atLookup]);
      assert.deepEqual(result, loss !== 'unchanged' ? { kind: 'denied' } : rejected ? { kind: 'indeterminate' } : observed);
      assert.deepEqual(counted.calls.lookups, [id, id]);
      assert.deepEqual([counted.calls.uploads, counted.calls.creates], [1, 1]);
    });
  }
});

test('[EV05.files EV10.files] local supporting preparation: busy invalidation survives the owner’s last dispatch lookup', async (t) => {
  for (const next of ['upload', 'send']) for (const mismatch of [false, true]) {
    await t.test(`${next} / ${mismatch ? 'mismatch' : 'unchanged'}`, async (t) => {
      const final = gate();
      const counted = fileCalls();
      let arm = false;
      let different = false;
      const f = await fixture(t, (source) => ({
        ...counted.wrap(source, { upload(ack, slot) { if (!slot) arm = true; return ack; } }),
        async me() {
          const writer = await source.me();
          if (arm) {
            arm = false;
            holdSessionLookup(f.hooks, () => final.hold(undefined));
          }
          return different ? { ...writer, profile: 'replacement' } : writer;
        },
      }));
      const files = next === 'upload' ? initialFiles('first', 'second') : initialFiles('first');
      const draft = { ...create, files: f.requests.captureFiles(files) };
      const credential = f.credential.create;
      const id = await prepare(f.requests, credential, draft);
      const submit = () => f.requests.submit(credential, id, draft);
      const result = await final.during(submit(), async () => {
        different = mismatch;
        const duplicate = await submit();
        different = false;
        const restored = await submit();
        if (mismatch) {
          assert.deepEqual(duplicate, { kind: 'indeterminate' });
          assert.deepEqual(restored, { kind: 'indeterminate' });
        } else {
          const observed = { kind: 'indeterminate', messageState: 'not-invoked',
            fileEffects: fileEffects(counted.uploads, ...(next === 'upload' ? ['not-invoked'] as const : [])) };
          await assertFileResult(duplicate, observed, draft, files);
          await assertFileResult(restored, observed, draft, files);
        }
        assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.lookups.length], [1, 0, 0]);
      });
      if (mismatch) {
        assert.deepEqual(result, { kind: 'indeterminate' });
        assert.deepEqual(await submit(), result);
      } else assert.equal(result.kind, 'confirmed');
      assert.deepEqual([counted.calls.uploads, counted.calls.creates], mismatch ? [1, 0] : [files.length, 1]);
    });
  }
});

test('[EV05.files EV10.files] local supporting preparation: late upload and target effects do not clear invalidation', async (t) => {
  for (const stage of ['upload fulfillment', 'upload rejection', 'target stop'] as const) await t.test(stage, async (t) => {
    const held = gate();
    const counted = fileCalls();
    let different = false;
    let stopTarget: (() => Promise<unknown>) | undefined;
    const f = await fixture(t, (source) => ({
      ...counted.wrap(source, {
        async upload(ack, slot) {
          if (slot) return ack;
          if (stopTarget) { await stopTarget(); return ack; }
          return held.hold(ack, stage === 'upload rejection');
        },
        detail(page) { return stopTarget && counted.uploads.length ? held.hold(page) : page; },
      }),
      async me() {
        const writer = await source.me();
        return different ? { ...writer, profile: 'replacement' } : writer;
      },
    }));
    const need = stage === 'target stop' ? (await f.sdk.tasks.create('deps', 'Live prerequisite')).task.id : undefined;
    if (need) stopTarget = () => f.sdk.tasks.cancel(need, 'no longer needed');
    const files = initialFiles('first', 'second');
    const draft = { ...create, files: f.requests.captureFiles(files), needs: need ? [need] : [] };
    const id = await prepare(f.requests, f.credential.create, draft);
    const submit = () => f.requests.submit(f.credential.create, id, draft);
    const hidden = { kind: 'indeterminate' };
    const first = await held.during(submit(), async () => {
      different = true;
      assert.deepEqual(await submit(), hidden);
      different = false;
    });
    assert.deepEqual(first, hidden);
    assert.deepEqual(await submit(), hidden);
    assert.deepEqual([counted.calls.uploads, counted.calls.creates, counted.calls.lookups.length], [1, 0, 0]);
    await downloaded(f.sdk, counted.uploads[0]!, files[0]!.data);
  });
});

test('D20 reply seam binds the route before SDK work and reserves fresh receipts through settlement', async (t) => {
  let entered = Promise.withResolvers<void>();
  let release = Promise.withResolvers<void>();
  let holdReceipt: 'reject' | 'fulfill' | undefined = 'reject';
  const calls: string[] = [];
  const f = await fixture(t, (source) => ({
    ...source,
    async me() { calls.push('me'); return source.me(); },
    async reply(...args) {
      calls.push('reply');
      await source.reply(...args);
      throw new Error('lost real reply acknowledgment');
    },
    async posted(id) {
      calls.push('posted');
      const result = await source.posted(id);
      const outcome = holdReceipt;
      if (outcome) {
        entered.resolve();
        await release.promise;
        if (outcome === 'reject') throw new Error('lost real receipt response');
      }
      return result;
    },
    async thread(id, query) { calls.push(`thread:${query?.limit}`); return source.thread(id, query); },
  }));
  const { task: root } = await f.sdk.tasks.create('work', 'Root');
  const { task: other } = await f.sdk.tasks.create('work', 'Sibling');
  const target = { operation: 'reply', rootId: root.id, spaceId: 'work' } as const;
  const intent = { text: '  exact reply\nsecond line  ', noSync: true };
  let visibility = 0;
  const observe = () => { visibility++; return Promise.resolve('ready' as const); };
  const current = () => true;
  const { requests, credential } = f;
  const prepared = await requests.routePhase(credential.reply, target, { phase: 'prepare', intent }, current, observe);
  assert('result' in prepared && prepared.result.kind === 'prepared');
  const { submissionId } = prepared.result;
  const send = { phase: 'send', submissionId, intent } as const;
  const check = { phase: 'reconcile', submissionId } as const;
  const original = () => requests.routePhase(credential.reply, target, check, current, observe);
  assert.deepEqual(calls.splice(0), ['me']);
  for (const otherTarget of [{ ...target, rootId: other.id }, { ...target, spaceId: 'deps' }]) {
    assert.deepEqual(await requests.routePhase(credential.reply, otherTarget, send, current, observe), { kind: 'denied' });
    assert.deepEqual(await requests.routePhase(credential.reply, otherTarget, check, current, observe), { kind: 'denied' });
  }
  assert.equal(visibility, 1);
  const idle = await original();
  assert('result' in idle && idle.result.kind === 'idle-dispatchable' && idle.isCurrent());
  assert.deepEqual(calls, []);
  const dispatched = await requests.routePhase(credential.reply, target, send, current, observe);
  assert('result' in dispatched && dispatched.result.kind === 'unsettled');
  assert.equal(idle.isCurrent(), false);
  assert.deepEqual(calls.splice(0), ['thread:1', 'me', 'reply']);
  const repeated = await requests.routePhase(credential.reply, target, send, current, observe);
  assert('result' in repeated && repeated.result.kind === 'unsettled');
  assert.deepEqual(calls, []);
  const winner = original();
  try {
    await entered.promise;
    const busy = await original();
    assert('result' in busy && busy.result.kind === 'busy');
    assert.equal((await requests.submit(credential.reply, submissionId, { ...target, ...intent })).kind, 'indeterminate');
    assert.deepEqual(calls.splice(0), ['me', 'posted']);
    release.resolve();
    const unsettled = await winner;
    assert('result' in unsettled && unsettled.result.kind === 'unsettled');
    assert.equal(busy.isCurrent(), false);
  } finally { release.resolve(); await winner; }
  holdReceipt = undefined;
  const confirmed = await original();
  const [reply] = (await f.sdk.thread(root.id, { after: root.id })).replies;
  assert.deepEqual(reply && [reply.text, reply.noSync], [intent.text, intent.noSync]);
  assert('result' in confirmed);
  assert.deepEqual(confirmed.result, { kind: 'confirmed', submissionId, id: reply!.id });
  assert.deepEqual(calls.splice(0), ['me', 'posted', 'thread:32']);
  const checkedAgain = await original();
  assert('result' in checkedAgain && checkedAgain.result.kind === 'confirmed' && checkedAgain.isCurrent());
  assert.equal(confirmed.isCurrent(), false, 'a newer receipt reservation supersedes a confirmed candidate without a reader change');
  assert.deepEqual(calls.splice(0), ['me', 'posted', 'thread:32']);
  holdReceipt = 'fulfill';
  entered = Promise.withResolvers<void>();
  release = Promise.withResolvers<void>();
  const retiring = original();
  try {
    await entered.promise;
    requests.retire();
    assert.equal(checkedAgain.isCurrent(), false);
    assert.deepEqual(await original(), { kind: 'denied' });
    assert.deepEqual(calls, ['me', 'posted']);
    release.resolve();
    assert.deepEqual(await retiring, { kind: 'denied' });
    assert.deepEqual(calls, ['me', 'posted'], 'retirement prevents the next owned receipt acquisition');
  } finally { release.resolve(); await retiring; }
});

test('LC.create command seam freezes ordered needs and supersedes candidates on entry and receipt reservation', async (t) => {
  const entry = gate();
  const calls: string[] = [];
  let receipt = gate();
  let holdReceipt = false;
  const f = await fixture(t, (source) => ({
    ...source,
    tasks: { async create(channel, input) {
      calls.push('create');
      await source.tasks.create(channel, input);
      await entry.hold(undefined);
      throw new Error('lost create ACK after real entry');
    } },
    async thread(id, range) { calls.push(`thread:${id}:${range?.limit}`); return source.thread(id, range); },
    async posted(id) {
      calls.push(`posted:${id}`);
      const result = await source.posted(id);
      return holdReceipt ? receipt.hold(result) : result;
    },
  }));
  const seeds = await Promise.all([['work', 'A1'], ['deps', 'B1'], ['work', 'A2']].map(async ([space, text]) =>
    (await f.sdk.tasks.create(space!, text!)).task));
  const needs = seeds.map(({ id }) => id);
  const target = { operation: 'create', spaceId: 'work' } as const;
  const intent = { text: '  Exact draft 🙂\nNext line  ', noSync: false, needs: [...needs] };
  const observed: string[][] = [];
  // Keep route authority and ready visibility fixed across all command phases.
  const current = () => true;
  const observe: Parameters<typeof f.requests.routePhase>[4] = (_acquire, _caller, ids, bind) => {
    observed.push([...ids]);
    for (const { id, channel, thread } of seeds) if (ids.includes(id)) bind(id, { spaceId: channel, thread });
    return Promise.resolve('ready');
  };
  const prepared = await f.requests.routePhase(f.credential.create, target, { phase: 'prepare', intent }, current, observe);
  assert('result' in prepared && prepared.result.kind === 'prepared');
  const { submissionId } = prepared.result;
  const check = { phase: 'reconcile', submissionId } as const;
  intent.needs.reverse();
  assert.deepEqual(await f.requests.routePhase(f.credential.reply, { ...target, operation: 'reply', rootId: needs[0]! },
    check, current, observe), { kind: 'denied' });
  assert.deepEqual(await f.requests.routePhase(f.credential.create, { ...target, spaceId: 'deps' },
    check, current, observe), { kind: 'denied' });
  assert.deepEqual(observed, [needs]);
  const send = (input: typeof intent) =>
    f.requests.routePhase(f.credential.create, target, { phase: 'send', submissionId, intent: input }, current, observe);
  const changed = await send(intent);
  assert('result' in changed && changed.result.kind === 'changed');
  assert.deepEqual(observed, [needs, needs]);
  assert.deepEqual(calls, []);
  const reconcile = () => f.requests.routePhase(f.credential.create, target, check, current, observe);
  const idle = await reconcile();
  assert('result' in idle && idle.result.kind === 'idle-dispatchable' && idle.isCurrent());
  assert.deepEqual(calls, []);
  const entryCalls = [...needs.map((id) => `thread:${id}:1`), 'create'];
  const lost = await entry.during(send({ ...intent, needs }), () => {
    assert.equal(idle.isCurrent(), false, 'first create entry supersedes the idle candidate before acknowledgment');
    assert.deepEqual(calls, entryCalls);
  });
  assert('result' in lost && lost.result.kind === 'unsettled');
  assert.deepEqual(calls.splice(0), entryCalls);
  holdReceipt = true;
  const winner = reconcile();
  const confirmed = await receipt.during(winner, async () => {
    const busy = await reconcile();
    assert('result' in busy && busy.result.kind === 'busy');
    assert.deepEqual(calls, [`posted:${submissionId}`]);
  });
  assert('result' in confirmed && confirmed.result.kind === 'confirmed' && confirmed.isCurrent());
  const landed = await f.sdk.as('desk-local').posted(submissionId);
  const receiptCalls = [`posted:${submissionId}`, `thread:${landed.id}:1`];
  assert.deepEqual(calls.splice(0), receiptCalls);
  assert.deepEqual([landed.text, landed.noSync, landed.channel, landed.task?.needs, landed.task?.owner],
    [intent.text, false, 'work', needs, (await f.source.me()).actor]);
  assert.equal(confirmed.isCurrent(), true);
  receipt = gate();
  const checkedAgain = await receipt.during(reconcile(), () => {
    assert.equal(confirmed.isCurrent(), false, 'a later original-ID receipt reservation supersedes confirmation before settlement');
    assert.deepEqual(calls, [`posted:${submissionId}`]);
  });
  assert('result' in checkedAgain && checkedAgain.isCurrent());
  assert.deepEqual(checkedAgain.result, { kind: 'confirmed', submissionId, id: landed.id });
  assert.deepEqual(calls, receiptCalls);
});

test('LAF1/LAF5/LAF8 routed seam: exact original capture, slot currency under one reservation, and no direct borrower', async (t) => {
  const uploaded = Promise.withResolvers<void>(), acknowledge = Promise.withResolvers<void>();
  const secondTarget = Promise.withResolvers<void>(), leaveTarget = Promise.withResolvers<void>();
  let targetReads = 0;
  const uploads: number[] = [];
  const f = await fixture(t, (source) => ({
    ...source,
    async upload(input) {
      assert(input.data instanceof Blob);
      uploads.push(new Uint8Array(await input.data.arrayBuffer()).at(-1)!);
      const attachment = await source.upload(input);
      if (uploads.length === 1) { uploaded.resolve(); await acknowledge.promise; }
      return attachment;
    },
    async thread(id, range) {
      if (++targetReads === 2) { secondTarget.resolve(); await leaveTarget.promise; }
      return source.thread(id, range);
    },
  }));
  const { task: root } = await f.sdk.tasks.create('work', 'Framed original');
  const { requests, credential: { reply } } = f;
  const target = { operation: 'reply', spaceId: 'work', rootId: root.id } as const;
  const intent = { text: '  one original  ', noSync: true };
  const slots = [1, 2].map((last) => {
    const data = new Uint8Array(65_537);
    data[0] = 255;
    data[data.length - 1] = last;
    return { data, name: 'same.bin', dataMime: 'application/octet-stream', size: data.length };
  });
  const prepare = { phase: 'prepare', intent } as const;
  const ready = () => 'ready' as const;
  const observe = () => Promise.resolve(ready());
  const current = () => true;
  const open = (framed: boolean, selected = slots, reserve = false) => {
    const owned = requests.beginRoute(framed);
    assert(owned);
    if (framed) {
      assert(owned.takeLane());
      if (reserve) assert(owned.reserve(131_074));
      assert(owned.capture(selected));
    }
    return owned;
  };
  const preparing = open(true, slots, true);
  const prepared = await requests.routePhase(reply, target, prepare, current, observe, ready, preparing);
  assert('result' in prepared && prepared.result.kind === 'prepared' && await prepared.closeWriter?.());
  const { submissionId } = prepared.result;
  preparing.dispose();
  assert.equal(prepared.isCurrent(), false);
  const send = { phase: 'send', submissionId, intent } as const;
  const check = { phase: 'reconcile', submissionId } as const;
  const direct = () => requests.submit(reply, submissionId, { ...target, ...intent,
    files: requests.captureFiles(slots.map(({ name, dataMime, data }) => ({ name, dataMime, data }))) });
  assert.deepEqual(await direct(), { kind: 'indeterminate' });
  const changed = open(true, [...slots].reverse());
  try {
    const mismatch = await requests.routePhase(reply, target, send, current, observe, ready, changed);
    assert('result' in mismatch && mismatch.result.kind === 'changed');
    assert.deepEqual(mismatch.result.fileEffects, [{ slot: 0, state: 'not-invoked' }, { slot: 1, state: 'not-invoked' }]);
  } finally { changed.dispose(); }
  assert.deepEqual(uploads, []);

  const sending = open(true);
  const winner = requests.routePhase(reply, target, send, current, observe, ready, sending);
  const checking = open(false);
  try {
    await uploaded.promise;
    const busy = await requests.routePhase(reply, target, check, current, observe, ready, checking);
    assert('result' in busy && busy.result.kind === 'busy' && busy.isCurrent() && await busy.closeWriter?.());
    assert.equal(busy.result.fileEffects?.[0]?.state, 'invoked');
    assert.deepEqual(await direct(), { kind: 'indeterminate' });
    acknowledge.resolve();
    await secondTarget.promise;
    assert.equal(busy.isCurrent(), false, 'first slot alone changed while the same send still owns the reservation');
    assert.deepEqual(uploads, [1]);
    sending.stop();
    leaveTarget.resolve();
    assert.deepEqual(await winner, { kind: 'indeterminate' });
    assert.deepEqual(await direct(), { kind: 'indeterminate' });
  } finally {
    acknowledge.resolve();
    leaveTarget.resolve();
    await winner;
    sending.dispose();
    checking.dispose();
  }
  const remaining = open(false);
  try {
    const candidate = await requests.routePhase(reply, target, check, current, observe, ready, remaining);
    assert('result' in candidate && candidate.result.kind === 'remaining-dispatchable');
    assert.deepEqual(await direct(), { kind: 'indeterminate' });
    const joined = requests.retire();
    assert.equal(candidate.isCurrent(), false);
    remaining.dispose();
    await joined;
    assert.equal(await candidate.closeWriter?.(), false);
  } finally { remaining.dispose(); }
});
