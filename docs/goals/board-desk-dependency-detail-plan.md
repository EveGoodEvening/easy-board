# C-8.a / C7 — read-only prerequisite detail

**Read-only implementation contract on `b73d8f1b39`.** This revision adopts the [independent handoff review](board-desk-dependency-detail-plan-review.md) on the [verified space-name integration](board-desk-space-rename-plan.md#verified-local-behavior). It covers ordinary local request detail and the real local fixtures described below. It does not authorize dependency changes, a hosted deployment, or work on the frozen `LC.files` or deferred narrow repair.

## 1. Smallest usable change and evidence ceiling

On an authenticated request detail, show the **ordered direct prerequisite requests independently readable by that viewer**, with actual titles, canonical links and observed Board states. Include non-completed predecessors. This is a detail-only extension of the existing local read composition, not a graph validator, dependency editor, new store, scheduling action or hosted reader.

Controlling sources: [PRD C-8](../../research/fable-5.2-max/board-desk/prd.md), [C7](../../research/fable-5.2-max/board-desk/design/project/C7.dc.html) and its imported [C1 waiting variant](../../research/fable-5.2-max/board-desk/design/project/C1.dc.html), [delivery evidence §3/§4](board-desk-delivery-evidence.md), [P3-11 / I5b / EV11](board-desk-delivery-corrections.md), and [I5b local dependency plan](board-desk-i5b-local-dependency-plan.md).

C7's explanatory prerequisite panel is the visual anchor. Do **not** copy its “不用等，直接开始” / replacement controls or promise automatic entry into the queue. The dependent's current state remains its own Board observation; neither an empty list nor completed visible predecessors implies release, readiness, requeue or successful work. C7 is not C8 lease-loss/requeue evidence.

This implements only the **read/display portion** of C-8.a and supporting local `W.dependencies` evidence. Replacement/removal, actual backend cycle/forbidden-reference validation, failed/canceled scheduling consequences and both directions of CLI dependency interoperability remain required. No whole C-8, C7, `EV11.local`, `EV11.dependencies` or milestone pass follows. Existing-task dependency writes and D18 settlement/disposal remain gated; no new action/permission, provider/rights probe or lifecycle claim is proposed.

## 2. Actual seams to reuse

The read-model, reader and reconciler references below are unchanged from `42124d418f`. Route ownership and control flow are those of the verified rename base.

| Boundary | Existing behavior and consequence |
| --- | --- |
| `src/server/board/read-model.ts:28–76,212–263,345–378` | Winning live-root detail retains `task.needs`, source identity, channel, root/thread identity and version. `BoardReadBatch` is a completed traversal, **not an atomic snapshot**; possession of its type or `finish()` alone proves neither completed acquisition nor current permission. `projectBoardSpace` emits only one same-batch dependency hint for a waiting root with one non-self need. Keep that API and its card consumers unchanged. |
| `src/server/board/local-reader.ts:142–171,181–198,274–366` | Real `taskFacts` requires and copies an explicit `needs` array; no missing-field-to-`[]` conversion. Acquisition enumerates exact-channel all-state tasks, summaries and paged thread detail. `requestId` only qualifies absence early: it does **not** make a successful traversal a one-root read. Do not bolt on `thread(hiddenId)` discovery. |
| `src/server/board/events.ts:1–139` | `reconcileLocalBoard` retains chronological identity/version/tombstone vetoes, opening/closing scans, explicit zero cursor, replay high-water and a three-poll budget. Only a fresh complete candidate becomes `ready`. `isCurrent(result)` synchronously vetoes superseded admissions, including exact-root refusal without a new feed event. `retry` requires caller reauthorization before reacquisition. Reuse this, not bare `readLocalBoardSpace` as freshness proof. |
| `src/server/desk-routes.ts` (`prerequisite`, `readerFor`, `read`, `namesFence`, `appendRequests`) | An unregistered ordinary detail reads its selected space; D-3.a already reads the selected space then independently eligible siblings for named navigation. Keep both baselines. `read` checks the original cookie after each refresh; settings and reply CSRF/mutation-auth may introduce later awaits. Use those existing observations and their last authorization checks. |
| `src/server/desk-html.ts` (`detailPage`) | Replace the background’s single “顺序” hint with the admitted list. Keep `renderCard`, request snapshots, chronology, results, technical/CLI information, granted files and the existing reply document/CSP/client intact. |
| `tests/support/desk-loopback.ts` | One real memory Board, signed opaque cookies through real auth, source-bound policy and in-process fault/barrier controls. Existing `waiting` depends on a real title-bearing restricted `secret`; reader cannot read it, reviewer can. Replay fixture also has a same-space predecessor. `setOperationFault`, `denyChannel`, `denyDetail`, `pauseAfterDetail`, `pauseRequestLookup`, source/policy replacement and audience/rights withdrawal provide real composition controls. No test-control HTTP endpoint is needed. |

## 3. Acquisition, admission and bounded work

### Request-local sequence

1. Keep the original-cookie, installation, team, roster/audience and source-right checks. Enumerate candidate spaces **only from that registered policy/binding**, never from `needs`, titles, a raw thread's channel or a decoded hidden ID. No global provider search, guessed channel, alternate Board handle or new grant.
2. Run the **existing, uncapped selected acquisition** first on the same reader, without turning it into a guarded incremental fetch. Reauthenticate the original cookie after it and before each retry. Before any sibling (including D-3.a’s), establish that the observation is current, from the exact source/channel, and that the selected task root is live with a dense array of nonempty string `needs`. A qualified missing target, current channel denial, exact-root refusal or selected tombstone gives the existing generic 404 immediately. Another root’s refusal, malformed facts, unqualified absence, failed or superseded proof do not establish a 404.
3. This list is for ordinary detail only. With settings enabled, use the independently required D-3.a navigation reads and their observations, including current whole-channel negatives, with **zero additional discovery or settings lookups**. A required navigation failure is still a content-free retry/429 as appropriate. Never use a name from a settings row as authority to display its request.
4. Without settings, match direct IDs against the selected batch first. Explicit `[]` and fully accounted-for local references cause **zero sibling SDK calls**. Only for unresolved IDs, try otherwise eligible registered channels serially with `refresh(undefined, acquire)`. Stop once all IDs are accounted for. Never ask an unknown ID to identify its own channel, traverse a predecessor’s `needs`, or change navigation or the dependent’s timeline with optional observations.
5. For each requested ID consult the selected live task roots and records of the admitted batch: require exact source/channel, root/map key/record ID, `replyTo === null`, thread, observed version/state and title. A deleted, unselected or unreadable predecessor supplies no row. Failed and canceled live tasks are displayable. Conflicting admitted associations must not publish that ID, even as a fallback from the selected batch. Iterate the **observed array** for output; do not sort, normalize, clip or index every unrelated root.
6. An optional pass can retain a current whole-channel denial and keep searching. If an incremental acquisition faults, is inconclusive or exhausts its budget, discard its optional rows **as a unit** and keep only independently current baseline detail and independently proven selected-space rows. Do not publish an earlier optional batch, disclose a fault/hidden-reference sentinel, or change the reply form solely because a sibling is busy. This is not permission to degrade a known withdrawal, a selected failure, or supersession of a retained positive or negative witness in an otherwise assembled result.
7. Give `detailPage` only ordered copied `{spaceId, rootId, title, state}` rows. Do not serialize raw `needs`, ordinals with gaps, totals, unresolved counts, reasons, bodies or private coordinates. The target request, timeline and result still come only from its own batch.
8. Fence the combined surface after the **actual last await**, settings enabled or not. Use the final existing original-cookie read after Board acquisition, settings reads or reply CSRF/mutation authentication, whichever is last. Check exact identity/installation, current team/roster/audience and Board read grants, the original registered policy/publication/source, and `isCurrent` for **every retained positive and negative**. Keep current settings observations and command owner/action admission independent. Known withdrawal is generic missing; same-admission publication drift or a failed/superseded proof is content-free retryable. Do not trim withdrawn or superseded witnesses to publish an old assembled union. Render synchronously; each linked destination does its own fresh admission.

There is no common cross-space cursor or atomic snapshot claim. Each row is from a chronologically admitted, non-superseded complete read of the same source. A later GET refreshes the witnesses; no retained list, delivery token, equal state strings or matching IDs supply future authority.

### Bounded cost, not a new read engine

Use `LocalAcquisition` only for **incremental, optional** sibling work: at most **15 extra channels, 128 extra SDK page/poll dispatches in total, three refresh attempts per extra channel including `retry`**. Charge before dispatch, carry counters across retries and candidate restarts. Recheck the original session before reacquisition or another channel, and stop initiating work on a disconnected response. Baseline selected reads and D-3.a’s required navigation work are not charged or cut short. Reaching an optional ceiling is not a Board denial, throttle or root failure.

No parallel fan-out, per-edge fetch, transitive walk, new cache or persistent index. Probe the requested IDs in the admitted maps; do not call `projectBoardSpace` or `presentRequest` per predecessor.

This bounds additional dispatches, **not elapsed SDK completion or transitive disposal**. Do not race a pending call and call it settled. An unavailable optional discovery may reduce what can be shown; it must not take down an independently valid baseline page. No constant-time disclosure or D18 claim follows.

## 4. Exact visible contract

- A small read-only **前置请求** section replaces the detail-only “顺序” hint. List admitted direct predecessors in `needs` order using ordinary unnumbered rows, not numeric ordinals, gaps, totals, “还有…” or progress ratios. Relative order is not a new priority/rank or a dependency between siblings.
- Each row has the exact escaped title, a native `data-read` link from `requestPath(spaceId, rootId)`, and a plain Chinese state (e.g. **已完成** or **已取消**; unfamiliar states use **未知状态**). Follow the PRD's state vocabulary, not a second scheduler. Put the exact escaped **`Board 状态：<state>`** behind an initially closed native disclosure. Opening it shows only that authorized row's observed token. Neither a non-completed state nor an unfamiliar one becomes “cleared”.
- Do not show predecessor bodies, results, reasons, owner/byline or space display names. The destination's own GET authorizes and renders those independently. Visible link IDs/paths are only those of admitted roots; no IDs/titles are diagnostic text.
- Always include: **“仅显示本次成功读取且获准显示的前置请求；未显示不代表没有依赖。状态来自本次 Board 读取，不表示请求已重新排队。”** Use **“本次没有可显示的前置请求。”** for explicit `[]` and for no displayable rows. No “全部完成”, “依赖已清除”, green readiness signal or no-needs claim from a partial view.
- Preserve the dependent header's actual status, completed result, failed reason, history/work-note order, ordinary reply form and technical/CLI disclosure. No inferred readiness, automatic state change, new POST/button, disabled fake editor, extra role or action grant.
- Because this adds cross-space protected content, all admitted detail pages carrying this section use the existing `protected-surface` cloak and generic document title **请求详情**, including empty lists. Native Back/Forward must keep old titles/links inert and hidden until a fresh authorized navigation. Reuse existing lifecycle/CSP; no new polling, Home grammar change or file route.

## 5. Ownership and D-3.a handoff

Exactly five prospective implementation paths:

| Owned path | Minimal change |
| --- | --- |
| `src/server/desk-routes.ts` | Detail-only selected-first sibling acquisition/budget, direct-root join, final witness/auth fence and sidecar; keep other callers' projection/filter/command contracts. |
| `src/server/desk-html.ts` | Sidecar type/options, escaped native links and observed-state section, protected-detail predicate; no duplicate card hint in detail and no card/API changes. |
| `tests/support/desk-loopback.ts` | Opt-in dependency fixtures/traces and narrowly necessary barrier selection. Default fixture and command/`boardHttp`/rename construction remain intact. |
| `tests/contract/request-routes.test.ts` | Named real signed-cookie route controls below; update only assertions genuinely changed by the detail contract. |
| `tests/e2e/dependencies.spec.ts` **(new)** | Named serial desktop consumer/keyboard/destination and native-history evidence. This is P3's existing planned `W.dependencies` path, not a new selector family. |

No changes to `read-model.ts`, `local-reader.ts`, `events.ts`, `dependency-validation.ts`, domain presenters, auth/access/config/settings cores, manifests, ledger or frozen files are required. Do not widen the list merely to centralize a small helper.

**Shared-file handoff is complete at `b73d8f1b39`.** Keep D-3.a’s one selected-first observation set and final name/Board fences; do not reread siblings for this feature or introduce a second path to the settings store. Presentation-only display names never alter `batch.space`, a cached reader, canonical URLs or request titles.

**Feasibility:** no new Board read API is required. This slice does not provide dependency mutation authority, hosted ownership, recovery or D18 settlement.

## 6. Consumer oracles, not helper-only evidence

Use the real signed-cookie Desk fixture and existing local Board operations for controlled setup: create references first, then independently observe actual states, including failure/cancellation after creation. No dependency setter, new mutation route, copied SDK or synthetic positive response. If the real backend contradicts a fixture assumption, report it rather than manufacture the observation. This is original fixture setup, not D18 proof.

Give new top-level contract tests the exact prefix **`C-8.a K.routes:`** and browser tests **`C-8.a W.dependencies:`**. All controls in each row belong inside those selected tests; zero matching/executed cases is a failed gate.

| Named suffix | Discriminating positive and negative oracle |
| --- | --- |
| **ordered readable same- and cross-space links** | Real target needs `[sameB, crossA, sameC]`, deliberately different from title/creation/channel order. Independent SDK read confirms exact array and predecessor titles/states. Signed member/reviewer HTML contains exactly their admitted rows in array-relative order, including a non-completed root. Fetch each literal emitted href and compare destination heading, requirement and state to the same source. A wrong-space URL gets generic missing; compare original dependent state/needs/history before/after GETs and zero runtime writes. |
| **concealed sibling reveals no gaps or diagnostics** | Use an actual title-bearing restricted root between two visible roots; reviewer sees its real link and destination, ordinary reader sees only the two visible rows in order. Assert no restricted title/body/ID/href, raw needs, count/index/placeholder in full response. Audience/source-right denial causes zero acquisitions to that channel. Separately inject Board-only whole-channel refusal for the otherwise entitled reviewer: omit it only with a current negative witness. This is local mediation/fault evidence, not hosted ACL proof. |
| **state facts never clear or requeue work** | Independently observed completed, failed, canceled and still-pending predecessors retain exact state strings. Target's actual status/result/history stays unchanged even when all visible rows are completed or none are visible. Explicit no-needs and all-concealed outputs have the same empty-list language. Existing real failed/canceled Board fixtures inform setup; unknown-state/malformed `needs` controls are labeled fault injection, never backend capability evidence. |
| **selected failure versus optional discovery** | Capture selection before deleting the target so the admitted tombstone proves generic missing **before** any sibling call. Separate selected/required-read failure from optional continuation/budget failure: only the latter retains a proven baseline detail and reply with the common limitation text. A failed optional pass publishes none of its rows; an ambiguous requested ID cannot publish a winning/fallback row. On a fresh successful read the real links return. |
| **source and chronological refresh fences** | Same channel/root strings from a different source/revision cannot reuse rows or authority. Hold target detail across a real edit/delete and closing-feed admission; never publish crossed facts. Hold final auth, then refresh a predecessor on the same handler after an edit/delete or exact-root denial: old union is stale even if the selected root did not change. Also supersede a negative sibling witness with a successful current read. Release the hold, assert no old HTML; independent next GET returns actual current observations. No equality-of-cursor shortcut across spaces. |
| **last-await auth and destination reauthorize** | Hold the actual last original-cookie lookup on commands-enabled detail. Supersede a sibling witness without changing the selected root and require content-free retry with no old form; pair with real withdrawal (generic denial) and unchanged authority (fresh result). A previously issued destination GET reauthorizes. Existing settings-specific fence callers remain in the gate. |
| **bounded discovery is policy-owned** | Trace zero incremental calls for empty and all-local needs, including granted reply and an unrelated faulty/busy sibling. A paged success proves actual cross-space discovery; an unresolved case counts dispatches before the cap and preserves ordinary detail. Selected denial/tombstone stops sibling reads. Distinguish authoritative whole-channel omission from an optional pass that failed. No command or Board mutation on GET. |
| **detail coexists with existing consumers** | Verify unchanged Home/card/filter hints, independent inbox, detail chronology and result. Exercise a real granted reply client (focus/edit without sending); keep the existing D20 transport gates. With rename enabled require current admitted name, unchanged href/title, no duplicate sibling read, and the existing hard failure if navigation itself needs a faulty sibling. Stock CLI remains ordinary interop evidence only. |
| **desktop ordered links and current destinations** *(browser)* | At 1440px inspect real rendered order, escaped titles and human-readable Chinese states. Expand a row’s native disclosure and compare its literal state with the independent Board observation. Select text, then Tab/focus and Enter a cross-space link; check actual URL, destination header/requirement/state and a same-space destination. Independent viewers distinguish visible and concealed rows. Capture target, destination and denial; no fabricated DOM, read-only POSTs, console errors or overflow. |
| **desktop native history reauthorizes dependencies** *(browser)* | Use the existing non-intercepted history helper on dependency-only details, without reply/agent/files as an independent cloak cause. Check trusted persisted Back and Forward with each replacement GET held in the handler: generic title, old content hidden/inert and unfocusable at entry/exit and while held, only the replacement GET. Release one into a fresh authorized list and the other into generic denial. Use one browser with reused contexts if possible. No synthetic lifecycle, screenshots-only proof or deferred narrow repair. |

## 7. Exact focused future gates

After the last implementation edit use the clean integration descendant of `b73d8f1b39`, Node `24.22.3`, npm `12.2.2`, Board `0.57.0`. The union below includes the verified rename callers and the independently reviewed dependency callers.

```sh
npm run typecheck
npm run lint
npm run build:core
node --test --test-concurrency=1 --test-name-pattern='^S[1-9] ' \
  dist/tests/contract/space-settings.test.js
node --test --test-concurrency=1 \
  --test-name-pattern='^C-8\.a K\.routes:' \
  dist/tests/contract/request-routes.test.js

route_callers='^D-3\.a K\.routes:|^renders only exact-space authorized tasks, counts, notes and observed facts before serialization$|^denies missing, denied, wrong-space and revoked reads without observable protected metadata$|^does not serialize a prior snapshot, phantom empty/counts or raw provider errors on an uncertain read$|^rejects unrelated same-channel Board revisions and policy scope mismatches before any acquisition$|^distinguishes whole-space denial from failure of a selected detail in a nonempty Home$|^EV02\.local K\.routes: admit only strict Home query grammar and publish canonical authorized controls$|^EV02\.local K\.routes: explicit denied/absent/removed Home space is generic and never acquires Board$|^EV02\.local K\.routes: selected denial short-circuits later faults; only current channel denial may be omitted$|^Slack grants are role-, field- and issuer-specific on the same Board-readable space$|^EV18\.agent-local K\.routes: independent purpose grants and exact SDK facts, without nested disclosure$|^D20 K\.routes: current reply form, exact transport, route-first binding and no post-entry send as check$|^D20 K\.routes: actual final GET, prepare and send store lookups fence command output$|^D20 K\.routes: a minted reply token cannot admit a superseded detail projection$|^LC\.create K\.routes: Home grants are stable and independent of filters; witnesses preserve exact stored order$|^LC4d create Home closes mint/final-auth race and preserves only genuinely granted form data$|^LC1 K\.routes: over-limit and canceled prerequisite prepare never enter the writer$'
node --test --test-concurrency=1 --test-name-pattern="$route_callers" \
  dist/tests/contract/request-routes.test.js
~/.omp/bin/heavy-gate -n 1 -m 6G -- node --test --test-concurrency=1 \
  dist/tests/contract/cli-interop.test.js
```

Require every intended leaf to run (the existing route union has 11 D-3.a cases and 16 exact other titles). On the coordinator’s integrated tree the CLI file has two direct consumers of rendered detail: the original ready-root/reply timeline and the [owner-qualified claim/completed-result panel](board-desk-unassigned-cli-intake-evidence.md#permanent-reproduction) added at `03a3bb4006` while this feature was being implemented. Require both, not just the old leaf on the worker’s base. Verify each new named behavior ran rather than relying on an exit code for a zero-match selector. The read engine and pure validator stay unchanged.

Set `DESK_READ_BROWSER` to an absolute approved installed browser and `DESK_READ_ARTIFACTS` to an evidence directory outside the checkout. Immediately before **each** browser launch:

```sh
free -m
~/.omp/bin/heavy-gate --status
~/.omp/bin/heavy-gate -n 1 -m 6G -- node --test --test-concurrency=1 \
  --test-name-pattern='^C-8\.a W\.dependencies:' dist/tests/e2e/dependencies.spec.js
```

Then run these desktop callers separately and serially with the same preflight and gate:

```sh
~/.omp/bin/heavy-gate -n 1 -m 6G -- node --test --test-concurrency=1 \
  --test-name-pattern='^D-3\.a W\.spaces:' dist/tests/e2e/spaces.spec.js
~/.omp/bin/heavy-gate -n 1 -m 6G -- node --test --test-concurrency=1 \
  --test-name-pattern='^EV02\.local W\.filters: real intersections, independent state, board/list parity, mutations and sticky history$' \
  dist/tests/e2e/filters.spec.js
```

Use finite gated Bash with **`async:true, timeout:0`**, no wrapping timeout, one owned browser, and close browsers in `finally`. Stop if isolation is unavailable. Run no mixed desktop/narrow suite, deferred diagnostic, `LC.files`, unrelated attachment check, full suite, provider operation or dependency mutation probe. [Independent review](board-desk-dependency-detail-plan-review.md) supplies the adopted conditions.

## Verified local behavior

Signed-in request detail shows **前置请求** in the order of the real target's `task.needs`. Each disclosed row has an escaped title, a canonical destination and a Chinese state; expanding the state reveals the literal Board value. An omitted prerequisite leaves neither a gap nor a hidden count. Empty and partial reads do not assert the request is unblocked. An optional sibling fault does not remove the selected request or its eligible reply form. At final authentication, known reply-right withdrawal returns the generic 404; same-grant publication drift returns an opaque 503, including when that lookup rejects.

Coordinator on Node 24.22.3, npm 12.2.2, Board 0.57.0: 82 S1–S9 entries (including parents), 8 new route cases, 27 route caller cases and **both** stock-CLI contracts passed. After changing only the browser observer, typecheck, lint and core build passed. Serial gated Chrome 156.0.8078.79 passed both `W.dependencies` cases, the `D-3.a W.spaces` case and the named `W.filters` case. No skips. In trusted Back and Forward restores the foreground old document was hidden, inert and unfocusable while its sole replacement GET was held. A fresh `chrome://accessibility` dump of the same RenderView and AX document excluded the previously observed region, link and link name in both holds. Authorized Back rendered the updated title; revoked Forward returned the generic missing page.

Coordinator TAP and captures: `/tmp/desk-dependencies-coordinator.A2skJVbA/` (server gates and the unsuccessful first renderer-bound AX observer); `/tmp/desk-dependencies-coordinator.wjJsDX3Z/` (final static/build and all desktop gates). The [code review](board-desk-dependency-detail-code-review.md) and [rereview](board-desk-dependency-detail-code-rereview.md) distinguish this read result from dependency editing, scheduling, hosted authorization or whole EV11 acceptance.
