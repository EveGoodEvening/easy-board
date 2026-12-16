# C8: an observed local requeue notice

Status: **design candidate; independent plan review required.** Static inspection only, in the actual delivery checkout `/root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f` on the stated `492bfd0` product lineage and subsequent delivery work. This document changes no ledger status, code, test, dependency, provider state or acceptance result.

## 1. Decision and boundary

**The pinned local source can supply the evidence. Today's projected facts cannot.** Implement a narrowly scoped, freshly authorized observation on the real Home/Space cards and request detail, after extending the existing local read boundary to preserve an applied lease-ending event and its exact epoch. Do not infer it in the renderer from `ready`, a missing claimant, a deadline, a failed renewal or assistant presence.

This is canvas **C8**, not requirement **C-8** dependency editing. Its accounting is local support for P3-06's B-4.d/C-1.e and `EV06.lease`; the registered deployed selector remains open. The [manual lease spike](board-desk-local-lease-requeue-evidence.md) and [readback review](board-desk-lease-readback-plan-review.md) supply the starting evidence, not a shipped notice. Keep that reviewed single-file manual readback cut separate: its status/history assertions neither implement nor pass this new consumer.

Recommended next cut is actual-source acquisition → current-root qualification → the ordinary authorized read → a factual notice. It is not a background wait service, a list of all Board events, a second task database, a production dead-runner detector, or an automatic task operation. A fresh page can reconstruct a notice from sufficient retained Board history without having watched the old claim. A fresh page missing the required history displays **no positive notice**.

D25's current team eligibility, approved Desk roster, exact space audience and Board-rights cap remain mandatory. D22/D23 authorize no storage for this feature; Q5 still forbids unconditional approval release, first send included. D24, LC.files and N3 are untouched. No new account, provider registration, credential collection, deployment or hosted reader is proposed.

## 2. Inspected evidence and the missing projection

| Actual source | What it supplies; limit |
| --- | --- |
| Installed `@vercel/board` [manifest](../../node_modules/@vercel/board/package.json), version `0.57.0`; [HTTP tasks/event reference](../../node_modules/@vercel/board/docs/04-reference/03-http.md) | `task.expired` identifies `id`, `thread`, `epoch`; `task.released` is a different event, also carrying `by`. Expiry can be logged by the timer or with the next claim. A ready-list result can precede the persisted ready label. |
| [Public Board reference](../../node_modules/@vercel/board/docs/04-reference/02-board.md), Live / poll | Explicit continuation returns event after-views. `last` instead returns bounded newest history with current views and omissions; it is not the proof reader. |
| Public `Task` / `TaskView` / `BoardEventView` in [installed declarations](../../node_modules/@vercel/board/dist/routes-CSnxZyyb.d.mts) | `task.epoch` is separate from `task.claim`; the public claim contains `actor` and `until`, not a token. An ended epoch remains on the task after `claim` becomes null. |
| Pin's `foldMessages` / `foldTask` in [installed local folds](../../node_modules/@vercel/board/dist/sql-CvBbb5Ui.mjs) | An effective event sets root `version` to its event index. Expired/released changes only a claimed task at the matching epoch, to ready with null claim. Claim requires ready and exactly the next epoch. Task events can otherwise be no-ops. `revision` is not the task-transition counter. Inspect these semantics; do not call internal folds or copy them into Desk. |
| Pin's expiry/claiming paths in [local implementation](../../node_modules/@vercel/board/dist/local-Bt1-jA9A.mjs) | Old renewal timers do not themselves establish expiry. A claim on a lapsed claim can append old expiry then new claim together. No guaranteed intermediate ready page follows. |
| [`local-reader.ts`](../../src/server/board/local-reader.ts): `decodeEvent`, `taskFacts`, `bindLocalBoardReader` | Already requests the right exact-channel continuation. However, decoded feed entries retain kind/index and identity/version witnesses, **not lease payload epoch or lease after-state**. `taskFacts` retains claimant but drops epoch and claim deadline. A small actual-source extension is needed. |
| [`events.ts`](../../src/server/board/events.ts), [`read-model.ts`](../../src/server/board/read-model.ts) | Three-poll budget, transactional admission, projection watermark before task selection, complete fresh traversal, unchanged closing scan, persistent veto evidence and `isCurrent` already exist. `LocalBoardReady` currently has only cursor/batch, not a transition proof. |
| [`desk-routes.ts`](../../src/server/desk-routes.ts): `readerFor`, `appendRequests`, final publication fences; [`desk-html.ts`](../../src/server/desk-html.ts): `Summary`, `renderCard`, `detailPage` | Source/policy-bound real reads and the intended consumers exist. Status/history/claim display is not an expiry notice. Home currently supplies `presence: 'unknown'`; its unknown-presence copy is not evidence of an empty agent census. |

The [I1bw contract](board-desk-i1b-replan.md) deliberately makes the feed a veto/invalidation source, not a substitute for live body fields. **Review must explicitly approve one narrow extension:** an admitted public event may supply the historical *cause* of this notice, only after joining an independently read current root. Feed after-views still cannot supply the title, current state, claimant display, result, reply, work note or attachment. No general event-to-timeline conversion is allowed.

The necessary APIs and fields are already inspectable and callable locally. Missing Desk projection/test work is **not an external blocker**. A demand for independent cryptographic completeness, real truncated-log recovery, hosted principals or deployed liveness would be a different boundary (§9).

## 3. Exact proof and currentness

### 3.1 Acquisition and source binding

Use the existing registered local SDK source, not a new `board({ backend })`, global SDK handle or browser query. Keep the existing acquisition precisely:

`source.poll({ channel: approvedSpace.id, after: String(cursor), all: true, wait: 0 })`

Continue by each returned scan cursor, including advancing empty pages. Retain the exact channel, 200-index source window, canonical local index checks, whole-page validation, sorting/duplicate reconciliation and three-call budget. Never use `last`, implicit head, `re`-only broad acquisition, a channel subtree, an unfiltered actor feed, a private store, synthetic event or claim receipt as the production proof.

The evidence association is `(registered source identity, Board/policy binding, exact channel, root ID, thread ID, task epoch)`. Event payload ID/thread, root after-view identity and the independently read root must agree. A numeric root/epoch from another Board or a publication under a retired policy cannot transfer the proof.

Extend raw admission with the public task epoch and claim deadline, and the small lease-event payload subset needed below. Epoch is a safe nonnegative integer on a task and positive on a claim event; deadline is a valid supplied timestamp. Require the documented null/object distinction for claim. Do not copy or log tokens. New consumed fields participate in equal-version/equal-cursor conflict checks; duplicate pages cannot choose a different epoch or cause by arrival order. Malformed required pin fields are typed admission failure, not ordinary missing-history uncertainty.

### 3.2 One disposable evidence record per root

Keep at most one current claim witness, one immediately preceding lease-ending witness, and the latest corroborating root-view stamp per root, inside the existing reconciler's lifetime. These are cursors, exact associations and the task lease tuple needed to compare evidence, not root text or a history of every event. No durable store, journal row, browser storage, independent task state machine or mutation capability. Losing this data loses only the optional notice; Board remains the authority for the request.

Stage this record with the page, commit it only with that page's already-approved guard/checkpoint transaction, and bind the qualified result to the admitted `LocalBoardReady` object. All validation that can reject a page must finish before any guard, cursor or positive-evidence mutation. Candidate traversal failure does not promote a notice or discard existing deletion vetoes. A result is publishable only while the ordinary `isCurrent(result)` and authorization fences still hold.

Use public after-views to recognize observations, not a reimplementation of Board's transition engine:

1. **Old claim witness.** An admitted `task.claimed` at index `C` has a live exact root, `root.version === C`, `state === 'claimed'`, payload/task epoch `e`, and claim actor/deadline matching the claim event's public values. A renewal or a current ready chip cannot invent this missing claim event.
2. **Renewal of that claim.** An effective `task.renewed` must match the same epoch and observed holder, with payload deadline matching its after-view. Update the observed deadline/root stamp, not the claim's identity. Do not assume the renewal's `by` proves a human or use elapsed time as expiry evidence.
3. **Exact ended lease.** An admitted `task.expired` or `task.released` at `E > C` must name that same root/thread/epoch. Its live after-view must have `version === E`, `state === 'ready'`, `task.epoch === e` and `claim === null`. Only then retain cause `expired` or `released`. Merely accepting a structurally legal task event with `version < E` is **not** evidence that its transition happened.
4. **Current ready qualification.** A freshly selected, live detail root must still have that epoch, ready state and null claim, and agree with the latest corroborated root-view stamp (§3.3). Only this supports the notice that the request remains queued on this read.
5. **Immediate successor qualification.** A later effective `task.claimed` must follow the retained end event, have the same root/thread and exactly `e + 1`, and match the new after-view's holder/deadline. A fresh root independently showing this new claim supports a *past expiry/release, now claimed again* notice. Never say it is still waiting. Different local profile strings are not evidence of different people or hosted principals.

The successor path is essential, not optional decoration: expiry and claim can be one append, leaving no publishable intermediate queue interval. It can still support a historical requeue notice paired with the actual current claim. It cannot retrospectively prove that Desk displayed ready before the claim.

### 3.3 Supersession and the current root

An episode is not sticky history:

- Matching renewals may extend the current claim, including its immediate successor, while preserving the historical end witness. Always compare the current claim tuple to fresh detail; an old successor deadline is insufficient.
- A later effective expiry/release replaces the old end witness with the **new** ended epoch. A later new claim has to join that new end; do not carry an epoch-1 explanation through epoch 3.
- Effective block/unblock, needs change, dependency-ready, reopen, settlement or cancellation clears the prior requeue explanation. Ready reached by one of those paths is not retrospectively labeled lease expiry. Task creation or root deletion also clears it.
- Assignment or non-task root events may retain a candidate only when their actual after-view leaves the same lease tuple unchanged. Update the root-view stamp from that admitted event. If the tuple cannot be corroborated, drop the positive candidate; do not reconstruct a transition. Ordinary replies do not become task events or change their roles.
- An old-epoch/no-op expired/released event cannot create or replace a notice for a newer claim. A contradictory after-view or conflicting duplicate is rejected under admission, not resolved by choosing the wanted cause.
- At final qualification require the fresh root's **version and lease tuple** to equal the latest admitted corroborating root-view stamp, its identity to match, and the candidate to have survived all intervening admitted relevant events. A newer detail, missing root, tombstone, unknown state, unmatched epoch or uncorroborated version produces no positive. This is stricter than comparing state alone.

Keep I1bw's unchanged opening, pre-selection projection watermark, fresh complete D11 batch and unchanged closing scan. Any advancing close, including an off-channel-only advance, discards that candidate. A notice cannot bypass a stale/error result to make a page available. An unchanged close bounds the observations; it does not freeze Board after serialization or promise linearizability, realtime updates or a five-second SLA.

### 3.4 Complete continuation, fresh load and reset are different

| Read situation | Notice policy |
| --- | --- |
| Cold ordinary reader starts at explicit `0`; actual pinned local continuation contains the relevant claim/end chain; complete stable fresh read qualifies it | May show the matching current-episode notice. No prior browser/session observation or separate task store is needed. |
| New ready task, live root alone, only ready-list inclusion, `claim_lost`, only elapsed `until`, or missing old claim/end event | No positive. Show the ordinary observed chip/history. Absence of proof is not proof that no expiry/requeue occurred. |
| Genuine later claim/renewal and exact end are present, but an alternative lifecycle transition superseded that end | Clear the old explanation even if the final state is ready again. |
| Per-call scan budget exhausted, projection behind, failed traversal, closing advance, ambiguity, throttle or denied source | Preserve ordinary stale/error/missing behavior; do not serve a retained notice or body as fallback. |
| Explicit feed `410/cursor_expired` causes I1bw rewind | Clear positive and claim-chain candidates for that notice generation. Keep existing veto witnesses/high-water/replay target. Reaching the old high-water does **not** restore positive history coverage. |
| Reset recovery reaches an otherwise admissible fresh read | It may display current task facts under existing I1bw rules, but no pre-reset episode notice. Set a new notice observation floor at that qualified cursor. Only a new, fully observed claim/end chain strictly after that floor can establish a later notice in this reader. Replay below/through the old floor cannot re-arm it. |
| New source or policy binding | Never transfer an old positive record. Reauthorize and acquire anew. A cold rebuild may reconstruct from the actual supported retained local history; a known missing required prefix/transition remains unknown. No imported cursor asserts completeness. |

“Complete” here means the approved explicit continuation of the trusted pinned local source, not every global event index appearing in the filtered response. Filtered cursor gaps are legitimate. As I1bw already records, these responses have no independent range manifest and cannot detect arbitrary coordinated omission by a faulty supplier. No test may claim that reaching a number authenticates missing history. In particular, a fresh load whose relevant prior log is absent cannot get a notice from the current state or a supplied label.

## 4. Real Home/detail behavior and authorization

Use one normalized presentation value with `cause: expired | released` and `phase: ready | reclaimed`, attached only after qualification. It is descriptive and grants no action. Suggested copy:

| Qualified facts | Card and detail notice |
| --- | --- |
| Expired exact epoch; still ready | `上次接单租约已到期，已重新排队。` |
| Explicitly released exact epoch; still ready | `上次接单已释放，已重新排队。` |
| Exact expiry followed by the currently observed successor | `上次接单租约已到期；本次读取已再次接单。` |
| Exact release followed by the currently observed successor | `上次接单已释放；本次读取已再次接单。` |
| No qualified proof | No requeue notice. Detail may explain `未取得可核对的重新排队记录。` only where that diagnostic is useful; never “没有发生重新排队”. |

A release event includes an API release or graceful runner interruption, not necessarily a human's manual action. Never label it expiry. None of these strings says that an assistant died, went offline, disconnected, lost its permissions, is healthy now, resumed execution or completed work. Ready does not identify a previous or future holder. Keep existing assistant attribution separate and subject to its present disclosure evidence.

Place the compact, noninteractive notice beside the real card's status and once near detail status, outside the work-record timeline. Apply it to Home board/list and the same Space card renderer; never add a second card, lane, count, filter or invented timeline message. Detail retains requirement/replies, D29 progress/cancellation behavior, pinned result, ordered prerequisites and collapsed work notes. Use ordinary readable text, not color alone, an alert toast or a timer that dismisses evidence. It is a fact as of this read, not a live presence warning. A later admitted read replaces/removes it when the proof changes.

Reuse `Summary`/detail supplemental facts rather than changing I0's status mapping or rebuilding `RequestSnapshot` from feed data. `appendRequests` should receive the admitted ready result (not an unbound notice map beside an arbitrary batch), qualify against the exact row, and pass only the small display value. Current titles/state/claim/results still come from `projectBoardSpace` and the winning detail fields.

Every acquisition and final publication follows the existing G-1/D25 read boundary: original scoped session, same subject, independently current team eligibility, current roster and space audience, current Board/source rights and active policy/settings publication. Recheck after asynchronous work; keep the existing combined no-await serialization fence. A revoked cookie, removed member, hidden space or denied root must not expose notice, event ID, epoch, old holder, title, count or history. Do not add a broadly readable event endpoint or share a completed notice across viewers. These local policy tests do not prove hosted ACL isolation.

No browser polling or forced reload is part of this cut. Ordinary Home recovery/fresh navigation can acquire the changed notice through its existing authorized GET. Do not reload an open reply draft automatically or claim that waiting in the page proves progress. The feature is a useful truthful consumer on successful reads, not “wait for an assistant” in place of implementation.

## 5. Minimal future ownership

One product writer should own the read-boundary-to-renderer change together; another reviewer checks the exact evidence join. The following is a proposed inventory, not edit permission in this design task.

| Path | Minimal responsibility |
| --- | --- |
| `src/server/board/local-reader.ts` | Decode the public lease subset and raw epoch/deadline; preserve exact continuation and ordinary traversal. Validate all newly consumed fields/duplicate facts before publication. |
| `src/server/board/read-model.ts` | Carry epoch/deadline in current task facts and any narrow witness types needed for equality/guard admission. No event-derived body or task status in `projectBoardSpace`. |
| `src/server/board/events.ts` | Transactional disposable per-root proof accumulation, reset/floor semantics and final fresh-batch qualification. Bind optional notices to `LocalBoardReady`; keep three-call budget, single-flight and `isCurrent`. |
| `src/server/desk-routes.ts` | Carry the admitted result through `appendRequests`, row summaries and detail after all existing authority/currentness fences. No route or mutation. |
| `src/server/desk-html.ts` | Shared factual notice rendering in `Summary`/`renderCard` and detail options. No status, presence, command or timeline reinterpretation. |
| `tests/contract/events.test.ts`, `board.test.ts` | Real SDK lease-field preservation, deterministic release chain, transactional malformed/conflicting proof tests, reset/floor and currentness races. Fixtures using explicit task fact objects must add real/consistent epoch and claim deadline; no compatibility defaults. |
| New `tests/contract/observed-requeue.test.ts` | Fast original-cookie Home/Space/detail tests using real create/claim/release and independent SDK reads; authorization, empty-proof, cold-rebuild and supersession oracles. |
| New `tests/e2e/observed-requeue.spec.ts` | One opt-in real natural lease-expiry consumer, optionally using the owned auto-renewing runner in §7, with same-fixture HTTP assertions and one actual browser. This owns its process/bridge lifecycle. |
| Existing caller tests | Migrate changed contracts in `request-routes.test.ts`, `request.spec.ts`, `desk-read.spec.ts`, `filters.spec.ts` where affected; the hand-built `BoardTaskFacts` in `tests/unit/dependency-validation.test.ts` also needs type-consistent epoch/deadline. Do not rewrite unrelated assertions or pin complete page-heading lists. |

Reuse `deskLoopback(t)` unchanged. It already exposes the real SDK/source, ordinary cookies and GETs, poll observers/negative fault rewrites, read/session barriers, source replacement and membership/audience/right revocation. Keep new long-running CLI ownership in the new test, rather than changing `cli-interop.test.ts`'s five-second expected-exit helper or spreading a runner controller into production. No new package, dependency pin, backend, journal, event history service or manifest script is necessary.

The existing approved `tests/contract/lease-readback.test.ts` remains owned by its separate cut. Do not silently replace its evidence, add a fake notice to it, or claim that skipping it proves its manual path. Coordinate changes with concurrent renderer work; this plan does not import another checkout's diff.

## 6. Deterministic real-source tests

Successful proof must originate in the official local backend and pass through the actual reader, routes and renderer. An injected prefilled notice, arbitrary `BoardReadBatch`, fabricated expiry event or advanced Board clock is never a positive oracle. Negative transport/shape faults can wrap real responses using the existing seams, explicitly labeled as faults.

| Case | Consumer-visible oracle and source proof |
| --- | --- |
| Real release, no lease wait | Create target plus ordinary reply through the actual SDK, claim by exact ID, independently observe the live epoch, then explicitly release. Public continuation proves applied `task.released`, not expiry; independent `thread(id)` proves ready/null claim at that epoch. Same original cookie gets 200 on Home, Space and detail, with one exact card/href, release notice and unchanged record. |
| Ready without proof | An ordinary newly created ready root has no notice. Separately suppress the **real** old claim or ending event only in a negative feed wrapper while still using the real current root; cold reader must not synthesize a notice. Do not call this a real log-retention test. |
| Fresh complete replay | Use a new ordinary reconciler/handler policy generation over the same real source, without transferring notice state. Full actual claim/end history plus fresh root reconstructs the same notice. Missing required history in the negative case does not. |
| Superseded cause | Real claim/release, then real successor claim, later release or block/unblock/reopen/needs change as applicable. Check each final actual root. Never carry an older expiry/release explanation into a different episode; never classify reopen as lease loss. Use actual public operations, not edited task JSON, for the success/control histories. |
| Old epoch and same-index conflict | Adversarial wrapper presents a legal-looking old-epoch/no-op end after a newer claim, or disagrees on epoch/deadline/cause for the same cursor. It must not create a notice; contradictions refuse without cursor/proof advance. Clearing only the fault restores the same reader. These are negative admission tests, not an expiry demonstration. |
| Opening/detail/closing race | Hold a real traversal at the existing seam; make a real successor claim, deletion or other root change before closing. No stale queue notice or retained body may publish. Off-channel-only closing motion still causes the existing bounded stale result. A later quiescent read converges to the actual root. |
| Reset versus completion | Inject typed feed expiry, including at close; retain ordinary veto/high-water tests. Replaying to the previous cursor cannot resurrect the positive notice. After qualified recovery, a newly performed real claim/release after the new floor can establish a new notice. Task/detail expiry is not permission to reset the feed. |
| No authority | No cookie, expired original session, lost team eligibility, roster removal, audience/read-right withdrawal, denied root, or source/policy swap during a held read: no old positive or task content leaks. Use current fixture controls; no local profile is an authorization oracle. |
| Unknown presence | Every notice leaves Home presence unknown and existing claimed cards in their real lanes. No no-online warning, worker-death claim or cross-profile human attribution is produced. |
| Rendered surface | Match card by canonical detail href and root title within its board/list region. Detail notice agrees with its real chip; actual history remains ordered and notes initially closed. Verify text is visible/selectable, noninteractive and not an approval action. Existing reply draft is not cleared by an unsolicited navigation. |

Keep assertions about root/thread/channel/reply ID/parent/version/author/epoch in independent Board readback where the UI does not expose them. DOM assertions must match the correct card/record, not a substring elsewhere in fixture guidance. Require admitted HTTP 200, full consumed response and target content with `redirect: 'error'`; a cache shell, login redirect or status page is not success.

## 7. One natural expiry with an actual owned renewing runner

**Recommended evidence combination:** one bounded opt-in test couples the positive expiry consumer to a real stopped, locally owned stock runner and a later successor. It does not become a production trigger. A simpler manual 30-second lapse remains valid for notice proof but cannot earn the ongoing-renewal-interruption claim.

The installed [task guide](../../node_modules/@vercel/board/docs/01-board/11-tasks.md) and [CLI reference](../../node_modules/@vercel/board/docs/04-reference/01-cli.md) document `vb tasks run <id> --lease 30s -- <cmd>`, renewal while running, normal child exit as settlement, and SIGINT/SIGTERM as release. Inspection of `runCommand` in [the installed CLI](../../node_modules/@vercel/board/dist/main-Du-mKQZn.mjs) confirms a nondetached child, a minimum ten-second renewal interval, handled signals and joining outstanding renewal on normal cleanup. These are pin-bound observations, not an API promise for other runners.

1. **Own everything.** Reuse the stock-binary resolution and credential-isolated loopback bridge pattern from [CLI interop](../../tests/contract/cli-interop.test.ts), with one official memory backend and one SDK instance. Use a private disposable test environment, loopback ephemeral port and a fixture-only credential; do not read/change a user's accounts, CLI config, grant, tokens or Board. This is a future test fixture, not authorization for credential operations now. Scrub ambient external `BOARD_*` settings. Match the exact target ID; no queue-first selection as an identity shortcut.
2. **Start a real process.** Spawn the stock CLI as an owned Linux process-group leader and a harmless non-exiting Node worker with no subprocesses, no shell and no external I/O. The pin's worker inherits the CLI group; verify the owned group/child relationship in the harness before any signal. Record a bounded worker-ready signal and keep its output private. A child that failed to start is a failed test, not expiry.
3. **Observe renewal before stopping.** With a separate observer handle from the same SDK, consume covered public continuation using `all: true`. Require exact old `task.claimed` and at least one applied `task.renewed` for the same root/epoch, whose `until` strictly advances over the initial claim. Independently read the still-current claim and verify the owned worker is running. The signed-in Home/Space/detail initially show active and original history, no requeue notice.
4. **End only the owned runner.** SIGKILL the owned group while that observed lease is live. SIGTERM, SIGINT, killing only the worker, explicit release, fail, complete, reopen or cancel cannot substitute: those take other documented paths. Join CLI exit, verify the worker/group is gone and drain all already-dispatched bridge operations. Include any renewal already in flight in the final committed epoch deadline. No untracked request may still extend the lease. Use bounded cleanup on every path, even failed startup/renewal; failure to establish ownership or settlement is a test failure, never permission to signal another process or use a sleep as proof.
5. **Let Board expire it naturally.** Use the last independently observed committed same-epoch `until`, real time and a bounded observation budget. Independently query the exact root's claimability and read the exact-channel event log **before** the successor write. `ready` alone still cannot establish expiry.
   - If applied expiry is already logged and the independently read persisted root is ready, complete original-cookie Home/Space/detail ready+expiry-notice assertions before claiming again. If these admitted assertions fail, do not relabel the run as the other branch.
   - If expiry is not yet logged, establish the public ready-list inclusion first, then make the exact successor claim. Require applied old `task.expired` before applied new `task.claimed` in covered feed order. Report “first observed after successor claim”; do not guess whether the timer or claim appended it. The historical-expiry/current-successor notice is then the positive consumer, not a fabricated prior ready page.
6. **Observe the successor and retained record.** The successor handle itself independently reads the same original root/thread/channel, a greater epoch (the immediate successor is `e + 1`), its actual claim, and the saved original reply IDs/parents/threads/text/authors. Use a sufficiently long successor lease to finish the reads. The same original Desk cookie and real browser now show one active card with the same href, no queue duplicate, the successor-phase notice and the retained ordered work record. Do not name another human/hosted principal from the local profiles.
7. **Separate release control.** On another root, use an explicit release, or a separately owned graceful runner interruption if the harness needs to demonstrate signals. Require exact `task.released` and the release copy, no expiry for that control epoch. The target's covered post-stop feed must contain no release/settlement substituting for its old expiry. This control needs no second expiry wait.

Use monotonic failure budgets, for example 25 seconds for startup/first renewal, at most 15 seconds beyond the final committed deadline for expiry/successor/readback, and a 90-second outer test watchdog including cleanup. Per-request bounds are at most three seconds and no later than the stage deadline. Bounded retry only for a recognized transient read/projection crossing, never an admitted wrong card, access denial, missing exact event or wrong epoch; never retry a write to obtain the wanted state. These are fixture budgets, not Board delivery guarantees. One successful natural lease interval is sufficient for this combined case; do not force timer-vs-claim scheduling with private methods or another artificial clock.

Use one browser/context in this same fixture so the HTTP evidence and displayed expiry/successor notice refer to the same target and real run. Gate its entire launch command through `~/.omp/bin/heavy-gate -n 1 -m 6G -- ...`, with finite OMP bash `async:true, timeout:0`; never wrap the gate in `timeout`. Before any verification fan-out check `free -m` and gate status; machine-wide browser width is at most two, prefer one serial verifier. Close browser/context in `finally`, then join owned processes/requests and close bridge/backend/delete only owned temporary files. No public listener. If isolation or owned process control is unavailable, stop and report that actual environment dependency; do not use an uncapped browser or fabricate loss.

Example **future**, not executed, selected evidence gate after reviewed implementation and the project's typecheck/lint/core build:

```sh
~/.omp/bin/heavy-gate -n 1 -m 6G -- env -u BOARD_URL -u BOARD_TOKEN -u BOARD_PROFILE \
  DESK_OBSERVED_REQUEUE=1 node --test --test-concurrency=1 \
  --test-name-pattern='^EV06\.requeue-notice:' dist/tests/e2e/observed-requeue.spec.js
```

Require one selected executed pass, zero skips, actual event-order branch, observed phases and owned-process cleanup. Log only nonsecret outcomes; no raw payloads, cookie, claim token or credentials. A skipped opt-in is not evidence. Fast tests remain seconds-long and use real release/other public transitions; no full benchmark/suite is needed for this isolated notice. Verify the changed reader's own and direct caller files, especially `events`, `board`, request routes and affected page/filter tests. The coordinator retains ownership of broader delivery gates.

## 8. E-1 and the separate B-5.c / B9 candidate

A lease event describes one task claim, not the complete agent population. Existing [`presentLocalAgentPresence`](../../src/domain/agent-local.ts) accepts separately admitted owner/principal/profile/scope, timed presence and current-claim observations. Its empty result explicitly does not establish that the space has no assistants. Home's `unknown` remains correct during a proved expiry, release and later claim.

A future **B-5.c no-online warning** is independently useful only with a separately known exhaustive census for the exact displayed authorized scope. It needs an authoritative enumeration/coverage fact, current eligibility and scope for every relevant assistant, and fresh presence for all of them. Only a complete empty census or a complete census whose members are all independently observed offline permits a no-online warning. Missing observations, stale entries, partial disclosure, an empty supplied array, a list of past authors, lack of messages or every *visible* sampled assistant being offline means unknown, not none-online.

For Home, completeness must cover all admitted spaces represented by the warning without disclosing hidden spaces/agents. A complete selected-space observation cannot become a global claim. Even with sufficient census evidence, say new requests may wait; do not guarantee they will stay queued or rewrite existing claimed tasks. `groupRequests.warnNoOnlineAssistants` is only a presentation capability, not that evidence supplier. No exhaustive census/current-liveness supplier was established by these local lease reads. A reviewer may plan that acquisition separately; do not declare its implementation effort an external blocker or grant it C8/expiry credit.

Proposed ledger candidates for coordinator judgment, **not ledger edits or completion claims**:

- `C8.observed-requeue`: local exact-event/current-root qualification and real Home/detail consumer, including absent-history behavior.
- `EV06.owned-runner-notice`: one natural ongoing-renewal interruption, observed Board expiry, optional visible ready interval, actual successor and real consumer, all local.
- `B5.presence-census`: separate complete-versus-unknown admission before B-5.c/B9 no-online warning. Does not require or authorize this feature to manufacture a census.

## 9. Alternatives, dependencies and acceptance ceiling

| Alternative | Disposition; trigger to reconsider |
| --- | --- |
| Renderer sees ready/null claimant or elapsed deadline and calls it expiry | Reject: release, newly created ready, reopen, unblocked and unpersisted lapse are distinguishable histories. Only actual applied source event plus current root changes this. |
| Reuse supplied agent incidents/labels to mint C8 | Reject: that is a different fact and authority boundary. No profile label, presence sample or reply role becomes task-transition evidence. |
| New generic event journal or durable task mirror | Reject: duplicates Board authority, broadens D22 and makes cache loss an authority problem. One disposable current-episode witness plus fresh root is sufficient for this local notice. |
| Fetch `last:100`, widen to all channels, or give the browser the feed | Reject: newest views/omissions are not the required historical proof, and broader acquisition/publication weakens exact scope. Existing continuation is the supported smaller path. |
| Keep a stale banner forever after one expiry | Reject: superseding claim/episode and authorization changes invalidate it. Retained history can remain in Board without claiming the old cause explains today's ready task. |
| Passive wait screen or production kill/disconnect trigger | Reject: neither is the requested consumer. Owned-process termination is test-only; the app only reads. |
| Block all local work on hosted identity or complete agent census | Reject: neither is necessary for the scoped local event/root join. Implementable repository work is not an outside dependency. |

Actual outside evidence still needed for broader claims: a supported hosted lossless/retained event and current-root contract under I1ah; immutable installation and real principal/grant proof; a real retention-gap/completeness boundary if claiming reconstruction after lost history; deployed watcher/revocation/latency evidence; and an authoritative exhaustive agent census/liveness source for B-5.c/E-1's broader acceptance. No such proof follows from this plan, a passed local profile test or an ended process. In particular, stopping a runner demonstrates process termination plus renewal cessation only when observed; it is **not** a live runner surviving a network/transport disconnect.

Local acceptance requires independent plan review of the narrow I1bw extension, actual-source implementation, adversarial/caller checks and actual rendered positive/negative consumer proof. Retain the source AC and [P3-06 / EV06.lease](board-desk-delivery-corrections.md#4-reciprocal-selectors-paths-and-evidence-amendments-to-p1-7) deployed obligations and the [delivery evidence](board-desk-delivery-evidence.md#4-complete-design-state-crosswalk) C8/history invariant. Do not close all EV06.lease, E-1, B-4 or a pilot milestone from this local cut.

## 10. Work performed for this plan

Static source/API crosswalk and ownership/currentness review only. Read the controlling ledger, delivery evidence/corrections, lease evidence/review, I1bw contract, installed public pin and relevant reader/routes/renderers/test seams. No application, test, CLI runner, browser, provider call, git mutation or account operation was executed. No runtime or visual result is claimed. Only this supporting document was authored.
