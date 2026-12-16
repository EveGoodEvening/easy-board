# Lease transport isolation preflight

**Preflight only; no lease-transport observation.** No Board SDK workflow was started. The reviewed fixture and its cleanup/accounting requirements have not been implemented or executed, so this is not EV06.lease-transport-local evidence and establishes no renewal, outage, expiry, successor, or control result.

A disposable child user/network namespace was available. The first command exited 0. In a separate disposable namespace, the second command brought up only its loopback interface and exited 0; its interface, address, and route listing contained only loopback and local routes. No host interface was changed, no external endpoint was contacted, and both foreground namespace commands exited. These checks establish that this namespace mechanism was available to those preflight processes, not that any later fixture has already met the review's exclusive-process and lifecycle requirements.

Reproduce the preflight on an authorized Linux host, without inherited credentials or network targets:

```sh
unshare --user --map-root-user --net -- true
unshare --user --map-root-user --net -- sh -c '
  command -v ip >/dev/null || exit 2
  ip link set lo up || exit
  ip -o link show
  ip -o address show
  ip -o route show table all
'
```

A fixture would need to run within its own freshly created namespace and verify its own exclusive loopback and lack of external routes before starting the SDK, rather than reuse these already-exited namespaces. It must implement all amendments in [the independent review](board-desk-lease-transport-plan-review.md), including bounded cancellation, ingress and socket joins, exact event and identity assertions, controls, natural process exit and scratch cleanup. The candidate handoff command is not approved as written.

A test-owned bound connection gate that retains port custody could conceptually prevent endpoint replacement and reject or drop connections before forwarding; unchanged gate ingress/forwarding accounting and joined accepted work would be necessary to establish non-commit. This is a different transport intervention from the reviewed close-listener recipe and its precise behavior, ownership isolation, SDK error mapping and cleanup have not been demonstrated or approved here.

## D34 coordinator execution: bounded local transport loss

The preceding section describes only the earlier preflight, not this later run. The coordinator ran a first fixture that failed at `seed-and-release-control`: it used unsupported `last` together with `wait` before establishing a startup cursor. It produced no task events or renewal observations. Its foreground status was 1; the wrapper reported natural Node exit, removed scratch and no unexpected output. Its one listener closed, two sockets joined, no handlers remained, backend closed, and final accepted/forwarded counts were 2/2. It is not lease evidence.

The corrected run below used Node `v24.22.3`, npm `12.2.2`, `@vercel/board` `0.57.0` from the delivery checkout, in the `492bfd0` product lineage. The coordinator identified the corrected fixture program by SHA-256 `2327f36fc9ecd6939516ac6851441870cb9b7c9422230d6c01074d1c6b57d6b7` and its wrapper by `70f5a4afd649ea9410b549a5675a301762dbf83c7125a3142eb909254ca89132`. The reported successful foreground status was 0, natural Node exit true, scratch removed and unexpected output false. These are coordinator-run observations, not a new execution by this document's author.

### Pin-accurate reproduction protocol

This is bounded pseudocode for the executed fixture, not a shell command or a reference to an ephemeral program. Run only in an authorized disposable environment; fail closed on any unproved isolation, deadline, assertion, cleanup or diagnostic output. No public endpoint, inherited credentials, insecure fallback or external state is needed.

1. Create mode-0700 scratch with private HOME, TMPDIR and XDG directories; link only the pinned checkout's modules. Start with an empty environment. Record the parent's network namespace, enter a fresh user namespace mapped to the caller and a fresh network namespace, bring up only loopback, and verify the new namespace differs from the parent, has only `lo`, loopback addresses and local loopback routes. No other listener-capable workload may share it. Execute one foreground Node process in that namespace. Check the Node and resolved package versions and that the package resolves to the designated checkout before importing.
2. Create `backend = local({ memory: true })` from `@vercel/board/backend-local`. Bind a test-owned HTTP server to `127.0.0.1` on an ephemeral port. Mount exactly `/api/board` using `board({ backend, url, basePath: '/api/board', authenticate })`; authenticate only a freshly generated in-memory credential against the fixture principal. Forward only `GET /api/board/me` and the exact target claim and renew POST paths to `serving.fetch(Request)`, rejecting other methods, paths, host headers, redirects and unexpected protocol upgrades. Bound request and bridge work to 3 seconds; track accepted sockets, forwarded requests, active handlers, client calls and timers.
3. Set the fixture-only `BOARD_URL` and `BOARD_TOKEN`, then create the separate HTTP client `board().as('first')`. Obtain `serving.as('seed')`, `serving.as('observer')` and `serving.as('successor')` from the single mounted Board, not a second `board({ backend })`. Assert HTTP `/me` returns the fixture principal and `first` profile, unauthenticated `/me` returns 401, and successor actor differs from the HTTP actor. Keep credential and claim token out of output.
4. Seed one ordinary message, then establish the opening tail using `observer.poll({ last: 1, all: true }, signal)` **without `wait`**. Assert the sole event is that message and retain its cursor. Thereafter scan with `observer.poll({ after: cursor, all: true, wait: 0 }, signal)`, advancing through ordered, non-regressing cursor pages until an unchanged empty page, bounded to 16 pages per scan. Create target with `seeder.tasks.create(channel, { text, noSync: true })`, then `seeder.reply(root.id, { text, noSync: true })`. Compare public `by.actor`, `by.principal`, `by.profile`, not nonexistent `author.id`; compare root and reply ID, thread, channel, `re`, `replyTo`, text, revision and `noSync` to the seed identity and original values. Read the thread using `thread(root.id, { after: root.id, limit: 1 })`, then `thread(root.id, { after: reply.id, limit: 1 })` to check the empty tail.
5. Create a distinct control task, `seeder.tasks.claim(control.id, { lease: 30 })`, then `controlClaim.release()`. Independently scan the release event and read its ready state. Claim the target via `client.tasks.claim(root.id, { lease: 30, signal })`, retain its epoch/token privately, and independently compare the claim event and detail actor, epoch and deadline.
6. Schedule ticks against the monotonic claim-observation time at 5-second intervals. On tick 1 send `client.request('/tasks/' + encodeURIComponent(root.id) + '/renew', { method: 'POST', headers: { 'content-type': 'application/json' }, body: encodedJSON({ epoch, token, lease: 30 }), signal })`. Require a non-aborted 200, same root/thread and actor/epoch, a later deadline bounded by send/receive wall times plus 30 seconds, one matching `task.renewed` event and matching independent detail. Check wall elapsed against monotonic elapsed within 100 ms at each mark.
7. Before tick 2, close the listener first, abort bridge work, destroy owned sockets and join their actual close events and all bridge handlers; leave the memory backend open. Snapshot accepted and forwarded counters. For each eligible tick, send the same public renewal with the retained epoch/token and full 3-second budget; require non-aborted `502 unreachable`, settlement and independent unchanged held detail before the extended deadline. Assert the listener remains closed, same process owns the isolated namespace, no sockets/handlers remain and both counters equal the outage snapshot. Stop scheduling when a full request budget no longer fits before the earlier of the derived monotonic lease end and 65-second overall budget. Abort/timeout or a mapped 502 after cancellation is inconclusive, not a qualifying failure.
8. Wait until both wall deadline and 30 monotonic seconds since the successful renewal send have elapsed, plus 250 ms. Independently list ready tasks and its continuation; require the exact target once and no next-page tasks. Scan for expiry before successor; if present, independently require persisted `ready` with null claim. Claim the same root through the distinct direct successor with `lease: 60`, require epoch exactly one greater, and recheck the full original history and successor actor. Scan ordered task events.
9. Rebind the same private port, verify the original HTTP identity through `/me` and actual forwarding, then send the retained old epoch/token renewal again. Require an actually forwarded `409 claim_lost`, unchanged successor claim and no extra target renewal/expiry/claim events. Stop future work, abort and join active calls, close listener and owned sockets/handlers, close backend, clear fixture environment and timers, then publish only after natural foreground exit and scratch removal. A 65-second lifetime budget and 3-second per-request deadlines apply; cleanup errors or leftover work fail the run.

### Observed sequence and limits

Opening cursor was `2`. Target root `3`, reply `5`, thread `3bdc0ef9-5047-4f27-8804-68d1b48f0322`; the original root/reply content and scalar author identity were checked throughout. Separate control task `6`, thread `1f3c8c60-a06f-42b0-993f-9c5406ef44c3`, had epoch-1 claim cursor `8` then explicit release cursor `9`, ready state and no expiry event. It is not the target expiry.

| Target event | Cursor | Epoch | Deadline |
| --- | ---: | ---: | --- |
| claimed | 11 | 1 | 2026-11-30T16:00:12.390Z |
| renewed | 12 | 1 | 2026-11-30T16:00:17.402Z |
| expired | 13 | 1 | — |
| successor claimed | 15 | 2 | 2026-11-30T16:01:17.662Z |

The one successful renewal extended the deadline by exactly **5.012 seconds**. It was sent at monotonic 5332.143 ms and received at 5344.426 ms; its event and independently read detail matched. Ingress closed at 5349.075 ms with accepted/forwarded counts 3/4. Five scheduled failures, ticks 2–6, settled without abort as `502 unreachable` at monotonic 10339.844, 15343.656, 20344.611, 25340.620 and 30336.817 ms, respectively. After each, an independent read still held epoch 1 at the extended deadline and counts remained 3/4. These counters cover this fixture bridge, not all native fetches globally. Tick 7 was not sent: its full 3000 ms budget did not fit before schedule end.

At monotonic 35590.373–35595.526 ms the observer read the target ready; expiry cursor 13 and persisted ready/null claim were observed **before** the successor began at 35598.733 ms. The successor read completed at 35604.153 ms. After private ingress was restored, the same old epoch/token actually reached the mounted backend and returned `409 claim_lost`; epoch 2 and original history remained intact. Closing cursor was `15`.

The successful run recorded two successful binds. Outage close joined one socket and zero handlers; final close joined two sockets and zero handlers; neither left sockets or handlers. Cleanup recorded no errors, closed backend, zero remaining clients and timers, and final accepted/forwarded counts 5/6. `activeClientsJoined: 0` is the final outstanding snapshot, not a count of all earlier completed calls. The wrapper reported natural exit and scratch removal; it does not independently prove anything about untracked processes beyond the fixture's isolation checks.

This is a local, fixture-scheduled **public HTTP** renewal and controlled private transport outage, not a stock CLI built-in heartbeat or killed runner. It does not establish hosted outage behavior, hosted authorization, real users, Desk/C8 UI display, or deployed latency. D25, D22, D23, Q5 and D24 remain unchanged.
