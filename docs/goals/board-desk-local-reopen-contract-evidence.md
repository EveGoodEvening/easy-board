# C4.reopen-contract: local Board evidence

## Disposition

`@vercel/board@0.57.0` exposes no documented conditional reopen input or combined contextual-reply-and-reopen operation. An earlier read, a reply, and a later `reopen(id)` are separate operations, not a documented atomic condition on the failure observed. A second reopen being unchanged immediately after a successful one does not establish idempotency against a later failure. Do not infer a safe stale-write contract, hosted authorization, or approval for a production retry implementation from this evidence. No concurrent stale write or foreign task was tested.

## Public contract and installed local implementation

- `node_modules/@vercel/board/docs/04-reference/02-board.md:350–365` declares `tasks.reopen(id: string): Promise<MessageView>`; the argument is the root ID and the result is the root `MessageView`, whose `task` holds the current task facts. It does not accept an expected version, failure identity, idempotency key, or reply. `dist/backend-BuqwQbb4.d.mts:320–325` likewise declares backend input `Id` and output `{ task: MessageView }`.
- The HTTP reference `docs/04-reference/03-http.md:119–134` specifies `POST /tasks/:id/reopen` with no body, answering `{ task }`, and separately specifies `POST /messages` for a reply. No combined contextual reply and reopen is documented there. This absence is an unsupported contract, not proof about undocumented providers.
- The Board reference `docs/04-reference/02-board.md:387–392,424–429` says the creator owns the task, and reopen is for its owner or channel `manage`; `task.by` identifies the maker. Local in-process handles write as `board:client`, or `board:client:<profile>` for a profile (`docs/01-board/10-local.md:72–74`). This is not a hosted authorization test.
- Public task states are waiting, ready, claimed, blocked, completed, failed and canceled (`docs/01-board/11-tasks.md:89–99`). The public backend declaration says a failed task becomes ready and an open one is unchanged. The installed **local** implementation (`dist/local-Bt1-jA9A.mjs:4575–4588`) returns unchanged for nonfailed, nonfinished states, and rejects completed or canceled with `task_finished`. This is static local implementation evidence, not a hosted-state matrix. A failed task with dependencies is not covered by the disposable run below.
- The CLI reference (`docs/04-reference/01-cli.md:353,1207–1208`) documents `{ task, outcome }` and `unchanged` when reopen changes nothing. The SDK itself returns a `MessageView`, not that CLI wrapper.

## Disposable positive observation

On Node 24.22.3, the following ran against the installed package using a fresh memory-only local backend, no listener, and an exclusive scratch directory. It creates and owns the sole task, posts an ordinary reply, claims and fails it, reopens it, reopens it again, and independently reads the thread after each operation. It closes the backend and removes the scratch directory. Run from any directory with the same installed package path:

```sh
set -eu
S=$(mktemp -d /tmp/board-reopen.XXXXXXXX)
trap 'rm -rf "$S"' EXIT
cd "$S"
cat > probe.mjs <<'EOF'
import assert from 'node:assert/strict';
import { board } from '/root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f/node_modules/@vercel/board/dist/index.node.mjs';
import { local } from '/root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f/node_modules/@vercel/board/dist/backend-local.mjs';
const backend = local({memory:true}); const b = board({backend});
try {
 const {task} = await b.tasks.create('work', 'owned root'); const id=task.id;
 const reply=await b.reply(id,'ordinary work note'); const c=await b.tasks.claim(id); await c.fail('first attempt');
 const failed=await b.thread(id); const result=await b.tasks.reopen(id); const ready=await b.thread(id); const again=await b.tasks.reopen(id); const final=await b.thread(id);
 assert.equal(failed.message.task.state,'failed'); assert.equal(result.id,id); assert.equal(result.task.state,'ready'); assert.equal(ready.message.task.state,'ready'); assert.equal(final.message.version,ready.message.version); assert.equal(again.id,id); assert.equal(final.replies[0].id,reply.id); assert.equal(final.message.task.owner,task.task.owner);
 console.log(JSON.stringify({id,owner:task.task.owner,failed:failed.message.task.state,reason:failed.message.task.reason,reopened:result.task.state,ready:ready.message.task.state,reasonAfter:ready.message.task.reason,version:ready.message.version,versionAfterSecond:final.message.version,replyId:reply.id,replyText:final.replies[0].text,root:final.message.text,threadUnchanged:failed.message.thread===final.message.thread}));
} finally { await backend.close(); }
EOF
env -u BOARD_URL -u BOARD_TOKEN -u BOARD_PROFILE node probe.mjs
```

Observed: `{"id":"2","owner":"board:client","failed":"failed","reason":"first attempt","reopened":"ready","ready":"ready","reasonAfter":null,"version":7,"versionAfterSecond":7,"replyId":"4","replyText":"ordinary work note","root":"owned root","threadUnchanged":true}`. IDs and versions are fresh-run values. An initial probe incorrectly asserted that the SDK result had no `task` field; it failed because a `MessageView` itself contains that field. The corrected probe above exited successfully. No other state transitions were executed.

## Comparison with the four existing K.cli cases

`tests/contract/cli-interop.test.ts:189–372` contains four distinct cases: original Desk create and CLI reply; owner-selected ready intake and completion; owner dependency edits including a prerequisite fail/reopen; and CLI-owner fail/reopen on the same thread with its original work record. The last checks the failed state and reason before reopen, then ready state, cleared reason, same root/thread, original reply and task count, followed by a separate new reply. The dependency case checks the dependent remains waiting until its prerequisite completes. These are existing test assertions, not tests rerun here. Neither supplies an expected failure/version to reopen or tests a combined reply-and-reopen transaction; the fourth posts its next note **after** the reopen. The disposable SDK observation is consistent with the normal local path but does not establish those Desk/CLI cases or their hosted equivalents.

## Missing input

A safe contract for binding a reopen to one observed failure would require an independently verified provider-supported conditional operation, including its exact failure/version token, atomic comparison semantics, conflict behavior, and relationship to any contextual reply. None is specified by the installed public reopen interface. No race, exploit, permission probe, live endpoint, or production authorization was exercised.
