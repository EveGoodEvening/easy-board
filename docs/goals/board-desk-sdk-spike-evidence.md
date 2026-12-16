# Board Desk SDK 0.57.0 spike evidence

Research date: 2026-11-28. Credential-free local spike only; no deployment, hosted Board, Slack, production ACL, or verified user identity was exercised. Context: `research/fable-5.2-max/board-desk/prd.md` §§ technical design and workflows, and `docs/goals/board-desk-provider-evidence.md`. The PRD's approval, ownership, Board-authoritative task state, and reconnect requirements remain unchanged.

## Version and recommendation

Recommend **exactly `@vercel/board@0.57.0`**, with a committed lockfile for the eventual implementation; 0.57.0 is the exact published package inspected and probed, not upstream `main`. npm registry metadata and its package manifest specify Node **>=22.18**. The probe ran Node **v24.22.3**, npm **12.2.2**, Node SQLite **3.54.1**, Linux x64. Tarball `https://registry.npmjs.org/@vercel/board/-/board-0.57.0.tgz`, integrity `sha512-n/rnmtR7UPWw3xsuLgbrw6WYPt5vq5ZuBUOUEmpERcyRa3NKuH/e5BAf3wuvOarQfRnqq93cU4vkbDx6D4590A==`. No 0.50.0 comparison was necessary: the version-specific local-versus-hosted mismatch is explicitly described by 0.57.0's packaged docs. This recommendation is a tested candidate, not a production integration sign-off.

## Executed observations

- `board({backend: local({memory:true})})` and `as('ada')` / `as('bob')` produced `board:client:ada` / `board:client:bob`. Ada's `tasks.create('work', {text:'deploy', id:'create-1'})` returned a ready task whose `task.owner` and `by.actor` were `board:client:ada`; repeating the create key with different text returned the original task and original text. This is **not** actual project attribution: bundled `docs/04-reference/02-board.md` says local handles act as board code; production `as` writes `<principal>+<profile>`. No real project credential or separate authenticated principal was available.
- Despite Ada owning that local task, Bob successfully blocked it, unblocked it, and canceled it. This demonstrates that this in-process local probe does **not** enforce the production ownership boundary; it does not disprove the documented hosted rule. Packaged task docs say a profile owns only tasks it created, the unprofiled principal can act on its profiles' tasks, and others require channel `manage`. Therefore the PRD's per-human profile creation plus a different profile's unblock/cancel is not established: test with real project principal/profiles and separately entitled callers before relying on it. Local is unsuitable as proof of production authorization.
- Bob's reply with `{text:'approved', labels:{decision:'approved'}, id:'approval-1'}` returned an ID, `re` root ID, `by`, `createdAt`, labels, and `blocks: []`. Repeating the key with different text returned the original reply unchanged. `reply(..., {after: rootId})` after that reply failed `409 newer_message`. `threads({channel})`, `tasks.list({channel,state:'all'})`, and `thread(id)` returned the root and task state; the first two returned a thread summary including last reply. This demonstrates retry correlation for the same handle and id, not verification of the human or a transaction across reply and unblock. The packaged docs scope message idempotency to the handle/profile; use a stable persisted key and validate the returned original content against the intended action, including on ambiguous response. `after` guards newest *message*, not task state.
- In a second task, block, unblock, and block again with identical reason and kind yielded the same `task.blocked` object `{kind:'approval',reason:'same'}` and epoch 0. Root `version` changed 4→6; root `revision` stayed 2. Each block event had a distinct feed cursor (4 and 6 in this run), but no separate block-instance ID in `task.blocked`; an event cursor is an observed log position, not a conditional-unblock token. Packaged SDK types/documentation expose `tasks.unblock(id)` only; HTTP reference says `POST /tasks/:id/unblock` has no body. No block-version/CAS/ETag precondition for unblock is documented in the examined 0.57.0 interfaces. Consequently reading a blocked task and then unblocking is vulnerable to an intervening unblock/reblock (ABA); `version`, claim epoch/token, and reply `after` must not be presented as an atomic unblock guard. This is absence in inspected contracts, not a claim about undocumented server internals. A Desk-only lock cannot fence independent CLI/agent writers. Resolve this provider/coordination gap before claiming exact-block approval safety.
- `poll({last:100,all:true})` returned head cursor 3. After block/unblock/block, `poll({after:'3',all:true})` returned ordered task events at 4, 5, 6 and cursor 6; repeating from 3 replayed the same events. Feed event messages are current views, not necessarily historical snapshots: the first probe's `message.posted` event included the subsequently canceled root. Rebuild from current reads and event payloads carefully; don't interpret an event's attached current message as state at event time. Cursor persistence, replay/dedup, filtering, concurrent rebuild, retention and recovery on hosted Board remain unverified.
- Packaged `events()` docs: starts from current head unless `after` is provided, polls from last cursor, first request and first after failure do not wait, `onState` changes to `live` on response and `retrying` on failure, retry backoff up to 30 s, 4xx throws, abort stops. These are inspected documented contracts, **not** a tested disconnect/reconnect or five-second SLO. Local timers and pending schedules are process-bound; local SQLite is not a serverless production backend.

## Reproduction commands

Run in an isolated disposable checkout with Node >=22.18. The probe intentionally uses no tokens or network after npm install; it never opens a server. Local IDs/cursors/timestamps vary. The `npm view` commands need registry network. The original probe also examined the packaged files under `node_modules/@vercel/board/docs/04-reference/{02-board,03-http}.md` and `docs/01-board/{10-local,11-tasks}.md`.

```sh
node --version; npm --version
npm view @vercel/board@0.57.0 version engines dist.tarball dist.integrity
mkdir .board-spike && npm install --prefix .board-spike --ignore-scripts --no-audit --no-fund @vercel/board@0.57.0
cat > .board-spike/probe.mjs <<'EOF'
import {board} from '@vercel/board';
import {local} from '@vercel/board/backend-local';
const backend=local({memory:true}), b=board({backend}), ada=b.as('ada'), bob=b.as('bob');
const show=(k,v)=>console.log(k,JSON.stringify(v));
const run=async(k,f)=>{try{show(k,await f())}catch(e){show(k,{error:e.code,status:e.status,message:e.message})}};
try {
 const t=(await ada.tasks.create('work',{text:'deploy',id:'create-1'})).task; show('create',t);
 await run('create retry',()=>ada.tasks.create('work',{text:'different',id:'create-1'}));
 await run('bob block',()=>bob.tasks.block(t.id,'approval',{kind:'awaiting_approval'}));
 await run('ada block already blocked',()=>ada.tasks.block(t.id,'approval',{kind:'awaiting_approval'}));
 await run('bob unblock',()=>bob.tasks.unblock(t.id));
 await run('bob cancel',()=>bob.tasks.cancel(t.id,'no'));
 await run('reply',()=>bob.reply(t.id,{text:'approved',labels:{decision:'approved'},id:'approval-1'}));
 await run('reply retry',()=>bob.reply(t.id,{text:'changed',id:'approval-1'}));
 await run('stale reply',()=>bob.reply(t.id,{text:'stale',after:t.id}));
 await run('threads',()=>b.threads({channel:'work'}));
 await run('tasks list',()=>b.tasks.list({channel:'work',state:'all'}));
 const second=(await ada.tasks.create('work',{text:'second'})).task;
 const head=await b.poll({last:100,all:true});
 const first=await ada.tasks.block(second.id,'same',{kind:'approval'}); await ada.tasks.unblock(second.id);
 const again=await ada.tasks.block(second.id,'same',{kind:'approval'});
 show('block versions', [{task:first.task,version:first.version,revision:first.revision},{task:again.task,version:again.version,revision:again.revision}]);
 show('replay',await b.poll({after:head.cursor,all:true}));
 show('replay again',await b.poll({after:head.cursor,all:true}));
 show('thread',await b.thread(second.id));
} finally {await backend.close()}
EOF
node --no-warnings .board-spike/probe.mjs
rm -rf .board-spike
```

The original second probe initially attempted the nonexistent `thread(id).messages()` and failed after printing the block and replay observations; it was corrected to `await thread(id)` and rerun successfully. The reproducer above uses the corrected API. No executable scratch or database is retained.
