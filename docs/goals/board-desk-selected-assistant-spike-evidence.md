# Selected assistant: local Board 0.57.0 intake spike

## Result

On 2026-11-29, public `@vercel/board@0.57.0` APIs with a single explicit `local({memory:true})` backend did **not** establish successful selected-profile intake. `tasks.create` accepted the documented exact assignment `board:client+selected`, stored it on a ready task owned by `board:client`, and rejected direct claim by both the wrong profile and the purported selected profile with `409 task_assigned`. Neither profile took it through ready intake, including with exact owner supplied. Independent posts show why the purported selected local handle is not the assigned actor: `as('selected')` writes as `board:client:selected`, not `board:client+selected`; its observed principal is also `board:client:selected`. `task.for` is a current assignment field, not evidence that the selected actor claimed or can claim.

This result is not proof that an actual same-owner selected actor can claim or that all nonselected actors cannot. The supported local handle in this fixture did not produce the required `board:client+selected` actor. It is also not evidence of hosted ACL, cross-principal routing, worker operation, lease/expiry or reclaim, concurrent claim races, product behavior, selectors, or a lost-response retry. No hosted endpoint, credentials, browser, CLI intake, or worker was used. Local identities are not authenticated hosted principals; the earlier local ownership counterexample in [SDK spike](board-desk-sdk-spike-evidence.md) applies.

## Observations

IDs below are from one run and vary. All claims below are real calls, not list filtering. Identity was independently observed by posting under each handle before creating tasks. `by.actor` / `by.principal` / `by.profile` were respectively `board:client` / `board:client` / null for the unprofiled root; `board:client:selected` / `board:client:selected` / null for selected; `board:client:wrong` / `board:client:wrong` / null for wrong; and `board:client:other` / `board:client:other` / null for other.

- The `for` values `selected` and `board:client:selected` were rejected at creation with `400 invalid_request`; `board:client+selected` was accepted. The latter task #9 read `state: ready`, `owner: board:client`, `by: board:client`, `for: board:client+selected`, `needs: []`, and `claim: null`. Wrong, selected, and root direct claims each returned `409 task_assigned`. Wrong ready intake with `from: ['board:client']`, selected ready intake without `from`, and selected ready intake with that exact owner each returned null.
- Unassigned pool task #11 had the same root owner and `for: null`. Wrong ready intake without `from` returned null, but with exact owner it claimed #11 with `claim.actor: board:client:wrong`; after release selected directly claimed it with `claim.actor: board:client:selected`. Thus both local handles could actually claim an unassigned task; the assignment result was not a universally broken claimant. This also distinguishes current `for` from actual claim actor.
- Assigned task #18 named prerequisite #16 and started `waiting`. Selected direct claim returned `409 task_waiting`; selected ready intake with exact owner returned null. Root claimed and completed #16; a fresh `thread` read showed #18 `ready`, retaining the same assignment and prerequisite ID. Selected direct claim then returned `409 task_assigned`. This isolates the waiting gate from the subsequent assignment rejection.
- Another unassigned task #23, created by other, had observed owner `board:client:other`. Wrong ready intake with no `from`, and with `from: ['board:client']`, returned null; with `from: ['board:client:other']` it claimed #23, `claim.actor: board:client:wrong`. These are local functional observations, not an authorization assertion.

No 30-second minimum lease expiry was exercised; release of the unassigned control is not expiry/reclaim. Assignment persistence across a real expiry, creation-response loss/retry, and a claim by the exact plus-form actor remain unobserved.

## Reproduce

In a disposable checkout, install the existing lockfile with `npm ci --ignore-scripts --no-audit --no-fund`. Run this with Node 22.18+; it uses no network, files, server, or CLI and closes the backend. Task IDs and lease timestamps vary. The `for` syntax checks are separate creations, not identity proofs.

```sh
env -u BOARD_URL -u BOARD_PROFILE node --no-warnings --input-type=module <<'EOF'
import {board} from '@vercel/board';
import {local} from '@vercel/board/backend-local';
const backend = local({memory:true});
const root = board({backend}), selected = root.as('selected'), wrong = root.as('wrong'), other = root.as('other');
const show = (name, value) => console.log(name, JSON.stringify(value));
const attempt = async (name, fn) => {
  try {
    const x = await fn();
    show(name, x === null ? null : x.task ? {id:x.task.id, by:x.task.by, task:x.task.task} : x);
    return x;
  } catch (e) { show(name, {error:e.code, status:e.status, message:e.message}); return null; }
};
try {
  for (const [n,h] of [['root',root],['selected',selected],['wrong',wrong],['other',other]])
    show('identity '+n, (await h.post('identity',n)).by);
  for (const f of ['selected','board:client:selected'])
    await attempt('invalid for '+f, () => root.tasks.create('invalid', {text:f, for:f}));
  const a = (await root.tasks.create('assigned', {text:'assigned', for:'board:client+selected'})).task;
  show('assigned create', {id:a.id, by:a.by, task:a.task});
  await attempt('wrong direct', () => wrong.tasks.claim(a.id));
  await attempt('selected direct', () => selected.tasks.claim(a.id));
  await attempt('root direct', () => root.tasks.claim(a.id));
  await attempt('wrong ready exact owner', () => wrong.tasks.claim({channel:'assigned', from:['board:client']}));
  await attempt('selected ready', () => selected.tasks.claim({channel:'assigned'}));
  await attempt('selected ready exact owner', () => selected.tasks.claim({channel:'assigned', from:['board:client']}));
  const pool = (await root.tasks.create('pool', {text:'pool'})).task;
  show('pool create', {id:pool.id, by:pool.by, task:pool.task});
  await attempt('wrong pool ready default', () => wrong.tasks.claim({channel:'pool'}));
  const pc = await attempt('wrong pool ready exact owner', () => wrong.tasks.claim({channel:'pool', from:['board:client']}));
  if (pc) await pc.release();
  await attempt('selected pool direct', () => selected.tasks.claim(pool.id));
  const dep = (await root.tasks.create('dependency', {text:'dependency'})).task;
  const w = (await root.tasks.create('waiting', {text:'waiting assigned', for:'board:client+selected', needs:[dep.id]})).task;
  show('waiting create', {id:w.id, by:w.by, task:w.task, dependency:dep.id});
  await attempt('selected waiting direct', () => selected.tasks.claim(w.id));
  await attempt('selected waiting ready exact owner', () => selected.tasks.claim({channel:'waiting', from:['board:client']}));
  const dc = await root.tasks.claim(dep.id); await dc.complete('done');
  const read = await root.thread(w.id); show('after prerequisite', {id:read.message.id, task:read.message.task});
  await attempt('selected after prerequisite direct', () => selected.tasks.claim(w.id));
  const o = (await other.tasks.create('other-owner', {text:'other unassigned'})).task;
  show('other owner create', {id:o.id, by:o.by, task:o.task});
  await attempt('wrong other ready default', () => wrong.tasks.claim({channel:'other-owner'}));
  await attempt('wrong other ready root owner', () => wrong.tasks.claim({channel:'other-owner', from:['board:client']}));
  await attempt('wrong other ready exact owner', () => wrong.tasks.claim({channel:'other-owner', from:['board:client:other']}));
} finally { await backend.close(); }
EOF
```

The invalid-form checks above ran in a separate preliminary disposable backend; their inclusion here does not alter the task IDs or identity assumptions, except that IDs are inherently variable.
