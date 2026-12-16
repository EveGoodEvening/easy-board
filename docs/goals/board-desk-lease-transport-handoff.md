# EV06.lease-transport-local — live client, unavailable transport, same-Board handoff

**Static REPLAN under D34; not an executed experiment or implementation approval.** Inspected only the actual delivery checkout `/root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f`, the `492bfd0` delivery lineage and its later documentation, installed public Board documentation and installed source. The [ledger](board-desk.md), [delivery inventory](board-desk-delivery-evidence.md) and [P3-06 / EV06.lease overlay](board-desk-delivery-corrections.md) control. No runtime, provider, browser, process-kill, installation or Git operation was performed for this design.

## Decision

**The pin has a public same-Board composition; a fourth killed-runner attempt is unnecessary.** Use one finite Node process containing:

- One `local({ memory: true })`, bound to exactly one serving `board({ backend, url, basePath, authenticate })`.
- One test-owned `127.0.0.1` HTTP listener forwarding to that serving instance's public `fetch` handler. Close and later reopen this listener, not the backend.
- One ordinary Node `board()` HTTP client selected by `BOARD_URL`, with an explicit fixture-only `BOARD_TOKEN`. Keep that client, its epoch/token and the process alive throughout the outage.
- Independent observer and successor handles from the **serving instance** using `as()`. Their direct local reads and successor claim remain available while the HTTP listener is closed. They are separate callers of the actual Board, not a second store; local profiles are not independent hosted authorization principals.

Name the evidence **`EV06.lease-transport-local: scheduled public HTTP renewals, listener outage, successor history`**. The application of real-time scheduling to explicit renewal calls is owned by the fixture. It does **not** exercise `vb tasks run`, its one-third-lease scheduler, a production worker or actual autonomous work.

The renewal operation below deliberately uses documented `Board.request()` with the documented renewal HTTP body. `HeldTask.renew(lease)` is also public, but its pinned signature has no cancellation signal. Using `request(..., { signal })` for **both the successful and failed renewals** gives this finite fixture an ordinary public request deadline without modifying SDK methods, replacing fetch, or abandoning a pending operation through `Promise.race`. Do not claim coverage of the `HeldTask.renew` convenience method either.

This changes only the experimental mechanism. B-4.d/C-1.e still require actual lost renewals, authoritative expiry/requeue and an intact successor read. Manual never-renewed expiry remains a separate, already documented observation. C8 presentation, signed-in Desk readback, deployed EV06.lease and all hosted evidence remain separate.

## Pin-bound basis

All paths in this table are under the inspected checkout's `node_modules/@vercel/board/`. These are installed sources, not assertions about another release or the hosted provider.

| Source | Relevant public contract / inspected implementation |
| --- | --- |
| `package.json`, exports and bin | Exact `0.57.0`; Node requirement `>=22.18`. Project `package.json` selects Node `24.22.3` and npm `12.2.2`. Public imports used here are `@vercel/board` and `@vercel/board/backend-local`; installed `vb` is `dist/cli.mjs`. |
| `docs/01-board/10-local.md`, “Options”, “In tests”, “vb serve” | Official memory backend; process-local scheduler; `close()` at test end; Node `board()` at `BOARD_URL` reaches a locally served Board. Direct handles act as `board:client`, with local profiles. |
| `docs/01-board/01-mounting.md`, “Options”, “A handle on a board elsewhere”, “Callers of your own” | Public `fetch` handler, explicit serving `url` / `basePath`, custom fixture authentication, and normal Node HTTP client selected by `BOARD_URL`. `board({ fetch })` is **not** an alternate transport for `BOARD_URL`: that option concerns Vercel's API. `url` is the serving URL, not a client endpoint selector. |
| `dist/index.node.mjs`; `dist/server-BSexF7Bk.mjs:294–413,702–710,747–875,1114–1121` | The public Node entry selects HTTP when `BOARD_URL` is set. The HTTP backend captures that remote URL, forwards protocol calls over real fetch, and maps a non-response transport failure to `502 unreachable`. An explicit fixture `BOARD_TOKEN` avoids login/token minting. No watchers are configured here. |
| `dist/local-Gp8pqHSu.mjs:37–94` | One binding per local backend; actual memory store and scheduler are retained independently of the listener. `close()` stops its scheduler and closes the store, so calling it at outage time would invalidate this experiment. |
| `docs/04-reference/02-board.md`, “tasks”, “poll”, “thread”, “request” | `tasks.claim(id, { lease, signal })`; retained `{ epoch, token }`; `request(path, { method, body, headers, signal })`; `poll({ after, all, wait })`; thread traversal. Local leases are 30–3600 seconds. Claims by exact ID avoid a `--ready` owner-selection ambiguity. |
| `dist/client-B0DGOt7P.d.mts:138–156`; `dist/errors-BfMR39F0.mjs:1300–1345` | `renew(lease)` returns a **new** `ClaimedTask`; do not assume the old object's `until` mutates. Renewal is `POST /tasks/:id/renew` with the original `epoch`, `token`, and requested `lease`; response is `{ task, until }`. The public-request design uses that same documented operation. |
| `dist/exports-x-ioAfbp.mjs:6479–6526,6601–6628` | Public handles preserve `request` and its supplied signal through the normal in-process request pipeline to their backend; the HTTP backend then performs the actual network operation. No private `STOPPED_BY` hook is used. |
| `docs/04-reference/03-http.md`, “Tasks”, “Event feed”, “Event types” | `task.claimed` and `task.renewed` carry `id, epoch, until, by`; `by` is `{ actor, principal, profile }`. `all: true` is necessary for renewals. `task.expired` carries exact `id, epoch`, unlike explicit `task.released`. An expired lease is claimable and listed by `state: 'ready'` immediately, but persisted ready/expiry may be appended by the timer **or the next claim**. Use returned cursor continuation, not cursor arithmetic. |
| `docs/04-reference/01-cli.md`, “JSON output”, “tasks”; `docs/01-board/11-tasks.md` | Finite `tasks claim` and `tasks renew` retain the claim in private CLI state; JSON never exposes the token. `tasks run` additionally creates a work process, renews automatically and settles/releases on documented exits. Those are different lifecycle contracts. |

The generic HTTP prose also says leases are never below 300 seconds; its explicit local-backend paragraph, SDK task reference and [executed local lease observation](board-desk-local-lease-requeue-evidence.md) establish 30 seconds for this exact local pin. Use the actual returned deadline; do not apply the local minimum to hosted Board.

There is no need to import an unexported HTTP constructor. Although installed bundles contain `http` and a declaration comment mentions it, the inspected package exports do not publish `@vercel/board/backend-http`. Do not deep-import a hashed bundle or copy its transport. The documented Node `BOARD_URL` path is sufficient.

## Concrete finite reproduction design

The block below is a complete **unexecuted candidate recipe**, for independent review before any later run. It writes only private scratch, imports the already-installed pin, runs one process and removes its scratch. No new service, permanent runner, test file, build, download or app change is required. The HTTP listener is an ephemeral test fixture, never a publicly bound service. A successful later run must retain the sanitized result and actual command; this document supplies no result.

The two five-second explicit renewal opportunities are intentional: the first succeeds, the second must fail **while the renewed lease is still live**. Keep making the same bounded ordinary renewal request every five real seconds during the remaining outage. A late request after expiry alone does not pass. All invocations use the same retained client and immutable renewal body, not an outage branch that skips the send.

```sh
umask 077
checkout=/root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f
scratch=$(mktemp -d /tmp/desk-lease-transport.XXXXXXXX) || exit 1
trap 'rm -rf "$scratch"' EXIT
ln -s "$checkout/node_modules" "$scratch/node_modules" || exit 1
mkdir "$scratch/home" "$scratch/config" "$scratch/cache" "$scratch/data" "$scratch/state" "$scratch/tmp" || exit 1
cat > "$scratch/lease-transport.mjs" <<'JS'
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { board } from '@vercel/board';
import { local } from '@vercel/board/backend-local';

let stage = 'pin';
let result;
const witness = { events: [], failedRenewals: [] };
const scalar = value => typeof value === 'string' ? value : null;
try {
  assert.equal(process.version, 'v24.22.3');
  const require = createRequire(import.meta.url);
  const pin = JSON.parse(await readFile(require.resolve('@vercel/board/package.json'), 'utf8'));
  assert.equal(pin.version, '0.57.0');
  const started = performance.now();
  const pid = process.pid;
  const credential = randomBytes(32).toString('base64url');
  const backend = local({ memory: true });
  const pending = new Set();
  const sockets = new Set();
  let serving;
  let forwarded = 0;
  let bridgeFailed = false;
  const basePath = '/api/board';
  let url;
  const bridge = createServer({ requestTimeout: 3000, headersTimeout: 3000,
    connectionsCheckingInterval: 100 }, (req, res) => {
    const job = (async () => {
      if (!serving || !(req.url === basePath || req.url.startsWith(`${basePath}/`))) {
        res.writeHead(404).end(); return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const headers = new Headers();
      for (const [name, values] of Object.entries(req.headersDistinct))
        for (const value of values) headers.append(name, value);
      forwarded++;
      const response = await serving.fetch(new Request(new URL(req.url, url), {
        method: req.method, headers,
        ...(body.length ? { body } : {}), signal: AbortSignal.timeout(3000),
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => {
      bridgeFailed = true;
      res.destroy();
    });
    pending.add(job);
    void job.then(() => pending.delete(job));
  });
  bridge.setTimeout(3000);
  bridge.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  const listen = async port => {
    const listening = once(bridge, 'listening');
    bridge.listen(port, '127.0.0.1');
    await listening;
  };
  const closeTransport = async () => {
    const joined = [...sockets].map(socket => once(socket, 'close'));
    const closed = bridge.listening
      ? new Promise((resolve, reject) => bridge.close(error => error ? reject(error) : resolve()))
      : Promise.resolve();
    bridge.closeAllConnections();
    for (const socket of sockets) socket.destroy();
    await Promise.all([closed, ...joined]);
    await Promise.all([...pending]);
    assert.equal(sockets.size, 0);
    assert.equal(pending.size, 0);
  };
  const bounded = () => {
    assert(performance.now() - started < 65000, 'fixture budget exceeded');
    assert(!bridgeFailed, 'bridge handler failed');
  };
  const by = value => {
    assert(value && typeof value.actor === 'string' && typeof value.principal === 'string');
    assert(value.profile === null || typeof value.profile === 'string');
    return [value.actor, value.principal, value.profile];
  };
  const content = message => ({ id: message.id, thread: message.thread,
    channel: message.channel, re: message.re, replyTo: message.replyTo,
    text: message.text, revision: message.revision, author: message.author.id,
    noSync: message.noSync });
  try {
    stage = 'bind';
    await listen(0);
    const port = bridge.address().port;
    url = `http://127.0.0.1:${port}${basePath}`;
    serving = board({ backend, url, basePath,
      authenticate: ({ credential: sent }) => sent === credential
        ? { id: 'local:lease:client', kind: 'person', handle: 'lease-client' } : null });
    process.env.BOARD_URL = url;
    process.env.BOARD_TOKEN = credential;
    const client = board().as('first');
    const observer = serving.as('observer');
    const successor = serving.as('successor');
    const seeder = serving.as('seed');
    const identity = by(await client.me());
    const denied = await fetch(`${url}/me`, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    await denied.arrayBuffer();
    assert.equal(denied.status, 401);
    let cursor = (await observer.poll({ last: 1, all: true })).cursor;
    const events = [];
    const seen = new Set();
    const scan = async () => {
      for (let page = 0; page < 16; page++) {
        bounded();
        const answer = await observer.poll({ after: cursor, all: true, wait: 0 }, AbortSignal.timeout(3000));
        for (const event of answer.events) {
          assert(!seen.has(event.cursor), 'duplicate event cursor');
          seen.add(event.cursor); events.push(event);
          if (event.type.startsWith('task.')) witness.events.push({
            cursor: event.cursor, type: event.type, id: scalar(event.payload.id),
            thread: scalar(event.payload.thread),
            epoch: Number.isSafeInteger(event.payload.epoch) ? event.payload.epoch : null,
            until: scalar(event.payload.until),
            ...(event.payload.by ? { by: {
              actor: scalar(event.payload.by.actor), principal: scalar(event.payload.by.principal),
              profile: scalar(event.payload.by.profile),
            } } : {}),
          });
        }
        if (answer.cursor === cursor) return;
        cursor = answer.cursor;
      }
      assert.fail('event scan did not reach an unchanged closing cursor');
    };
    const channel = 'lease-transport';
    const { task: root } = await seeder.tasks.create(channel, { text: 'Lease transport root', noSync: true });
    const reply = await seeder.reply(root.id, { text: 'Original ordinary work record', noSync: true });
    const expectedContent = [content(root), content(reply)];
    witness.target = { root: root.id, thread: root.thread, reply: reply.id, channel };
    const readHistory = async handle => {
      const firstPage = await handle.thread(root.id, { after: root.id, limit: 1 });
      assert.equal(firstPage.replies.length, 1);
      assert.deepEqual([content(firstPage.message), content(firstPage.replies[0])], expectedContent);
      const end = await handle.thread(root.id, { after: reply.id, limit: 1 });
      assert.equal(end.replies.length, 0);
      return firstPage.message.task;
    };
    const { task: control } = await seeder.tasks.create(channel, 'Explicit lease-release control');
    const controlClaim = await seeder.tasks.claim(control.id, { lease: 30 });
    await controlClaim.release();
    await scan();
    assert(events.some(e => e.type === 'task.released' && e.payload.id === control.id && e.payload.epoch === controlClaim.epoch));
    const releasedControl = (await observer.thread(control.id)).message.task;
    assert.equal(releasedControl.state, 'ready');
    assert.equal(releasedControl.claim, null);

    stage = 'claim';
    const first = await client.tasks.claim(root.id, { lease: 30, signal: AbortSignal.timeout(3000) });
    const clock = performance.now();
    const firstUntil = Date.parse(first.until);
    witness.first = { epoch: first.epoch, until: first.until };
    assert(Number.isFinite(firstUntil) && firstUntil > Date.now());
    const firstRead = await readHistory(observer);
    assert.equal(firstRead.state, 'claimed');
    assert.equal(firstRead.epoch, first.epoch);
    assert.equal(firstRead.claim.actor, identity[0]);
    assert.equal(firstRead.claim.until, first.until);
    await scan();
    const claimed = events.find(e => e.type === 'task.claimed' && e.payload.id === root.id && e.payload.epoch === first.epoch);
    assert(claimed);
    assert.deepEqual(by(claimed.payload.by), identity);
    assert.equal(claimed.payload.until, first.until);
    assert.equal(claimed.payload.thread, root.thread);
    const renewPath = `/tasks/${encodeURIComponent(root.id)}/renew`;
    const renewBody = new TextEncoder().encode(JSON.stringify({ epoch: first.epoch, token: first.token, lease: 30 }));
    const renew = () => client.request(renewPath, { method: 'POST', body: renewBody,
      headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(3000) });
    const atTick = async number => {
      const target = clock + number * 5000;
      await sleep(Math.max(0, target - performance.now()));
      assert(performance.now() - target < 2000, 'missed scheduled renewal opportunity');
      bounded();
    };

    stage = 'successful-renewal';
    await atTick(1);
    assert(Date.now() < firstUntil);
    const response = await renew();
    const renewed = await response.json();
    assert.equal(response.status, 200);
    const until = Date.parse(renewed.until);
    witness.renewedUntil = renewed.until;
    assert(Number.isFinite(until) && until > firstUntil && until > Date.now());
    assert.equal(renewed.task.id, root.id);
    assert.equal(renewed.task.task.epoch, first.epoch);
    await scan();
    const renewal = events.find(e => e.type === 'task.renewed' && e.payload.id === root.id && e.payload.epoch === first.epoch);
    assert(renewal);
    assert.deepEqual(by(renewal.payload.by), identity);
    assert.equal(renewal.payload.until, renewed.until);
    assert.equal(renewal.payload.thread, root.thread);
    const live = await readHistory(observer);
    assert.equal(live.state, 'claimed');
    assert.equal(live.epoch, first.epoch);
    assert.equal(live.claim.actor, identity[0]);
    assert.equal(live.claim.until, renewed.until);

    stage = 'transport-outage';
    await closeTransport();
    const atClose = forwarded;
    assert(Date.now() < until && performance.now() - clock < 9000);
    const failedTicks = [];
    for (let tick = 2; Date.now() + 8000 < until; tick++) {
      await atTick(tick);
      if (Date.now() + 3000 >= until) break;
      const failed = await renew();
      const failure = await failed.json();
      witness.failedRenewals.push({ tick, epoch: first.epoch, status: failed.status,
        code: scalar(failure.error?.code), beforeExpiry: Date.now() < until });
      assert.equal(failed.status, 502);
      assert.equal(failure.error.code, 'unreachable');
      assert(Date.now() < until, 'only a post-expiry failure was observed');
      assert.equal(process.pid, pid);
      assert.equal(bridge.listening, false);
      assert.equal(forwarded, atClose);
      const stillHeld = await readHistory(observer);
      assert.equal(stillHeld.state, 'claimed');
      assert.equal(stillHeld.epoch, first.epoch);
      assert.equal(stillHeld.claim.actor, identity[0]);
      assert.equal(stillHeld.claim.until, renewed.until);
      failedTicks.push(tick);
    }
    assert(failedTicks.length >= 2, 'need repeated real failed renewals while alive');
    await sleep(Math.max(0, until - Date.now() + 250));

    stage = 'expiry-and-successor';
    bounded();
    const ready = await observer.tasks.list({ channel, state: 'ready', limit: 100 });
    assert(ready.tasks.some(t => t.message.id === root.id && t.message.channel === channel));
    // Only two fixture tasks exist: prove this is the complete ready page.
    assert.equal((await observer.tasks.list({ channel, state: 'ready', limit: 100, after: ready.cursor })).tasks.length, 0);
    await scan();
    const before = events.find(e => e.type === 'task.expired' && e.payload.id === root.id && e.payload.epoch === first.epoch);
    const preSuccessor = await readHistory(observer);
    if (before) {
      assert.equal(preSuccessor.state, 'ready');
      assert.equal(preSuccessor.claim, null);
    }
    const second = await successor.tasks.claim(root.id, { lease: 60, signal: AbortSignal.timeout(3000) });
    assert(second.epoch > first.epoch);
    const secondIdentity = by(await successor.me());
    assert.notEqual(secondIdentity[0], identity[0]);
    const after = await readHistory(successor);
    assert.equal(after.state, 'claimed');
    assert.equal(after.epoch, second.epoch);
    assert.equal(after.claim.actor, secondIdentity[0]);
    assert.equal(after.claim.until, second.until);
    await scan();
    const expiry = events.find(e => e.type === 'task.expired' && e.payload.id === root.id && e.payload.epoch === first.epoch);
    const newClaim = events.find(e => e.type === 'task.claimed' && e.payload.id === root.id && e.payload.epoch === second.epoch);
    assert(expiry && newClaim);
    assert.equal(expiry.payload.thread, root.thread);
    assert.equal(newClaim.payload.thread, root.thread);
    assert.deepEqual(by(newClaim.payload.by), secondIdentity);
    assert.equal(newClaim.payload.until, second.until);
    assert(events.indexOf(claimed) < events.indexOf(renewal));
    assert(events.indexOf(renewal) < events.indexOf(expiry));
    assert(events.indexOf(expiry) < events.indexOf(newClaim));

    stage = 'reopen-same-transport';
    // Same listener, exact port, same serving instance; fail on EADDRINUSE.
    await listen(port);
    assert.deepEqual(by(await client.me()), identity);
    const stale = await renew();
    const staleBody = await stale.json();
    assert.equal(stale.status, 409);
    assert.equal(staleBody.error.code, 'claim_lost');
    const unchanged = await readHistory(successor);
    assert.equal(unchanged.state, 'claimed');
    assert.equal(unchanged.epoch, second.epoch);
    assert.equal(unchanged.claim.actor, secondIdentity[0]);
    assert.equal(unchanged.claim.until, second.until);
    await scan();
    const targetEvents = events.filter(e => e.payload.id === root.id && e.type.startsWith('task.'));
    assert.equal(targetEvents.filter(e => e.type === 'task.renewed').length, 1);
    assert.equal(targetEvents.filter(e => e.type === 'task.expired').length, 1);
    assert.equal(targetEvents.filter(e => e.type === 'task.claimed').length, 2);
    const permitted = new Set(['task.created', 'task.ready', 'task.claimed', 'task.renewed', 'task.expired']);
    assert(targetEvents.every(e => permitted.has(e.type)), 'release/finish/other transition substituted for expiry');
    assert(!events.some(e => e.type === 'task.expired' && e.payload.id === control.id && e.payload.epoch === controlClaim.epoch));
    bounded();
    result = { evidence: 'EV06.lease-transport-local', sdk: pin.version,
      renewal: 'scheduled public HTTP operation, not built-in scheduler',
      firstEpoch: first.epoch, nextEpoch: second.epoch,
      successfulRenewals: 1, failedTicks, readyBeforeSuccessor: true,
      expiryFirstObserved: before ? 'before-successor' : 'after-successor',
      orderedExpiry: true, historyPreserved: true, staleRenewal: '409 claim_lost',
      noReleaseOrFinish: true, elapsedMs: Math.round(performance.now() - started), witness };
  } finally {
    // No release/finish/cancel in cleanup, on the success or failure path.
    try { await closeTransport(); } finally { await backend.close(); }
    delete process.env.BOARD_URL;
    delete process.env.BOARD_TOKEN;
  }
  console.log(JSON.stringify(result));
} catch {
  // Do not print an exception, request, proof token or raw Board response.
  console.error(JSON.stringify({ evidence: 'EV06.lease-transport-local', failedStage: stage, witness }));
  process.exitCode = 1;
}
JS
(cd "$scratch" && env -i PATH="$PATH" LANG=C.UTF-8 \
  HOME="$scratch/home" TMPDIR="$scratch/tmp" \
  XDG_CONFIG_HOME="$scratch/config" XDG_CACHE_HOME="$scratch/cache" \
  XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state" \
  node lease-transport.mjs)
```

### Execution and evidence constraints

- **Review before execution.** This is a static candidate, not a fourth spike already run. Any empirical mismatch is a failed stage with retained limitations, not permission to change the oracle, silently switch mechanisms or claim a pass. No claim is made that this unexecuted recipe has proved all cleanup paths.
- **Identity and binding:** leave `BOARD_URL` and the fixture credential stable for the lifetime of the HTTP client. No ambient `VERCEL_*`, `BOARD_*`, GitHub Actions, proxy variables, user HOME or project link are inherited by the Node command. No credential lookup/minting, hosted fallback, redirecting bridge, imported internal constructor or second bind of `backend` is allowed. The credential is generated in memory and never logged; it is only a fixture authenticator, not a real principal proof.
- **Manual real scheduling:** successful and failed renewals use the same public method, exact URL, original epoch/token and payload. This is not a mocked failure, changed SDK method, skipped heartbeat, fake clock or merely stopped timer. Independent public reads establish the same still-live claim during the outage. Require the exact matching renewed event and a strictly later deadline before closing the listener.
- **Closure is not a Board operation:** finish the successful renewal and drain handler work, close accepting transport and its owned sockets, then join those closes and pending handlers. Keep the local backend/scheduler alive. The bridge has no task logic, disconnect callback mutation, graceful worker shutdown, release, finish, block or cancel. If an in-flight call has not settled, do not label its absence from the event log proof of nonapplication.
- **Negative renewal evidence is bounded:** a closed listener, unchanged forwarding count, real `502 unreachable` from the ordinary subsequent renewal and a still-running caller establish the outage path. An aborted/timed-out call, 401/403, `claim_lost` before the handoff, or an unexpected response is not a transport-loss pass. A complete public log scan must contain exactly the original successful renewal and none later through successor read and stale-renewal rejection. This is no-success evidence for the captured interval, not a promise about all future time.
- **Event admission:** compare `by.actor`, `by.principal`, `by.profile` as values, never decoded-object identity; additionally bind exact root/thread/epoch/deadline. Begin the continuation cursor before writes; `all: true`, ordered pages and an unchanged closing cursor cover the interval. Do not use a last-N snapshot to prove absence, parse cursors as numbers, compare them with timestamps, or read private tables. Preserve sanitized event type/order/epoch/deadline facts if a later implementation adds diagnostics; never serialize the lease token.
- **Lazy expiry:** ready-list inclusion is required before the successor. Only an actual pre-successor expiry plus independently read ready/no-claim supplies intermediate persisted-ready evidence. Otherwise accept only the public sequence old claim → matching renewal → exact old-epoch expiry → higher-epoch claim. Report “first observed after successor,” not “the claim definitely appended it.” No inferred ready chip/C8 notice from the query or the outage.
- **History:** compare root and reply identity, thread/channel/parent, text, author and content revision, not the mutable task state or message version as a whole. Fetch through the successor handle, including the end of the reply page. This fixture has an ordinary reply, not a fabricated typed progress/approval message. History is retained, but no agent execution or attribution claim follows.
- **Controls:** distinct actual lease-release root/event; no-token `/me` rejection; exact current claim while transport is down; independent ready enumeration; reopened exact listener and original-client read; old-epoch renewal rejected after the successor; no release, completion, failure, cancellation, block/unblock, reopen or edit replacing target expiry. Explicit lease release on the other root is not Q5 approval release.
- **Bounds and ownership:** one process, no subprocesses, signals, process groups, detached workers, watchdog kill or supervisor. Three-second public HTTP deadlines; real 30-second local lease; intended roughly 35-second success path; a 65-second fixture budget, not a Board SLA. Clear/join owned transport work before `backend.close()`, on setup and assertion failure too. No promise that a deadline cancels undocumented internal work. A hung/unjoined operation is failed evidence, not a passing exit or grounds to restart the old kill spike.
- **Resources:** no browser, Electron/emulator or expected >2 GiB work is needed. If later preparation introduces any such work, it requires separate approval and `~/.omp/bin/heavy-gate -n 1 -m 6G -- <cmd>`; finite gated Bash uses `async:true, timeout:0`, no wrapping `timeout`. Before fan-out check `free -m` and gate `--status`; at most two machine-wide browser slots, preferably one serial verifier with joined closure. This design authorizes no fan-out, public listener or deployment.

## Finite stock CLI commands are a different alternative

The normal pin can retain a lease across **finite**, normally joined invocations:

```text
node <installed manifest bin.vb> --url <owned loopback URL> --as first --json tasks claim <exact root ID> --lease 30s
node <same installed bin.vb> --url <same URL> --as first --json tasks renew <same root ID> --lease 30s
```

The executable must be resolved from the already-installed `@vercel/board/package.json` `bin.vb`, as the existing [CLI interop contract](../../tests/contract/cli-interop.test.ts) does; never `npx` with possible download or an unrelated globally installed `vb`. Keep the exact URL/profile and one private `XDG_CONFIG_HOME` across invocations. The documented CLI claim file retains the token; normal command exit does not settle the task. Do **not** parse the private claim file to make a new handoff mechanism, expect the token in JSON, or echo it. The next finite renewal command consumes its own retained proof normally.

At most one CLI child exists at a time; the finite parent joins it normally before closing/reopening the transport or advancing. It has no supplied work command and thus is **not** the two-process `tasks run -- <cmd>` topology. It need not solve descendant reaping. Nevertheless, separate finite commands do not prove one CLI process remained alive across the outage. That evidence would belong to the persistent scheduling parent, not a nonexistent surviving CLI worker. This alternative is **not selected** because the single-process SDK client is smaller and directly meets the live-client condition. A future controlled child, if needed for environment isolation, must contain only that finite SDK program, have no descendants and join normally; no kill-based recovery is approved here.

## Preserved failures and Discards

[The original runner evidence](board-desk-local-runner-lease-evidence.md) remains intact. D34's three rounds are not three successful lease observations:

1. The first scratch parse failed before any Board/child existed. The corrected first observation reached its 25,182 ms timeout without a **qualifying comparison**, not proof of no actual renewals. It compared separately decoded `by` objects by JavaScript identity; the discarded event stream cannot resolve what happened. No post-renewal stop, observer branch, expiry, ready state or successor proof was reached.
2. Cleanup killed and joined only the direct CLI PID. The worker/group verification was behind the failed assertion; neither the worker nor the full group was independently joined. A 75-second self-exit timer and another 55-second wait did not verify worker exit. The corrective proposal was **not run** because a verified all-failure-path supervisor was not established. API presence (`pidfd_open`, `waitid`, `P_PIDFD`) was not such proof.
3. The standalone credential-free subreaper preflight **did** demonstrate subreaper set/get, owned parent/worker identities, pidfds, direct-parent kill, natural worker exit, both reaped and `ECHILD` on successful setup. Its exception path did not drain spawned processes. It therefore established exercised Linux support, **not** safe teardown for every setup failure, and started no new Board renewal/expiry workflow.

Do not rewrite that limitation as an OS outage, missing kernel facility, observed transport loss or observed expiry. No historical PID/group is to be inspected or signaled. D34 retires the killed-runner mechanism; no product code existed to revert. The already recorded [manual lease observation](board-desk-local-lease-requeue-evidence.md) and [separate signed-in readback contract](board-desk-lease-readback-plan-review.md) keep their narrower credit.

All prior ledger/review **Discard** dispositions remain where recorded; none is reopened, silently accepted or erased by this document. In particular, reject again: decoded-object equality as an actor oracle; TERM/INT or normal work-child exit as lost-renewal evidence; killing only the work child as an expiry experiment; manual never-started renewals described as a stopped heartbeat; a disconnected browser, no online agent or `ready` alone described as the cause; same-local-profile checks sold as hosted authorization; and a fake expiry, forced state, private-store snapshot or deadline-only claim of settlement. Existing unrelated Discards and D24's LC.files/N3 exclusion remain untouched.

## Separate true hosted input and acceptance ceiling

A successful later local run would establish only: a real local HTTP client acquired and extended this exact lease; its endpoint became unavailable while it stayed alive and attempted renewals; no further successful renewal appears in the covered Board log; Board expired that epoch, admitted a higher one and preserved the original record. It would not establish any production clause in full.

True deployed EV06.lease still requires separately authorized X2/X3/X4/Q9 inputs:

- Exact immutable hosted installation/team/Board endpoint, selected runtime and compatible SDK/CLI release; approved harmless task, data, operation limits and budget.
- Real independently authenticated claimant, observer and successor with demonstrated current effective access to that same Board. Fixture `authenticate`, `local()` profiles and Desk project ownership are not substitutes.
- A supported, operator-authorized way to interrupt **only the claimant's real route** while keeping it alive and independent observers connected, with no disconnect-triggered settlement/release or unrelated external impact. If not available, record that exact missing access/control; do not invent it from this loopback listener.
- Provider-supported complete event observation/pagination retaining renewed `id/epoch/until/by`, exact old-epoch expiry and subsequent claim; actual granted lease bounds, time basis and runtime lifecycle. Local wire/source behavior does not establish a hosted lossless reader or latency guarantee.
- Actual preserved history through the successor, deployed authorized Desk observation/recovery where required, and separately reviewed C8 cause admission. Full B-4 additionally needs the declared deployment/load and timestamped ≤5-second mutation-to-render evidence, not this local elapsed time.

**D25** still governs project attribution, protected human evidence and independent current team + roster + exact-space admission. **D22/D23** still limit the unactivated protected journal design; no new store or durable authority is introduced. **Q5** still prohibits unconditional automatic exact-hold release; ordinary lease expiry is not an approval-resume workaround. **D24** still defers the narrow diagnostic/repair and forbids resuming LC.files/N3 here. No provider calls, credentials, grant changes, external state changes, deployment or acceptance upgrade follow from this design.

## Static verification boundary

Cross-checked the public import/export, environment selection, single local binding, public request/renewal shapes, scalar event identity, real lease bounds, cursor continuation, lazy expiry and finite-CLI claim retention against the installed pin and the existing documents cited above. The candidate command and all claimed observations remain **unexecuted**. Independent plan review and an authorized, actually recorded run are the next evidence steps; no existing failed observation is promoted to a pass.
