# Board Desk I3b — receipt-admission replan

**Candidate for independent plan review; not implementation authorization or a green checkpoint.** Baseline: green `a8d9efc` plus the frozen, uncommitted I3b implementation and its three reviews. Controlling decisions: [D9](board-desk.md#decision-log), [iteration 46 / D13](board-desk.md#iteration-log), and [P3r §1](board-desk-delivery-corrections-review.md#1-independently-passable-boundaries-and-work-order). This draft supersedes the receipt-admission strategy, not the product requirements or the accepted local preparation boundary.

Static inspection only. No tests, SDK/CLI invocation, provider call, browser, exploit reproduction, implementation change, ledger edit, commit, or delegation was performed for this draft. Only this document is authored here. The existing I3b code remains frozen evidence.

## 1. Decision and unchanged obligations

Choose **one small, private receipt-admission path with three explicit results** for create and ordinary reply:

1. **Confirmed:** the exact same-attempt client-ID lookup and the required same-source detail corroborate the frozen write and its observed association.
2. **Contradicted:** a successful observation violates that association/contract, or the bound detail invocation produces the specific typed exact negative below. Permanently stop admission for this attempt; retain the draft, emit no technical hint, never resend.
3. **Inconclusive:** correlation or required detail is unavailable without conclusive contradiction. Retain the draft and any already-observed association; permit only another read-based reconciliation of this same attempt, never another send.

The distinction is about **admitting this receipt**, not proving whether the write globally exists. A terminal attempt may have one real committed object. In particular, local detail's `message_not_found` also covers nonvisibility. A later visibility restoration does not revive a receipt already contradicted under its bound reader. This deliberately favors refusing success over recovering availability after that contradiction.

Keep D9's exact operation, tenant/installation/Board, verified submitter, provisioned SDK handle, actor/principal/profile/capabilities, space/target, submission ID, draft, frozen outgoing text, prerequisites and privacy choice. Keep F31's reviewed text/unsupported-input handling, F34's post-preflight writer check, F33's literal selector tags, preflight no-write behavior, and one dispatch at most. No production command route, journal, retry scheduler, provider adapter, release operation, or new persistence boundary belongs in I3bw.

All 43 requirements, 66 canvas states, five invariants, three milestones and ledger AC 1–5 remain obligations. Local refusal of an unsupported payload is not a relaxation of B-1. Green I3a remains intact.

## 2. Evidence that determines the classification

The manifest and lock root pin `@vercel/board` to **0.57.0**; the installed package manifest agrees. The following are inspected packaged implementation facts, not newly executed observations. Paths in this table are relative to `node_modules/@vercel/board/dist/`.

| Evidence | Observed contract and consequence |
| --- | --- |
| `exports-x-ioAfbp.mjs:6601–6621` | The local handle derives the supplied client ID in its caller/profile namespace for `tasks.create`, `reply`, and `posted`. Recovery must use that same provisioned handle and unchanged submission ID. An unprofiled or replacement handle is not a lookup fallback. |
| `local-Bt1-jA9A.mjs:1553–1581,5701–5706` | `posted` looks up the derived event ID and applies the same actor/principal/profile check. It returns the shown message or `404/post_not_found`; unreadable/non-owned observations can also be missing. **`posted` is the authoritative client-ID link.** Detail only corroborates the object/association. A wholly coherent substituted `posted` object cannot be disproved by reading that other object's coherent detail. Trusted stock-local provisioning remains the boundary, not hostile-SDK attestation. |
| `local-Bt1-jA9A.mjs:5682–5699` | Detail resolves the **requested message operand itself**, then its root. Missing or unreadable operand throws `404/message_not_found`. Success returns the root and a reply window, not necessarily the operand as a reply row. An exact create-ID rejection is therefore not interchangeable with a failed client-ID lookup. |
| Same detail route; `client-B0DGOt7P.d.mts:266–272` | With `after`, `limit` takes the first replies after that message. Without `after`, it takes the newest replies. `after` is a message ID in the thread; the returned log `cursor` is not that continuation. An invalid `after` can return `400/invalid_request`. `thread(replyId, { limit: 1 })` can return a newer reply, not the requested reply. |
| `local-Bt1-jA9A.mjs:3071–3105`; `sql-CvBbb5Ui.mjs:923–947` | Client-ID lookup catches the local projection up to the log; thread rows are selected by root membership and ordered by numeric message ID. These are the pinned local basis for forward paging and qualified omission. They do not establish hosted completeness, an atomic multi-page snapshot, or arbitrary-wrapper honesty. |
| `routes-CSnxZyyb.d.mts:661–705,2070–2090` | `thread` is the root's event key, not the root's decimal public ID. `re` is the public root ref; `replyTo` identifies a non-root reply target. Root and reply fields cannot be conflated. Version changes include more than text edits; do not require whole-message equality across reads. |
| `exports-x-ioAfbp.mjs:6508–6526`; `errors-BfMR39F0.mjs:1135–1150,1279–1295,1891–1902,1906–1935` | The local public handle goes through the client. Board refusals become exported `BoardError` with `status`, `code`, and `origin`; the local `notFound` is board-origin. A constructed `BoardError` defaults to **handle** origin. Exact-negative classification must inspect the typed error at the exact invocation, not its prose, a bare status, or a duck-typed lookalike. |
| `commands-7FY_8p92.mjs:870–890` | `vb read <message-id>` is a read-only thread command. A safe decimal operand is not proof that the user's CLI shares this in-memory Board. Preserve the same-Board qualification and claim no CLI cross-read. |

### Frozen failure, without reproducing it

[Round 1](board-desk-i3b-code-review.md) established lost-ACK association and frozen-text requirements. [Round 2](board-desk-i3b-code-rereview.md) required corroborating the recovered reply's exact ID/content, not just its root key. [Raw round 3](board-desk-i3b-code-round3.md) closes that reply hole and F31/F34 statically, but reopens the same F32 admission boundary for create:

- Frozen `local-requests.ts:219–235,249–253` accepts a structurally matching `posted` candidate with an unused canonical create ID, then calls `thread(candidate.id)`.
- The exact detail route rejects with `404/message_not_found`. The outer catch returns indeterminate but leaves `sent` without an association.
- When the original `posted` observation returns later, the attempt can confirm and emit a hint. The existing `create-thread` test only supplies an existing ID with a different thread key; it exercises returned `false`, not the typed rejection.

The root cause is **boolean corroboration plus an undifferentiated catch**, not a missing resend guard. A third one-branch guard is not the chosen repair.

## 3. Alternatives and choice

| Alternative | Smaller boundary / tradeoff | Disposition |
| --- | --- | --- |
| **A — unified exact receipt admission, retain exact reply paging** | One private three-result contract, one endpoint-aware error rule, non-throwing validation of consumed observations, and one permanent contradiction transition. Create needs its exact root detail; reply needs its exact row within the anchored root traversal. Reuses the frozen attempt, official SDK and existing paging shape; no generic transport/reducer framework. | **Choose.** Repairs the shared decision while preserving every already-reviewed positive and negative create/reply oracle. More reply reads than B, but they are necessary for the retained exact-row readback contract. |
| **B — narrower exact-operand-only detail** | For either operation call `thread(candidate.id, { limit: 1 })`, classify its typed negative, and on success compare the returned root association. Keep `posted` as the client-ID link, omit reply traversal/body corroboration. Fewer reads and less paging code. | **Reject under the frozen acceptance.** The endpoint establishes that the requested operand is readable, but its returned reply window need not expose that operand's current body/author/privacy. The busy-thread test already distinguishes this from exact-row readback. This alternative would weaken round 2's independently corroborated reply requirement; it is not an approved scope reduction. |

Adding only a create-side `catch (404)` to the existing boolean path is also insufficient: it leaves successful malformed observations liable to throw into the transient catch, preserves operation-specific recovery decisions, and does not specify what binds an observed candidate across an inconclusive detail read.

No unsupported raw route, new SDK version, unbounded full-thread response, ACK-only confirmation, or content-search recovery is proposed.

## 4. Frozen attempt and observation binding

Keep one process-local `LocalRequestPreparation` instance and its backend for the correlation window. The structural `LocalRequestSource` type is not proof of provisioning; the caller must supply the stock official local handle or a fault wrapper over that same handle, without text-rewriting middleware or a source swap.

### 4.1 Immutable inputs

- Retain the canonical frozen `Draft` and frozen `storedText` separately. Retry input must equal the original draft, not the settled mention text. Never reread the actor directory on submit/recovery.
- Preserve the map key as the only submission ID. The instance holds its installation and handle; the attempt holds verified issuer/subject and the frozen SDK identity/capabilities.
- For reply, retain the preflight's exact public root ID, channel and nonempty root thread key. For create, the command has no pre-existing result root; the result association must come from observation.
- Current Desk policy/identity checks still precede attempt access. A denied/changed caller cannot read the retained draft or modify the attempt. The original authorized caller may later resume a nonterminal attempt; denial alone is not a provider receipt observation.

### 4.2 First observed association is sticky, not confirmed

After a **well-formed, command-matching ACK or `posted` result**, bind `{ id, thread }` if no association exists, **before awaiting detail**. The remaining binding fields are already in the frozen attempt. Later ACK/lookup/detail must agree with this association; never overwrite it. A candidate followed by an unavailable detail read remains an unconfirmed candidate, not an authority-bearing receipt.

This prevents a later different, otherwise matching object from replacing the first observed candidate just because its detail was temporarily unavailable. It also preserves the existing wrong-ACK-versus-real-lookup rejection. A lost ACK supplies no association; only the first valid `posted` observation can do so. Malformed/mismatching observations are terminal, not candidates.

Do not cache a confirmed public result. A later authorized duplicate submit performs same-attempt read reconciliation again, using the sticky association. It can confirm the same object, become inconclusive, or become terminal; it cannot echo a previously good hint after a newly observed failure.

## 5. One admission contract, endpoint-specific evidence

Use a private discriminated result equivalent to `confirmed(exactDetail) | contradicted | inconclusive`. Keep the existing public outcome contract: both non-confirming results return **`{ kind: 'indeterminate', draft }`** with no `technical` field. Internally, contradiction sets `conflicted` permanently; inconclusive leaves `sent` and the sticky association intact. This is an explicit recovery policy without a new production retry API.

Catch rejected SDK calls **at their invocation boundary**, where operation, requested ID, handle and paging context are known. Validate a resolved value outside that error classification. Do not let a successful malformed value cause a property-access exception that is then mistaken for a transport failure. Keep validation local and limited to the fields consumed for admission/output; no second general Board read model.

### 5.1 Classification table

All sent-attempt rows apply to both create and reply unless stated otherwise.

| Observation / stage | Classification and action |
| --- | --- |
| Writer invocation rejects after `sent` is set, including a lost ACK or typed refusal | **Inconclusive write outcome.** Do not infer no-write or dispatch again from the error. Later submit may perform lookup only. No new submission ID. |
| ACK resolves malformed or contradicts the frozen command/previous association | **Contradicted.** ACK alone never confirms. Do not repair its fields from later reads. |
| ACK resolves valid and matching | Bind association; continue to `posted` and required detail. Not a confirmation. |
| `posted(submissionId)` resolves malformed, wrong scope/author/payload/operation, noncanonical ID, or a different sticky association | **Contradicted.** No search for a nicer receipt and no later adoption when the fault clears. |
| `posted(submissionId)` rejects with board-origin `BoardError`, status `404`, code `post_not_found` | **Inconclusive correlation.** This endpoint has not supplied an exact readable candidate to corroborate. Even with an earlier ACK/confirmation, retain its association and withhold cached success; do not infer no-write or unbind it. Later exact lookup may recover. |
| Bound detail invocation rejects with board-origin `BoardError`, status `404`, code `message_not_found` | **Contradicted, terminal.** For create this is the exact observed candidate ID. For reply traversal this is the exact preflight-bound root operand. It establishes no readable detail for that operand under this handle, not global absence or proof of zero writes. Never apply this rule to a prerequisite read, another handle, a different endpoint or a different ID. |
| `me`, lookup or required detail rejects with authentication/authorization failure (`401`/`403`), rate limit (`429`), transient/transport/abort/`5xx`, or unknown error | **Inconclusive acquisition** for a sent attempt; no hint and no resend. A denial exception does not prove an exact object mismatch. Do not turn rate-limit metadata into a retry scheduler in this cut. |
| Detail rejects with `400/invalid_request`, generic/wrong-code `404`, mismatched status/code, or a handle-origin/error-shaped lookalike | **Inconclusive acquisition**, not an exact-negative witness. `invalid_request` is not an object-specific negative code; never infer exhausted paging from it. Raw backend `HttpError` is not the public-handle `BoardError` contract. Do not branch on error-message text. |
| Detail resolves with malformed consumed envelope/fields, mismatched root/thread/space, wrong exact reply, tombstoned root/candidate, edited candidate, or conflicting matching rows | **Contradicted.** A successful response violating the admitted association/contract is a terminal admission failure even when it cannot prove the real write absent. This includes `null`, missing `message`/`replies`, malformed `by`/`task`/consumed labels, not just a clean boolean mismatch. Unrelated tombstoned replies remain valid page members. |
| Valid non-final reply page does not contain the candidate | **Continue this read**, not confirmation or absence. No state advance or technical output from a partial traversal. |
| Valid anchored traversal reaches a short/empty final page without the exact reply | **Contradicted.** Qualified scoped omission under this pinned local detail contract; same terminal policy as an absent canonical create ID. |
| Required later page rejects inconclusively before a witness/end | **Inconclusive.** No absence inference from earlier pages. Retain association; next submit starts traversal at the root again, not an uncommitted cursor. |
| Successful page has invalid/repeated/backward continuation, duplicate/cross-root membership, or otherwise cannot be the requested local window | **Contradicted.** Do not normalize it to an empty page or escape through a catch as a transient error. |
| Exact `posted` plus valid exact matching detail, with no contradiction in consumed evidence | **Confirmed.** Format the result only from the admitted observation and frozen scope. |

Successful `me()` identity/capability mismatch remains F34's permanent stop, distinct from a rejected `me()` read. Preserve the existing ready-attempt preflight policy: rejected/invalid targets produce terminal no-write with the canonical draft; writer mismatch after the last preflight await permanently stops before dispatch. The shared receipt classifier is for dispatch/readback, not a reason to rewrite this reviewed preflight behavior.

### 5.2 Exact positive oracles

**Common candidate fields:** canonical safe positive decimal `id`; nonempty `thread`; `deleted === false`; `editedAt === null`; exact `channel`, `storedText`, `noSync`, and `by.actor/principal/profile`; agreement with any sticky association. Validate containers before accessing nested values. Consumed labels must be a valid string map; they are descriptive data, never authority or a way to infer a decision/result role.

**Create:** `re === null`, `replyTo === null`, a task with exact frozen writer owner and exact ordered prerequisites. Call the same handle's `thread(candidate.id, { limit: 1 })`. Its root must be that exact ID/thread and independently satisfy the same command predicates. No need to enumerate unrelated replies to confirm the root; do not require new-task state or version to remain unchanged after legitimate task activity. An invalid consumed envelope still cannot confirm.

**Ordinary reply:** candidate ID differs from the frozen root ID; `re` is that root; `thread` is the preflight key; `replyTo === null`; no task on the candidate. Traverse `thread(rootId, { after: rootId, limit: 32 })`, then use the previous page's last message ID as `after` until the candidate is found or a qualified end is reached. Every page must anchor to the same live task root, exact channel and thread. Root text/author/task status need not equal the reply's frozen payload; root disappearance or a lost task/root association is not ignorable.

For each consumed page, validate its array and all membership/order fields before accepting a matching row: canonical distinct reply IDs strictly after the requested `after`, ascending in the pinned local numeric ordering, correct root/channel/thread, and no task-shaped reply. Other replies may legitimately target another reply; only the candidate must have `replyTo === null`. Do not require unrelated replies to share the candidate's author/text/privacy. Validate the candidate's full command-bound fields against both the attempt and `posted`. A duplicate candidate or a later contradictory row in that same page cannot be hidden by returning from the first `find`.

A full page without the candidate requires continuation; a short page without it is terminal omission. Never substitute the returned log cursor, a tail window, a search result, a time/text match, or a fabricated end. Once a fully validated page contains the exact candidate, later unrelated pages are unnecessary. No whole-thread materialization, arbitrary new page budget, or cross-page snapshot guarantee is needed.

Use exact admitted detail for `id`, `rootId`, owner and descriptive labels. Require only the consumed command/association facts to agree, not all mutable labels/task/version fields between ACK, lookup and detail. Only confirmed may produce `vb read '<canonical-id>'` and the existing literal qualification **`only on a CLI connected to the same Board`**. No command derived from draft text/labels, credential, `--from` guess, mutation/release equivalent, clipboard result or CLI execution claim.

### 5.3 State and duplicate-call rules

- Keep `ready → sent` before calling the writer; there is no edge back to `ready`. Set `busy` before any awaited submit work and release it in `finally`.
- A concurrent valid duplicate while busy returns retained indeterminate and does not call SDK methods, change association or send. Wrong payload/caller still gets changed/denied without mutation.
- After an inconclusive result, another identical submit checks the frozen writer, calls the same `posted` key, then required detail. No automatic retry, write replay, ID reallocation or alternate backend/profile.
- After contradiction, identical authorized submits remain indeterminate without further SDK acquisition, even after the fault clears. Preserve the canonical draft and suppress technical output. `no-write` likewise remains no-write without another dispatch.
- A later duplicate after confirmation must revalidate; detail refusal/malformed observation can terminate it and read failure can withhold success. A terminal transition cannot be overwritten by another call because the busy guard serializes attempt work.
- A fresh preparation instance, even over the same backend/profile, has no prior attempt. Missing ID returns indeterminate without inventing draft/creator provenance. A separate explicit preparation is not recovery of this attempt; this cut offers no automatic new-attempt suggestion or cross-attempt deduplication claim.

## 6. Owned implementation/test disposition for I3bw

Only the first two paths below are the frozen uncommitted I3b implementation delta. Caller inspection found `LocalRequestPreparation`/`LocalRequestSource` used only by `tests/contract/requests.test.ts`; no route is wired to them. Language-server navigation was unavailable, so that inventory used source-reference inspection. This draft does not authorize edits to accepted shared read/auth code.

| Path / region at frozen revision | Keep | Rewrite / remove |
| --- | --- | --- |
| `src/server/board/local-requests.ts` | Provisioned handle/installation, canonical draft and decimal-ref rules, mention scanner/freeze, `json#` refusal, immutable draft/text/identity, policy checks, real target preflight, final writer ordering, busy guard and write-once dispatch. Keep no-write/changed/denied public semantics. | Rewrite `matches`/`isReplyRoot` as safe consumed-field admission predicates, the ACK/lookup adoption portion of `submit`, and `#corroborates` into the shared typed admission. Make first valid observed association sticky before detail. Remove boolean-only corroboration and broad receipt catch that erases endpoint/phase. Keep no parallel legacy branch or compatibility shim. Build technical output from the admitted exact record. No exported framework or new production consumer. |
| `tests/contract/requests.test.ts` | Official in-memory backend and close hook; real write-then-throw lost ACK; independent root/reply/owner/prerequisite/privacy observations; changed input/caller/source tests; 10,000/10,001 UTF-16 checks; ambiguous-send/no-content-search; wrong ACK; F31 exact outgoing text and data-block controls; F34 ordering; busy-thread positive; all four exact `.prepare` tags. | Extend the existing association-fault matrix to cover the missing typed create negative, successful malformed observations and parity of terminal behavior. Add narrowly scoped recovery/binding/concurrent-call oracles below. Replace generic message-regex-only error assertions where typed evidence is required. Remove expectations that allow a conclusive contradiction to revive, unchecked candidate-to-hint shortcuts, or absence inferred from partial paging. Do not delete the busy-thread positive or weaken fault assertions to mere non-throw. |
| `package.json`, `package-lock.json`, `tsconfig.core.json` | Pin, versions, scripts, includes and `test:contract` registration. | No change needed. No empty `U.commands` file or script to manufacture a pass. |
| Green `a8d9efc` code and tests, including `local-reader.ts`, `read-model.ts`, Board/auth/access/route/presenter and browser evidence | Entire accepted baseline. Use the named supporting cases in §8. | No change required by this receipt replan. No new read adapter, auth convention, UI or browser gate. |
| I3b rounds 1–3, P3/P4 evidence, ledger and repo lessons | Preserve as review history, including the F32 recurrence, F31/F34 static closures and F33 not-yet-executed tags. | This task changes none of them. Coordinator owns any later adoption/evidence/ledger accounting; historical red evidence must not be rewritten as green. |
| This replan | Uncommitted candidate for independent review. | Review before I3bw. No red implementation commit as a prerequisite or cleanup shortcut. |

## 7. Exact regression oracles

These are **required future cases, not results**. Every injected fault starts from the real official local backend; wrappers alter the named observation or reject the named invocation, not create a fake committed write. Use fresh isolated fixtures and `finally`/test cleanup. No hosted credentials, sleeps, browser or CLI required.

For every sent-attempt failure case, assert the exact canonical retained draft, absence of `technical`, unchanged submission key/outgoing payload, one intercepted write invocation, and an independent real-store read of the one landed object where the writer actually committed. For every terminal case, clear the fault and repeat the same submit: still indeterminate, no hint, no additional acquisition or write. For every inconclusive case with a real commit, clear only that read failure: the same attempt confirms the same object with no second write. These paired recovery assertions distinguish the classes; an immediate indeterminate alone does not.

| Required case / literal tags in its title | Setup and distinguishing oracle |
| --- | --- |
| **R1 — absent canonical create receipt is terminal** `[EV04.prepare EV09.prepare EV18.prepare]` | Await a real create then lose its ACK. On recovery replace only `posted().id` with an unused canonical decimal ID. Let the real same-handle `thread(thatId)` reject; assert exported `BoardError`, board origin, `404/message_not_found` at that operand, not a message regex. The original task independently exists. Clear lookup corruption: never adopt it or emit a hint; one send. This must fail the frozen F32 behavior. |
| **R2 — absent canonical reply receipt is terminal** `[EV05.prepare EV09.prepare EV18.prepare]` | Keep the existing lost-ACK absent-reply case using a real, fully traversed root detail with no such candidate. Assert qualified end, retained draft/no hint, one real reply and no revival. Separately inject the exact typed root-detail negative only after the real preflight and commit, at the intercepted bound root call; same terminal outcome. The injected refusal is not claimed as an observed hosted permission change. |
| **R3 — unavailable reads remain same-attempt recoverable** `[EV04.prepare EV05.prepare EV09.prepare EV18.prepare]` | Parameterize create/reply, lookup/detail and representative auth (`401`/`403`), rate (`429`), transient (`503`/plain transport error), and unknown errors. Include `posted`'s `404/post_not_found`; detail's wrong-code/generic `404`, `400/invalid_request`, status/code mismatch, handle-origin `BoardError`, raw backend error and error-shaped lookalike. Do not mutate a successful `me()` identity. On restoration, same exact candidate confirms with one write, retained source/key and no cached hint during the failure. |
| **R4 — successful malformed/contradictory responses are terminal** `[EV04.prepare EV05.prepare EV09.prepare EV18.prepare]` | Extend real observation faults at ACK, `posted`, and detail: null/missing consumed envelope; missing/malformed author/task/labels; wrong canonical ID/thread/channel/root; root-ID-as-reply; noncanonical observed ID; tombstone/edit; mismatching text/privacy/author/owner/prerequisites. Include the existing reply-detail mismatch and create-thread mismatch. Clearing any fault cannot revive the attempt. No malformed success may be treated like a rejected read promise. |
| **R5 — candidate survives inconclusive detail without being replaceable** `[EV04.prepare EV05.prepare EV09.prepare EV18.prepare]` | Lose ACK, allow a valid real `posted` candidate, then fail detail transiently. Restore detail and lookup unchanged: confirmation allowed. In a separate fixture, change the next lookup to another existing otherwise matching same-writer object/association: terminal, even when the original candidate returns later. Retain the wrong-ACK-versus-real-lookup control. This tests sticky association, not just a field inside the implementation. |
| **R6 — paging distinguishes absence from incomplete read** `[EV05.prepare EV09.prepare EV18.prepare]` | Retain 32 earlier real replies, the landed target, and a newer reply so `thread(target, {limit:1})` demonstrably returns the newer one. Correct forward traversal confirms target on page two. A later-page rejected read is inconclusive and recovers from root on next submit. A valid full page without target continues; a qualified short/empty end without target terminates. Successful repeated/backward/noncanonical continuation, cross-root membership, or duplicate conflicting target rows terminates; validate the whole returned page before accepting a first matching row. |
| **R7 — sequential/concurrent duplicate calls never dispatch twice** `[EV04.prepare EV05.prepare EV09.prepare EV18.prepare]` | For both operations, pause the first real write or its readback with a deterministic promise barrier; an identical concurrent submit returns retained indeterminate without another SDK call. Release and reconcile to one independently observed object. Repeat after confirmation: only reads. Then inject transient read failure (no cached success), restore (same-object recovery); separately inject conclusive contradiction (no revival). No time-based race or timers. |
| **R8 — retained local preparation contracts** existing titles/tags | Preserve exact normal create and ordinary-reply readback, canonical no-write draft, input/caller/profile/instance changes, same-text unrelated object rejection, frozen outgoing mention text for both writers, unsupported data blocks with/without handles, and identity loss during target preflight versus before reconciliation. For F34, restoration still cannot revive; preflight has zero sends, reconciliation has one send and zero lookups after mismatch. Keep independent root/reply `noSync` and unchanged-block assertions. |

Typed refusal injections must construct the pinned **public** `BoardError` with the intended explicit origin/status/code at the wrapped call. A real local negative supplies R1's non-synthetic control. Do not claim a manufactured error proves provider permission changes, or use a refusal from another operand/reader as evidence about this one. Confirmed-result assertions must include the exact observed ID/root/owner/labels and qualified read-only CLI string; all other outcomes lack it.

## 8. Review and targeted green gate

**Do not run this gate against the frozen red code.** First independently review this plan against D9/D13 and all three I3b reviews. Then implement only the reviewed inventory, update the directly affected assertions, and independently review the complete I3bw delta. No local green result closes a production AC.

The implemented `K.requests` titles must retain literal `EV04.prepare`, `EV05.prepare`, `EV09.prepare`, `EV18.prepare`, including applicable new regression parents. Before execution, inventory exact matching titles and named subcases; each of the four selectors must have nonzero applicable coverage. The frozen inventory in [round 3](board-desk-i3b-code-round3.md#f33--exact-selector-inventory-not-run) remains historical, not the future run's count.

After the final implementation edit and review convergence, the coordinator's bounded gate is the existing locked toolchain followed by the selected request cases and three named supporting cases:

```sh
set -e
npm ci && npm run typecheck && npm run lint && npm run build:core
node --test --test-reporter=spec \
  --test-name-pattern='(?:^|\[|\s)EV(?:04|05|09|18)\.prepare(?=\s|\])' \
  dist/tests/contract/requests.test.js
node --test --test-reporter=spec \
  --test-name-pattern='^(reads exact-space Board task and reply pages into the presenter, including all terminal states|two real stores with the same channel and message ID stay independently bound|live sessions compose with independent team proof and current policy, not signed team or role claims)$' \
  dist/tests/contract/board.test.js dist/tests/contract/auth.test.js
```

Use the pinned Node `24.22.3` / npm `12.2.2`. Stop on any failed command; do not continue a gate after failed compilation. These commands are a future gate specification, not commands executed by this design task. No whole test suite, CLI interop run, provider probe or browser stage is needed for unchanged read UI and this unwired preparation seam.

| Selector | Required local evidence | Accounting limit |
| --- | --- | --- |
| `EV04.prepare` | Existing real create/limits/needs/owner/no-write cases plus R1 and applicable R3–R5/R7/R8; `K.board` exact-space and independently bound real-store controls. | No assistant assignment, upload/limits across deployment, hosted ownership or production create. |
| `EV05.prepare` | Real ordinary reply, root-versus-reply privacy and unchanged hold; R2–R8 as applicable, including the page-two positive. | No attachment-reference recovery, Slack suppression or actual compose/reply surface. |
| `EV09.prepare` | Exact admitted canonical read operand, qualified read-only technical output, and its absence in every unknown/terminal case; duplicate/transient recovery never returns a stale hint. | No CLI invocation, cross-read, clipboard operation, unsafe unblock equivalent or broader command parity. |
| `EV18.prepare` | Frozen input/submitter/writer/source identity, actual owner, sticky observed association, F34 ordering, no replacement-instance recovery; named `K.auth` and `K.board` support. | No hosted ACL, verified creator provenance or durable authority. |

The two named `K.board` cases and the named `K.auth` case are supporting coverage, **not** tests carrying `.prepare` tags. `U.commands` is still a planned, uninstantiated path in the overlay; do not report it as run or silently passed. The real local assertions live in `K.requests`; report that mapping explicitly without creating a no-op file or editing the selector ledger in this task.

A green handback records actual selected top-level/subtest names, per-selector coverage, pass/fail/cancel/skip counts, and the exact tree/toolchain. Missing selector matches, skipped intended regressions, a nonterminal R1/R2/R4, inability to recover R3, or a second write fails the gate. Unselected supporting-file tests may be reported as filtered, never credited. No count or result is predicted here.

## 9. Acceptance and static handback

This proposal retains D9's original write-once/frozen-attempt acceptance while replacing the red admission strategy. It claims neither confirmation nor contradiction is a production recovery protocol. There is no receipt persistence across restart, protected creator mapping, deployed mutation, authoritative hosted scope, selected-assistant enforcement, file-count/size/upload/download/retry proof, external privacy/suppression, actual failed-compose recovery, CLI cross-read, approval/release or phase/milestone credit.

I1ah's lossless hosted reader gate, I2h/I3c's current identity/provenance and Q6 recovery boundary, I3d's deployed attachment obligations, Q5's exact-hold fence, Q7's topology/mediation and later authorized product/milestone evidence remain unchanged. The unresolved product work is not removed by local unsupported-input or terminal-admission behavior. Board remains the sole task authority; process-local attempt state is only command/reconciliation evidence.

Static consistency check for this draft: the endpoint table distinguishes `post_not_found` from exact bound `message_not_found`, handles returned malformed values separately from rejected calls, and distinguishes incomplete paging from qualified omission; both operations share the same irreversible contradiction transition. The disposition covers both owned implementation/test files and leaves the green baseline and coordinator-owned evidence untouched. R1–R8 and the four literal selectors name the future positive, terminal and recoverable oracles. This is a source-based plan check only, not independent plan approval or an execution gate. Leave this document uncommitted for that independent review.
