import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presentConnectGuide, type ConnectGuideInput, type ConnectGuideView } from '../../src/domain/connect-guide.js';

type Rows = ConnectGuideInput['observations'];
type Row<K extends keyof Rows> = Rows[K][number];
const fields = ['creation', 'installation', 'attachment', 'membership'] as const;
type Field = (typeof fields)[number];
const scope = {
  tenantId: 'desk-tenant', deskInstallationId: 'desk-install', boardId: 'board-id', boardRevision: 'board-rev',
  spaceId: 'work/review', sourceId: 'registered-source', sourceClass: '本地观察', observationGeneration: 'observations-current',
};
const oldScope = { ...scope, observationGeneration: 'observations-previous' };
const candidateGeneration = 'candidates-current';
const mappingGeneration = 'mapping-current';
const checkTargetGeneration = 'setup-current';
const now = 100;
const creationSubject = { connectorId: 'connector', ownerProjectId: 'owner-project' };
const slackSubject = { slackInstallId: 'slack-install', workspaceId: 'workspace', appId: 'app' };
const installationSubject = { ...creationSubject, ...slackSubject };
const attachmentSubject = { ...installationSubject, projectId: 'attached-project', environmentId: 'environment' };
const membershipSubject = { ...slackSubject, channelId: 'mapped-channel' };
const mapped = { ...attachmentSubject, channelId: membershipSubject.channelId };
const first = { ...mapped, channelId: 'candidate-one' };
const second = { ...mapped, channelId: 'candidate-two' };
const present = { scope, status: 'present', validUntil: 140 } as const;
const creation = { ...present, subject: creationSubject, observedAt: 80 };
const installation = { ...present, subject: installationSubject, observedAt: 84 };
const attachment = { ...present, subject: attachmentSubject, observedAt: 88 };
const membership = { ...present, subject: membershipSubject, observedAt: 91 };
const missingApp = { ...membership, status: 'absent' } as const;
const checks = { creation, installation, attachment, membership };
const boundGrant = { target: mapped, checks: fields, incident: true, repair: true };
const setupGrant = { context: mapped, checkTargetGeneration, checks: fields, candidates: [first, second] };
const binding = {
  scope, subject: mapped, channelName: 'mapped-name', mappingGeneration, verified: true, observedAt: 79, validUntil: 150,
} satisfies Row<'binding'>;
const mention = {
  scope, subject: slackSubject, trust: 'vetted', handle: 'desk-helper_1', observedAt: 78, validUntil: 145,
} satisfies Row<'mention'>;
const candidateOne = {
  scope, subject: first, channelName: 'candidate-name-one', candidateGeneration, exists: true, eligible: true,
  suggested: true, observedAt: 76, validUntil: 142,
} satisfies Row<'candidate'>;
const candidateTwo = { ...candidateOne, subject: second, channelName: 'candidate-name-two' };
const mappedAudience = {
  scope, subject: { workspaceId: mapped.workspaceId, channelId: mapped.channelId },
  count: 701, visibility: 'public', shared: false, external: false, observedAt: 81, validUntil: 143,
} satisfies Row<'audience'>;
const firstAudience = {
  ...mappedAudience, subject: { workspaceId: first.workspaceId, channelId: first.channelId },
  count: 0, visibility: 'private', shared: true, external: true, observedAt: 83,
} satisfies Row<'audience'>;
const secondAudience = {
  ...mappedAudience, subject: { workspaceId: second.workspaceId, channelId: second.channelId }, count: 303, observedAt: 85,
};
const initial: ConnectGuideInput = {
  scope, now, candidateGeneration, mappingGeneration, admittedHistoryGenerations: [oldScope.observationGeneration],
  grants: { setup: setupGrant, bound: boundGrant, mappedAudience: [mapped] },
  observations: {
    creation: [creation], installation: [installation], attachment: [attachment], membership: [membership],
    binding: [binding], candidate: [candidateOne, candidateTwo], audience: [firstAudience, secondAudience, mappedAudience],
    mention: [mention], history: [],
  },
};

function project(rows: Partial<Rows> = {}, input: Partial<ConnectGuideInput> = {}) {
  return presentConnectGuide({ ...initial, ...input, observations: { ...initial.observations, ...rows } });
}

function expectOnlyChangedRow(field: Field, observations: Partial<Rows>, state: string, stage = 'A5') {
  const expected = project().setup;
  const view = project(observations);
  assert.ok(expected && view.setup && view.bound);
  assert.equal(view.setup.stage, stage);
  assert.deepEqual(view.setup.checks.filter(row => row.field !== field), expected.checks.filter(row => row.field !== field));
  assert.equal(view.setup.checks.find(row => row.field === field)?.state, state);
  assert.equal(view.bound.checks.find(row => row.field === field)?.state, state);
  assert.equal(view.setup.incident?.state, stage === 'A7' ? 'missing-app' : undefined);
  assert.equal(view.bound.incident?.state, stage === 'A7' ? 'missing-app' : undefined);
  assert.equal(view.bound.repair?.command, stage === 'A7' ? '/invite @desk-helper_1' : undefined);
}

test('P1: independently dated positives render the four ordered observations, not delivery or health', () => {
  const view = project();
  assert.deepEqual(view.setup && { ...view.setup, candidates: [] }, {
    spaceId: 'work/review', stage: 'A6', headline: '四项检查已观察到', candidates: [],
    checks: [
      ['creation', 'Connector 创建', 80], ['installation', 'Slack 工作区安装', 84],
      ['attachment', '项目与环境绑定', 88], ['membership', '应用在频道中', 91],
    ].map(([field, title, observedAt]) => ({ field, title, state: 'present', label: '已观察到', observation: { sourceClass: '本地观察', observedAt } })),
  });
  assert.deepEqual(view.bound, { spaceId: 'work/review', channelName: 'mapped-name', checks: view.setup?.checks });
  assert.doesNotMatch(JSON.stringify(view), /同步正常|同步已恢复|双向|投递成功|registered-source|observations-current/);
});

test('P1: A4 and creation-only guidance do not require an installation or a candidate', () => {
  const grants = { setup: { ...setupGrant, context: creationSubject, candidates: [] } };
  const view = project({ creation: [{ ...creation, status: 'absent' }] }, { grants });
  assert.deepEqual(view.setup?.checks.map(row => row.state), ['absent', 'unconfirmed', 'unconfirmed', 'unconfirmed']);
  assert.equal(view.setup?.headline, '尚未配置 Connector');
  assert.equal(view.setup?.stage, 'A4');
  const presentCreation = project({}, { grants }).setup;
  assert.deepEqual(presentCreation?.checks.map(row => row.state), ['present', 'unconfirmed', 'unconfirmed', 'unconfirmed']);
  assert.equal(presentCreation?.stage, 'A5');
  assert.deepEqual(presentCreation?.candidates, []);
});

for (const field of fields) {
  test(`P1: ${field} status and freshness do not advance other rows`, () => {
    const row = checks[field];
    const cases = [
      { row, state: 'present', stage: 'A6' },
      { row: { ...row, status: 'absent' }, state: 'absent', stage: field === 'creation' ? 'A4' : field === 'membership' ? 'A7' : 'A5' },
      { row: { ...row, validUntil: now }, state: 'expired' },
      { row: { ...row, status: 'absent', validUntil: now }, state: 'expired' },
      { row: { ...row, status: 'unknown' }, state: 'unknown' },
      { row: { ...row, status: 'unavailable' }, state: 'unavailable' },
      { row: { ...row, status: 'in-progress' }, state: 'in-progress' },
      { row: { ...row, status: 'in-progress', validUntil: now }, state: 'unconfirmed' },
      { state: 'unconfirmed' },
    ] as const;
    for (const variant of cases) {
      const rows = { [field]: 'row' in variant ? [variant.row] : [] };
      expectOnlyChangedRow(field, rows, variant.state, 'stage' in variant ? variant.stage : 'A5');
      assert.equal(project(rows).setup?.checks.find(item => item.field === field)?.label === '检测中', variant.state === 'in-progress');
    }
  });

  test(`P1: ${field} joins every exact subject and scope/provenance component independently`, () => {
    const row = checks[field];
    for (const key of Object.keys(row.subject)) {
      expectOnlyChangedRow(field, { [field]: [{ ...row, subject: { ...row.subject, [key]: 'overlapping-but-different' } }] }, 'unconfirmed');
    }
    for (const key of Object.keys(scope)) {
      expectOnlyChangedRow(field, { [field]: [{ ...row, scope: { ...scope, [key]: 'different' } }] }, 'unconfirmed');
    }
  });

  test(`P1: ${field} conflicts before freshness, exact duplicates do not`, () => {
    const row = checks[field];
    const duplicate = { ...row, scope: { ...row.scope }, subject: { ...row.subject } };
    expectOnlyChangedRow(field, { [field]: [row, duplicate] }, 'present', 'A6');
    for (const conflict of [{ ...row, status: 'absent', validUntil: now }, { ...row, observedAt: row.observedAt + 1 }]) {
      for (const pair of [[row, duplicate, conflict], [conflict, duplicate, row]]) {
        expectOnlyChangedRow(field, { [field]: pair }, 'unconfirmed');
      }
    }
    const foreign = { ...row, status: 'absent', scope: { ...scope, boardRevision: 'prior-board' } };
    expectOnlyChangedRow(field, { [field]: [foreign, row] }, 'present', 'A6');
  });
}

test('P1: individually fresh rows from incompatible chains cannot form A6 or A7', () => {
  const view = project({
    installation: [{ ...installation, subject: { ...installationSubject, ownerProjectId: 'other-owner' } }],
    attachment: [{ ...attachment, subject: { ...attachmentSubject, environmentId: 'other-env' } }],
    membership: [missingApp],
  });
  assert.equal(view.setup?.stage, 'A5');
  assert.deepEqual(view.setup?.checks.map(row => row.state), ['present', 'unconfirmed', 'unconfirmed', 'absent']);
  assert.equal(view.setup?.incident, undefined);
  assert.equal(view.bound?.incident, undefined);
  assert.equal(view.bound?.repair, undefined);
  const absentOnOtherChannel = project({ membership: [{ ...missingApp, subject: { ...membershipSubject, channelId: first.channelId } }] });
  assert.equal(absentOnOtherChannel.setup?.stage, 'A5');
  assert.equal(absentOnOtherChannel.setup?.incident, undefined);
});

test('P1: half-open validity windows; future, reversed, equal, and nonfinite times never confirm a fact', () => {
  expectOnlyChangedRow('membership', { membership: [{ ...membership, observedAt: now }] }, 'present', 'A6');
  expectOnlyChangedRow('membership', { membership: [{ ...missingApp, observedAt: now }] }, 'absent', 'A7');
  expectOnlyChangedRow('membership', { membership: [{ ...missingApp, validUntil: now }] }, 'expired');
  for (const [observedAt, validUntil] of [
    [101, 140], [91, 90], [91, 91], [NaN, 140], [Infinity, 140], [-Infinity, 140], [91, NaN], [91, Infinity], [91, -Infinity],
  ] as const) {
    expectOnlyChangedRow('membership', { membership: [{ ...missingApp, observedAt, validUntil }] }, 'unconfirmed');
  }
  for (const invalidNow of [NaN, Infinity, -Infinity]) {
    const view = project({ membership: [missingApp] }, { now: invalidNow });
    assert.equal(view.setup?.stage, 'A5');
    assert.deepEqual(view.setup?.checks.map(row => row.state), Array(4).fill('unconfirmed'));
    assert.equal(view.setup?.incident, undefined);
    assert.equal(view.bound, undefined);
  }
});

const warning = 'Board Desk 的权限设置在 Slack 里不生效。人数不代表所有可能收到副本的人。工作备注不会导出到 Slack；移除连接不会撤回已发出的副本。';
const unknown = { state: 'unknown', countText: '人数未知' };
const expired = { state: 'expired', countText: '人数已过期' };
const neutral = { state: 'no-current-binding', text: '暂无当前已验证的连接' };
const hint = '建议频道（未选择）';
const guidance = '待确认受众，不能选频道';

function connectedAudience(view: ConnectGuideView) {
  assert.ok(view.mappedAudience?.state === 'connected');
  return view.mappedAudience.audience;
}

test('P2: two candidates and the mapped target keep different counts and caveats; no selection or G2 audience', () => {
  const view = project();
  assert.deepEqual(view.setup?.candidates, [{
    channelName: 'candidate-name-one', warning, hint,
    audience: {
      state: 'current', count: 0, countText: '0 人', visibility: 'private', visibilityText: '私有频道',
      shared: true, sharedText: '共享频道', external: true, externalText: '含外部成员',
      observation: { sourceClass: '本地观察', observedAt: 83 },
    },
  }, {
    channelName: 'candidate-name-two', warning, hint,
    audience: {
      state: 'current', count: 303, countText: '303 人', visibility: 'public', visibilityText: '公开频道',
      shared: false, sharedText: '非共享频道', external: false, externalText: '未观察到外部成员',
      observation: { sourceClass: '本地观察', observedAt: 85 },
    },
  }]);
  assert.deepEqual(view.mappedAudience, {
    state: 'connected', channelName: 'mapped-name', warning,
    audience: {
      state: 'current', count: 701, countText: '701 人', visibility: 'public', visibilityText: '公开频道',
      shared: false, sharedText: '非共享频道', external: false, externalText: '未观察到外部成员',
      observation: { sourceClass: '本地观察', observedAt: 81 },
    },
  });
  assert.deepEqual(view.bound, { spaceId: 'work/review', channelName: 'mapped-name', checks: view.setup?.checks });
});

test('P2: candidate, bound and mapped grants are independent even on the same exact channel', () => {
  const candidate = { ...candidateOne, subject: mapped, channelName: 'same-target-candidate-name' };
  const candOnly = project({ candidate: [candidate] }, { grants: { setup: { ...setupGrant, candidates: [mapped] } } });
  assert.deepEqual(Object.keys(candOnly), ['setup']);
  assert.equal(candOnly.setup?.candidates[0]?.channelName, 'same-target-candidate-name');
  assert.deepEqual(candOnly.setup?.candidates[0] && Object.keys(candOnly.setup.candidates[0]).sort(), ['audience', 'channelName', 'hint', 'warning']);
  const boundOnly = project({ candidate: [candidate] }, { grants: { bound: boundGrant } });
  assert.deepEqual(Object.keys(boundOnly), ['bound']);
  assert.equal(boundOnly.bound?.channelName, 'mapped-name');
  const mappedOnly = project({ candidate: [candidate] }, { grants: { mappedAudience: [mapped] } });
  assert.deepEqual(mappedOnly, { mappedAudience: project().mappedAudience });
  assert.equal(project({ candidate: [candidate] }).setup?.candidates.length, 0);
  assert.deepEqual(project({}, { grants: { bound: { ...boundGrant, target: first }, mappedAudience: [first] } }), {});
});

test('P2: candidate existence, eligibility, target and expected generation are independent of mapping', () => {
  const good = project();
  const candidate = (changed: Row<'candidate'>) => project({ candidate: [changed, candidateTwo] });
  const withoutFirst = (view: ConnectGuideView) => {
    assert.deepEqual(view.setup?.candidates, good.setup?.candidates.slice(1));
    assert.deepEqual(view.mappedAudience, good.mappedAudience);
    assert.deepEqual(view.bound, good.bound);
  };
  withoutFirst(candidate({ ...candidateOne, exists: false }));
  withoutFirst(candidate({ ...candidateOne, eligible: false }));
  withoutFirst(candidate({ ...candidateOne, candidateGeneration: 'old-candidates' }));
  for (const key of Object.keys(first)) {
    withoutFirst(candidate({ ...candidateOne, subject: { ...first, [key]: 'different' } }));
  }
  for (const key of Object.keys(scope)) {
    withoutFirst(candidate({ ...candidateOne, scope: { ...scope, [key]: 'different' } }));
  }
  const newMapping = project({}, { mappingGeneration: 'new-mapping' });
  assert.deepEqual(newMapping.setup, good.setup);
  assert.equal(newMapping.bound, undefined);
  assert.deepEqual(newMapping.mappedAudience, neutral);
  const newCandidate = project({}, { candidateGeneration: 'new-candidates' });
  assert.deepEqual(newCandidate.setup?.candidates, []);
  assert.deepEqual(newCandidate.mappedAudience, good.mappedAudience);
});

test('P2: an optional hint belongs to the admitted current candidate, never historical or query state', () => {
  const { suggested: marker, ...unmarked } = candidateOne;
  assert.equal(marker, true);
  const marked = project({ candidate: [candidateOne] }).setup?.candidates[0];
  assert.equal(marked?.hint, hint);
  const foreignHints = [
    { ...candidateOne, candidateGeneration: 'prior-candidates' },
    { ...candidateOne, scope: oldScope },
    { ...candidateOne, subject: { ...first, environmentId: 'previous-environment' } },
  ];
  for (const foreign of foreignHints) {
    const view = project({ candidate: [foreign, unmarked] });
    assert.deepEqual(view.setup?.candidates, [{ channelName: marked?.channelName, audience: marked?.audience, warning }]);
    assert.equal(view.setup?.spaceId, 'work/review');
  }
  const injection = { ...initial, query: { space: 'spoof', channel: first.channelId, suggested: true, selected: first.channelId } };
  assert.deepEqual(presentConnectGuide({ ...injection, observations: { ...initial.observations, candidate: [] } }).setup?.candidates, []);
  assert.deepEqual(presentConnectGuide({ ...injection, observations: { ...initial.observations, candidate: [unmarked] } }).setup?.candidates,
    project({ candidate: [unmarked] }).setup?.candidates);
  const priorBinding = { ...binding, subject: first, mappingGeneration: 'historical', channelName: 'historical-name' };
  assert.deepEqual(project({ candidate: [], binding: [priorBinding] }).setup?.candidates, []);
});

test('P2: candidate duplicates admit one candidate; expired and conflicting marker records never win', () => {
  const stale = { ...candidateOne, validUntil: now };
  const { suggested: marker, ...unmarked } = candidateOne;
  assert.equal(marker, true);
  assert.deepEqual(project({ candidate: [candidateOne, { ...candidateOne }] }).setup?.candidates,
    project({ candidate: [candidateOne] }).setup?.candidates);
  for (const candidate of [[stale], [stale, unmarked], [unmarked, stale], [candidateOne, unmarked], [unmarked, candidateOne]]) {
    assert.deepEqual(project({ candidate }).setup?.candidates, []);
  }
});

test('P2: invalid counts and incomplete caveats are unknown, not false or expired complete data', () => {
  const { count, visibility, shared, external, ...incomplete } = mappedAudience;
  const variants = [
    { ...incomplete, visibility, shared, external }, { ...incomplete, count, shared, external },
    { ...incomplete, count, visibility, external }, { ...incomplete, count, visibility, shared },
    ...[-1, 1.1, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1].map(value => ({ ...mappedAudience, count: value })),
  ];
  for (const variant of variants) {
    assert.deepEqual(connectedAudience(project({ audience: [variant] })), unknown);
    assert.deepEqual(connectedAudience(project({ audience: [{ ...variant, validUntil: now }] })), unknown);
    assert.deepEqual(project({ audience: [{ ...variant, subject: firstAudience.subject }] }).setup?.candidates[0], {
      channelName: 'candidate-name-one', audience: unknown, warning, guidance,
    });
  }
  const safe = connectedAudience(project({ audience: [{ ...mappedAudience, count: Number.MAX_SAFE_INTEGER }] }));
  assert.equal(safe?.state === 'current' && safe.count, Number.MAX_SAFE_INTEGER);
});

test('P2: audience is an exact admitted workspace/channel fact; conflicts precede freshness', () => {
  const mappedView = project();
  for (const subject of [{ ...mappedAudience.subject, workspaceId: 'other-workspace' }, { ...mappedAudience.subject, channelId: first.channelId }]) {
    assert.deepEqual(connectedAudience(project({ audience: [{ ...mappedAudience, subject }] })), unknown);
  }
  for (const key of Object.keys(scope)) {
    const bad = { ...mappedAudience, scope: { ...scope, [key]: 'different' } };
    assert.deepEqual(connectedAudience(project({ audience: [bad] })), unknown);
    assert.deepEqual(project({ audience: [...initial.observations.audience, bad] }).mappedAudience, mappedView.mappedAudience);
  }
  const duplicate = { ...mappedAudience, subject: { ...mappedAudience.subject } };
  const stale = { ...mappedAudience, count: 702, validUntil: now };
  assert.deepEqual(project({ audience: [mappedAudience, duplicate] }).mappedAudience, mappedView.mappedAudience);
  for (const audience of [[mappedAudience, stale], [stale, mappedAudience]]) {
    assert.deepEqual(connectedAudience(project({ audience })), unknown);
  }
});

test('P2: stale or removed binding is neutral only for an admitted audience read; stale audience is separately expired', () => {
  for (const bindings of [[], [{ ...binding, validUntil: now }], [{ ...binding, verified: false }]]) {
    const view = project({ binding: bindings });
    assert.deepEqual(view.mappedAudience, neutral);
    assert.equal(view.bound, undefined);
    assert.deepEqual(project({ binding: bindings }, { grants: { bound: boundGrant } }), {});
  }
  assert.deepEqual(connectedAudience(project({ audience: [{ ...mappedAudience, validUntil: now }] })), expired);
  assert.deepEqual(connectedAudience(project({ audience: [] })), unknown);
  assert.deepEqual(project({ audience: [{ ...firstAudience, count: 37, validUntil: now }] }).setup?.candidates[0], {
    channelName: 'candidate-name-one', audience: expired, warning, guidance,
  });
  for (const [observedAt, validUntil] of [[101, 143], [101, 100], [90, 90], [NaN, 140], [90, Infinity]] as const) {
    assert.deepEqual(connectedAudience(project({ audience: [{ ...mappedAudience, observedAt, validUntil }] })), unknown);
  }
});

test('P2: one differing full-target ID conflicts between otherwise identical fresh bindings in either order', () => {
  const competing = { ...binding, subject: { ...mapped, environmentId: 'competing-environment' } };
  const grants = { bound: boundGrant, mappedAudience: [mapped] };
  for (const bindings of [[binding, competing], [competing, binding]]) {
    assert.deepEqual(project({ binding: bindings }, { grants }), { mappedAudience: neutral });
  }
});

test('P2: binding conflicts occupy one mapping slot even for different full targets; old generations cannot conflict', () => {
  const competing = { ...binding, subject: first, channelName: 'competing-name', validUntil: now };
  for (const bindings of [[binding, competing], [competing, binding], [binding, { ...binding, verified: false }]]) {
    const view = project({ binding: bindings });
    assert.deepEqual(view.mappedAudience, neutral);
    assert.equal(view.bound, undefined);
  }
  const good = project();
  for (const other of [{ ...binding }, { ...competing, mappingGeneration: 'prior-mapping' }, { ...competing, scope: oldScope }]) {
    assert.deepEqual(project({ binding: [other, binding] }), good);
  }
  for (const key of Object.keys(mapped)) {
    const outsideGrant = { ...binding, subject: { ...mapped, [key]: 'out-of-grant-target' } };
    const view = project({ binding: [outsideGrant] });
    assert.equal(view.mappedAudience, undefined);
    assert.equal(view.bound, undefined);
  }
});

const priorAbsence = {
  scope: oldScope, subject: mapped, role: 'bound', roleGeneration: mappingGeneration,
  kind: 'confirmed-absent', observedAt: 91, validUntil: 97,
} satisfies Row<'history'>;
const setupAbsence = { ...priorAbsence, role: 'setup', roleGeneration: checkTargetGeneration } satisfies Row<'history'>;
const superseding = { ...priorAbsence, kind: 'superseding-present', observedAt: 94, validUntil: 99 } satisfies Row<'history'>;
const history = [priorAbsence, setupAbsence];
const lastConfirmed = { sourceClass: '本地观察', observedAt: 91 };
const liveIncident = { state: 'missing-app', text: '当前观察显示应用不在频道中', lastConfirmed };
const unresolved = { state: 'unresolved', text: '上次确认应用不在频道中；当前成员状态尚未确认', lastConfirmed };
const repair = { command: '/invite @desk-helper_1', text: '请在此 Slack 频道中运行：/invite @desk-helper_1' };

function expectUnresolved(view: ConnectGuideView, membershipState: string) {
  assert.equal(view.setup?.stage, 'A5');
  assert.deepEqual(view.setup?.incident, unresolved);
  assert.deepEqual(view.bound?.incident, unresolved);
  assert.equal(view.bound?.repair, undefined);
  assert.equal(view.setup?.checks.find(row => row.field === 'membership')?.state, membershipState);
  assert.equal(view.bound?.checks.find(row => row.field === 'membership')?.state, membershipState);
}

test('P3: live absence and exact reread preserve one incident and its provenance; newer absence advances it', () => {
  const view = project({ membership: [missingApp] });
  assert.equal(view.setup?.stage, 'A7');
  assert.deepEqual(view.setup?.incident, liveIncident);
  assert.deepEqual(view.bound?.incident, liveIncident);
  assert.deepEqual(view.bound?.repair, repair);
  const rows = Object.freeze({ membership: Object.freeze([Object.freeze({ ...missingApp })]), history: Object.freeze(history) });
  assert.deepEqual(project(rows), view);
  assert.deepEqual(project(rows), view);
  const newer = project({ membership: [{ ...missingApp, observedAt: 92 }], history });
  assert.deepEqual(newer.bound?.incident, { ...liveIncident, lastConfirmed: { sourceClass: '本地观察', observedAt: 92 } });
  assert.deepEqual(newer.bound?.repair, repair);
});

test('P3: stale, unknown, unavailable, in-progress and missing evidence keep last-confirmed incident only', () => {
  for (const [rows, state] of [
    [[{ ...missingApp, validUntil: now }], 'expired'], [[{ ...membership, status: 'unknown' }], 'unknown'],
    [[{ ...membership, status: 'unavailable' }], 'unavailable'], [[{ ...membership, status: 'in-progress' }], 'in-progress'],
    [[], 'unconfirmed'],
  ] as const) expectUnresolved(project({ membership: rows, history }), state);
});

test('P3: only strictly newer current exact membership with complete upstream resolves an admitted incident', () => {
  for (const row of [{ ...membership, observedAt: 90 }, membership, { ...membership, observedAt: 92, validUntil: now },
    { ...membership, observedAt: 92, subject: { ...membershipSubject, channelId: first.channelId } },
    { ...membership, observedAt: 92, scope: oldScope }]) {
    expectUnresolved(project({ membership: [row], history }), row.validUntil === now ? 'expired' : 'unconfirmed');
  }
  const view = project({ membership: [{ ...membership, observedAt: 92 }], history });
  const resolved = { state: 'resolved', text: '已观察到应用在频道中', observation: { sourceClass: '本地观察', observedAt: 92 } };
  assert.deepEqual(view.setup?.incident, resolved);
  assert.equal(view.setup?.stage, 'A6');
  assert.equal(view.setup?.checks.find(row => row.field === 'membership')?.state, 'present');
  assert.deepEqual(view.bound?.incident, resolved);
  assert.equal(view.bound?.repair, undefined);
  const noHistory = project({ membership: [{ ...membership, observedAt: 92 }] });
  assert.equal(noHistory.setup?.stage, 'A6');
  assert.equal(noHistory.setup?.incident, undefined);
  assert.equal(noHistory.bound?.incident, undefined);
});

test('P3: current negative and newer positive each fail independently with an expired upstream link', () => {
  for (const field of ['creation', 'installation', 'attachment'] as const) {
    for (const row of [missingApp, { ...membership, observedAt: 92 }]) {
      expectUnresolved(project({ [field]: [{ ...checks[field], validUntil: now }], membership: [row], history }), 'unconfirmed');
    }
  }
});

test('P3: an older still-current absence cannot lower the anchor or let a later replay resolve it', () => {
  expectUnresolved(project({ membership: [{ ...missingApp, observedAt: 87 }], history }), 'unconfirmed');
  expectUnresolved(project({ membership: [{ ...membership, observedAt: 90 }], history }), 'unconfirmed');
  expectUnresolved(project({ membership: [{ ...membership, observedAt: 91 }], history }), 'unconfirmed');
  const independent = project({ membership: [{ ...missingApp, observedAt: 87 }] });
  assert.equal(independent.bound?.incident?.state, 'missing-app');
  assert.deepEqual(independent.bound?.repair, repair);
});

test('P3: admitted positive cuts off older and equal absences without establishing membership or a clear', () => {
  const settled = [...history, superseding, { ...superseding, role: 'setup', roleGeneration: checkTargetGeneration }] satisfies Rows['history'];
  for (const observedAt of [93, 94]) {
    const view = project({ membership: [{ ...missingApp, observedAt }], history: settled });
    assert.equal(view.setup?.stage, 'A5');
    assert.equal(view.setup?.incident, undefined);
    assert.equal(view.bound?.incident, undefined);
    assert.equal(view.bound?.repair, undefined);
    assert.equal(view.bound?.checks.find(row => row.field === 'membership')?.state, 'unconfirmed');
    assert.equal(view.setup?.checks.find(row => row.field === 'membership')?.state, 'unconfirmed');
  }
  const postCutoff = project({ membership: [{ ...missingApp, observedAt: 95 }], history: settled });
  assert.equal(postCutoff.setup?.stage, 'A7');
  assert.equal(postCutoff.bound?.incident?.state, 'missing-app');
  assert.deepEqual(postCutoff.bound?.repair, repair);
  const noLive = project({ membership: [], history: settled });
  assert.equal(noLive.bound?.incident, undefined);
  assert.equal(noLive.bound?.checks.find(row => row.field === 'membership')?.state, 'unconfirmed');
});

test('P3: replacing only one role generation withholds that role’s otherwise admissible history', () => {
  const rows = { membership: [], history: history.map(row => ({ ...row, scope })) };
  const baseline = project(rows);
  expectUnresolved(baseline, 'unconfirmed');

  const newSetup = project(rows, {
    grants: { ...initial.grants, setup: { ...setupGrant, checkTargetGeneration: 'replacement-setup' } },
  });
  assert.equal(newSetup.setup?.stage, 'A5');
  assert.deepEqual(newSetup.setup?.checks, baseline.setup?.checks);
  assert.equal(newSetup.setup?.incident, undefined);
  assert.deepEqual(newSetup.bound, baseline.bound);
  assert.deepEqual(newSetup.mappedAudience, baseline.mappedAudience);

  const replacementMapping = 'replacement-mapping';
  const newMapping = project({ ...rows, binding: [{ ...binding, mappingGeneration: replacementMapping }] },
    { mappingGeneration: replacementMapping });
  assert.deepEqual(newMapping.setup, baseline.setup);
  assert.equal(newMapping.bound?.channelName, binding.channelName);
  assert.deepEqual(newMapping.bound?.checks, baseline.bound?.checks);
  assert.equal(newMapping.bound?.incident, undefined);
  assert.equal(newMapping.bound?.repair, undefined);
  assert.deepEqual(newMapping.mappedAudience, baseline.mappedAudience);
});

test('P3: obsolete role generation or lost disclosure withholds history, not a successful clear', () => {
  const oldObservation = { ...missingApp, scope: oldScope };
  const newGeneration = 'replacement-mapping';
  const newerPositive = { ...membership, observedAt: 92 };
  for (const row of [oldObservation, newerPositive]) {
    const newMapping = project({ membership: [row], binding: [{ ...binding, mappingGeneration: newGeneration }, binding], history },
      { mappingGeneration: newGeneration });
    assert.equal(newMapping.bound?.channelName, 'mapped-name');
    assert.equal(newMapping.bound?.incident, undefined);
    assert.equal(newMapping.bound?.repair, undefined);
    const newSetup = project({ membership: [row], history }, {
      grants: { setup: { ...setupGrant, checkTargetGeneration: 'replacement-setup' } },
    });
    assert.equal(newSetup.setup?.incident, undefined);
    assert.equal(newSetup.setup?.stage, row === oldObservation ? 'A5' : 'A6');
    assert.deepEqual(project({ membership: [row], history }, { grants: { mappedAudience: [mapped] } }),
      { mappedAudience: project().mappedAudience });
  }
  const lostField = project({ membership: [missingApp], history }, {
    grants: { setup: { ...setupGrant, checks: ['creation', 'installation', 'attachment'] }, bound: { ...boundGrant, incident: false } },
  });
  assert.equal(lostField.setup?.stage, 'A5');
  assert.equal(lostField.setup?.incident, undefined);
  assert.equal(lostField.bound?.incident, undefined);
  assert.equal(lostField.bound?.repair, undefined);
});

test('P3: history requires exact source, role, target, timing and explicit cross-generation admission', () => {
  const row = { ...membership, observedAt: 92 };
  for (const bad of [
    ...Object.keys(oldScope).map(key => ({ ...priorAbsence, scope: { ...oldScope, [key]: 'foreign' } })),
    ...Object.keys(mapped).map(key => ({ ...priorAbsence, subject: { ...mapped, [key]: 'foreign' } })),
    { ...priorAbsence, role: 'setup', roleGeneration: mappingGeneration } as const,
    { ...priorAbsence, observedAt: NaN }, { ...priorAbsence, observedAt: 101, validUntil: 120 },
    { ...priorAbsence, validUntil: 91 }, { ...priorAbsence, validUntil: Infinity },
  ]) {
    assert.equal(project({ history: [bad], membership: [row] }).bound?.incident, undefined);
  }
  assert.equal(project({ history, membership: [row] }, { admittedHistoryGenerations: [] }).bound?.incident, undefined);
  assert.deepEqual(project({ history: [{ ...priorAbsence, scope }], membership: [] }, { admittedHistoryGenerations: [] }).bound?.incident, unresolved);
  for (const positive of [
    { ...superseding, observedAt: 91 }, { ...superseding, observedAt: 90 },
    { ...superseding, scope: { ...superseding.scope, sourceId: 'foreign' } },
    { ...superseding, observedAt: Infinity }, { ...superseding, validUntil: 94 },
  ]) assert.deepEqual(project({ history: [priorAbsence, positive], membership: [] }).bound?.incident, unresolved);
  assert.equal(project({ history: [superseding], membership: [] }).bound?.incident, undefined);
});

test('P3: historical duplicates collapse; conflicting assertions cannot resolve or supply an anchor', () => {
  const duplicate = { ...priorAbsence, scope: { ...oldScope }, subject: { ...mapped } };
  const incompatible = { ...priorAbsence, observedAt: 90 };
  assert.deepEqual(project({ history: [priorAbsence, duplicate], membership: [] }).bound?.incident, unresolved);
  for (const history of [[priorAbsence, incompatible], [incompatible, priorAbsence]]) {
    assert.equal(project({ history, membership: [{ ...membership, observedAt: 92 }] }).bound?.incident, undefined);
  }
  const competingPositive = { ...superseding, observedAt: 95 };
  for (const pair of [[superseding, competingPositive], [competingPositive, superseding]]) {
    assert.deepEqual(project({ history: [priorAbsence, ...pair], membership: [] }).bound?.incident, unresolved);
  }
});

test('P3: only live A7 plus both exact field grants and one vetted install mention may emit repair', () => {
  const incidents = { membership: [missingApp] };
  assert.deepEqual(project(incidents).bound?.repair, repair);
  assert.equal(Object.hasOwn(project(incidents).setup ?? {}, 'repair'), false);
  for (const [incident, allowedRepair] of [[true, false], [false, true], [false, false]] as const) {
    const view = project(incidents, { grants: { bound: { ...boundGrant, incident, repair: allowedRepair } } });
    assert.ok(view.bound);
    assert.deepEqual(view.bound.incident, incident ? liveIncident : undefined);
    assert.equal(Object.hasOwn(view.bound, 'repair'), false);
  }
  const unsafe = ['', '@desk-helper', '<@U012>', 'helper another', 'helper\n', 'helper;invite', 'helper@other', '工作助手'];
  for (const mentions of [
    [], [{ ...mention, trust: 'untrusted' }], [{ ...mention, trust: 'ambiguous' }],
    [mention, { ...mention, handle: 'another-vetted-handle', validUntil: now }],
    [{ ...mention, validUntil: now }], [{ ...mention, scope: oldScope }],
    ...Object.keys(slackSubject).map(key => [{ ...mention, subject: { ...slackSubject, [key]: 'wrong-install-key' } }]),
    ...unsafe.map(handle => [{ ...mention, handle }]),
  ] satisfies Rows['mention'][]) {
    const view = project({ ...incidents, mention: mentions });
    assert.deepEqual(view.bound?.incident, liveIncident);
    assert.equal(Object.hasOwn(view.bound ?? {}, 'repair'), false);
    assert.doesNotMatch(JSON.stringify(view), /\/invite|已复制/);
  }
  assert.equal(project({ ...incidents, binding: [{ ...binding, validUntil: now }] }).bound, undefined);
  assert.equal(project({ membership: [{ ...missingApp, validUntil: now }] }).bound?.repair, undefined);
});
