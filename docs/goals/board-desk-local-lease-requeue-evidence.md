# EV06.lease-local: pinned local lease expiry

## Result and boundary

On the installed `@vercel/board@0.57.0`, a fresh in-memory official local backend produced an independently read `task.expired` for the exact task root and first claim epoch before a second profile claimed that root. A ready-task query independently included the root before the successor claim. The successor had a later epoch and read the original root and ordinary reply intact. An explicit-release control produced `task.released`, not `task.expired`. This is local SDK evidence, not a Desk UI test, a network disconnect experiment, hosted authorization proof, or production acceptance.

The first claim used the SDK's manual claim API; it does not start a `tasks run` renewal loop. No renewals were started or stopped, and no release, settlement, reopen, deletion, or connection drop was performed on that task before expiry. Thus the observation is ordinary lease expiry after an actor stops acting, not a demonstrated interruption of an actively running heartbeat or a demonstrated connection-drop distinction. A stale renewal after the successor claimed returned `409 claim_lost`, which alone does not identify expiry as its cause; the independently read event does.

## Published pin contract

- Installed `node_modules/@vercel/board/package.json` declares `0.57.0`. `docs/04-reference/02-board.md`, “tasks”, documents `tasks.claim`, seconds for `lease`, the local backend's 30–3600-second range, `until`, epochs and claim-fenced methods. `docs/01-board/11-tasks.md` says `tasks run` renews while running, at a third of the lease; the plain claimed-task API provides explicit `renew`.
- `docs/04-reference/03-http.md`, “Tasks” and “Event types”, documents expired leases as immediately claimable, with `task.expired` appended when the timer fires or on the next claim. Its event payload is `id, epoch`; `task.released` has `id, epoch, by`. These are distinct causes. `docs/04-reference/02-board.md`, “poll”, documents independently reading event pages with `last` and `all`.
- `dist/backend-local.d.mts` exposes `local({ memory: true })` and `close()`; the public board-handle reference documents `as(profile)` and `thread(id)`. Local profiles are not independent hosted principals and are not an authorization test.

## Observations

One completed run, using the commands below, reported:

```json
{"firstEpoch":1,"secondEpoch":2,"waitMs":30226,"expiredBeforeSuccessor":true,"readyBeforeSuccessor":true,"expiredForExactFirstEpoch":true,"controlReleaseForExactEpoch":true,"originalRelease":false,"controlExpired":false,"originalRootAndReplyIntact":true,"staleRenew":{"status":409,"code":"claim_lost"},"secondActor":"board:client:second"}
```

The script checks event IDs and epochs, the root ID and text, and the reply ID and text. It also verifies absence of `task.released` on the expired root and absence of `task.expired` on the explicitly released control in the fetched page. The event existed before the successor claim in this run; the public contract also permits expiry to be appended by the next claim. It does not establish a timing guarantee for other runs. The ready query used the separate observer handle. Both actors and the observer were profiles of one local Board instance.

An initial attempt created the task with the unprofiled handle and asked the first profile to claim the next ready task by channel; that call returned `null`, so it did not run an expiry observation. The completed run created the task with the first profile and claimed it by its exact root ID; the second profile also claimed by ID. This avoids treating channel selection as evidence of ownership or authorization.

## Exact reproduction

Run in a shell with Node 22.18 or later and the pinned installation available at the given path. This creates only a private temporary directory, points module resolution at the existing installation, uses in-memory Board storage, and removes the directory on exit. It uses no external endpoint or listener. No token or event trace is printed.

```sh
scratch=$(mktemp -d /tmp/board-lease-spike.XXXXXXXX) || exit
trap 'rm -rf "$scratch"' EXIT
ln -s /root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f/node_modules "$scratch/node_modules"
cat > "$scratch/spike.mjs" <<'EOF'
import assert from 'node:assert/strict';
import { board } from '@vercel/board';
import { local } from '@vercel/board/backend-local';
const backend=local({memory:true});
try {
 const b=board({backend}), a=b.as('first'), c=b.as('second'), observer=b.as('observer');
 const {task}=await a.tasks.create('lease-spike','Original task');
 const first=await a.tasks.claim(task.id,{lease:30});
 const reply=await a.reply(task.id,'Ordinary progress message');
 const control=await a.tasks.create('lease-control','Release control');
 const held=await a.tasks.claim(control.task.id,{lease:30}); await held.release();
 const delay=Math.max(0,Date.parse(first.until)-Date.now()+250); assert(delay<=31000);
 await new Promise(r=>setTimeout(r,delay));
 const before=(await observer.poll({last:100,all:true})).events;
 const expired=before.find(e=>e.type==='task.expired'&&e.payload.id===task.id&&e.payload.epoch===first.epoch);
 const released=before.find(e=>e.type==='task.released'&&e.payload.id===control.task.id&&e.payload.epoch===held.epoch);
 const ready=await observer.tasks.list({channel:'lease-spike',state:'ready'});
 const beforeHasReady=ready.tasks.some(t=>t.id===task.id||t.message?.id===task.id);
 const second=await c.tasks.claim(task.id,{lease:30}); assert(second.epoch>first.epoch);
 const after=(await observer.poll({last:100,all:true})).events;
 const expiry=after.find(e=>e.type==='task.expired'&&e.payload.id===task.id&&e.payload.epoch===first.epoch);
 assert(expiry); assert(released); assert(!after.some(e=>e.type==='task.released'&&e.payload.id===task.id)); assert(!after.some(e=>e.type==='task.expired'&&e.payload.id===control.task.id));
 const thread=await c.thread(task.id); assert.equal(thread.message.id,task.id); assert.equal(thread.message.text,'Original task'); assert(thread.replies.some(m=>m.id===reply.id&&m.text==='Ordinary progress message'));
 let lost; try{await first.renew(30)}catch(e){lost={status:e.status,code:e.code}} assert.equal(lost?.code,'claim_lost');
 console.log(JSON.stringify({firstEpoch:first.epoch,secondEpoch:second.epoch,waitMs:delay,expiredBeforeSuccessor:!!expired,readyBeforeSuccessor:beforeHasReady,expiredForExactFirstEpoch:!!expiry,controlReleaseForExactEpoch:!!released,originalRelease:false,controlExpired:false,originalRootAndReplyIntact:true,staleRenew:lost,secondActor:second.task.task?.claim?.actor??null}));
} finally {await backend.close()}
EOF
(cd "$scratch" && env -u BOARD_URL -u BOARD_TOKEN -u BOARD_PROFILE node spike.mjs)
```
