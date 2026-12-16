# I5b — local dependency and rename boundary

**Baseline: `828b4b13417cf3f896d392d052870ba2a32795ff` (`828b4b1`). Static design for independent review, not implementation authorization.** Application and test findings below come from that tracked revision, not the working-tree implementation. Only this plan is written. Interrupted `LC.files` is neither an input nor a dependency; do not reuse, repair or continue it.

## 1. Decision

There are three different answers; they must not be presented as one completed settings feature.

| Candidate | Finding at the baseline | Disposition |
| --- | --- | --- |
| Real Board dependency replacement/removal and read-back | Creation with `needs` and dependency observations exist. No tracked Desk dependency setter, mutation-admission contract, replacement/removal tests or CLI round-trip exists. A new official-local composition has not established the relevant effect/lifecycle contract. | **No newly established executable cut under the requested restrictions.** §7 names the missing contracts and observable controls. This is not a claim that Board lacks a dependency API. |
| Canonical display rename, configuration layer only | The real ordinary settings core already edits `displayName`, retains `spaceId` and `settingsId`, increments the revision and provides separately authenticated read-back. Existing tests exercise this. It performs no Board operation. | **Bounded and already implemented.** Reuse it; do not create a second rename store or wrapper merely to produce a new checkpoint. It is not a rendered D3 feature. |
| Dependency draft validation against supplied observations | The existing source-bound `BoardReadBatch`, access predicates and reducer support a synchronous, read-only inspection of a proposed graph. No provider call, write acceptance, durable receipt or atomic-snapshot claim is needed. | **Viable new preparatory cut:** the two-file pure validator in §§4–6. Positive means checked against the supplied observations only, never “Board accepted this edit.” |

Recommend the pure validation cut for independent review. Keep real dependency writes and the settings UI closed. If the next task requires an actual Board edit or a user-visible rename, report the blocker instead of substituting this preparation as delivery.

No C-8, D-2, D-3, `EV11.local`, hosted selector or milestone is passed by this plan. In particular, a pure graph test is not P3's **actual Board validation**, and settings-core tests alone do not cover `W.spaces`.

## 2. Controlling requirements

- [PRD](../../research/fable-5.2-max/board-desk/prd.md): C-8 displays and modifies “排在……之后”; B-1 includes prerequisites at creation; D-2 creates a space from name/scenario/audience; D-3 changes name, connected channel, eligible assistants and approvers. Board alone owns task/dependency/lease/result truth; configuration may hold display names and templates. CLI and Desk must operate on the same Board.
- [P1 clause expansion](board-desk-delivery-evidence.md#3-requirement-to-ac-to-slice-traceability): C-8.a–c requires authorized replacement/removal, actual backend validation, no false unlock for pending/failed/canceled predecessors, cycle/forbidden-reference handling, and both directions of CLI interoperability. D-3.a preserves canonical identity/path. These obligations remain intact.
- [P3-11 and I5b/I5c](board-desk-delivery-corrections.md#3-independently-reviewable-delivery-cuts): real settings depend on I3c; restricted creation additionally needs I5c/Q10/X8; active issuance/decision changes need I4a and the protected I4c cutoff. Slack, assistant and GitHub activation have separate I6b/I7b/I8b gates. No protection-off switch.
- [P3 selector table](board-desk-delivery-corrections.md#4-reciprocal-selectors-paths-and-evidence-amendments-to-p1-7): local `EV11.local` joins `K.board`, `K.config`, `W.spaces`; hosted `EV11.dependencies` joins `K.board`, `W.dependencies`, `P.board`, `P.own-agent`. The latter requires actual replacement/removal, failed/canceled predecessors, cycles/forbidden references and Desk↔CLI observations. The former is not permission to relabel synthetic inputs as backend observations.
- P3-11 preserves D-2 repeat-create idempotency and audience enforcement **from the first write**, including independent-principal and preview probes. Saving a name/audience record, or creating publicly then tightening, cannot satisfy it.
- P3-19/Q6 separates genuine configuration and disposable observations from non-cache creation, decision, invalidation and recovery evidence. This proposal adds none of the latter.
- [D18 independent review](board-desk-i5a-catalog-settlement-replan-review.md), [pin-bound job inventory](board-desk-i5a-catalog-job-inventory.md) and [unanswered public lifecycle questions](board-desk-i5a-catalog-upstream-contract.md) control unsupported settlement claims. They do not revoke verified ordinary settings or generic I3b preparation.

## 3. Tracked inventory

Line references in this section refer to `828b4b1`.

| Path / symbol | Actual operation and limit |
| --- | --- |
| `package.json`, `package-lock.json` | SDK pin is `@vercel/board@0.57.0`; manifest pins Node `24.22.3`, npm `12.2.2`, TypeScript `5.9.3`. No dependency-edit browser/provider script exists. A package pin is not a dependency mutation or lifecycle proof. |
| `src/server/board/local-requests.ts:10–13,30–37,276–306` — `LocalRequestSource`, `CommandTarget`, `canonicalDraft` | The writer facet exposes `tasks.create`, not a dependency setter. Its commands are create/reply. Create accepts an ordered, frozen, unique list of at most 20 valid local root references. That is the existing **create** envelope, not an established dependency-edit limit. |
| `src/server/board/local-requests.ts:405–418,817–831,953–984` — `matches`, send path, `#checkTargets` | Create sends actual `needs` through `tasks.create`; receipt matching requires the exact list. Preflight reads each actual root, checks its identity/channel/thread/liveness, rejects canceled roots and checks read access to the observed channel. Failed predecessors are not converted into completed predecessors. This does not validate a replacement graph on an existing task. |
| `src/server/desk-routes.ts:640–645,874–910,1283–1303` — `prerequisite`, create witnesses/options | Existing Home creation resolves authorized cross-space prerequisites and retains relevant observations. The route form excludes canceled roots. Neither the selector nor creation read-back edits an existing task. The command path at lines 543–544 covers create and ordinary replies, not dependency editing. |
| `src/server/board/local-reader.ts:48–76,181–198,266–365` — event folds, `taskFacts`, `readLocalBoardSpace` | Copies actual `task.needs`; recognizes `task.needs_changed`; enumerates all task states and endpoint-specific pages, preserving detail and tombstones. Event recognition is not an exercised setter. This reader performs acquisition, so it is **not** invoked by the proposed pure cut. |
| `src/server/board/read-model.ts:28–38,65–76,212–263` — `BoardTaskFacts`, `BoardReadBatch`, `collectBoardRead` | Full `needs` belongs in root task facts. A batch binds exact source, space, selected roots and reconciled records; its documented contract is “completed traversal, not an atomic snapshot,” but its fields carry no acquisition-completion or policy-currentness certificate. `finish()` requires a task object in winning live-root detail, not validation of nested `needs`. Neither the type nor reducer establishes complete cross-space closure or dependency-edit authority. |
| `src/server/board/read-model.ts:345–378` — `projectBoardSpace`; `src/domain/request-view.ts`; `src/server/desk-html.ts:992,1290` | Current presentation provides one dependency hint only when the dependent is waiting, has exactly one non-self prerequisite and that prerequisite survives selection in the same batch. Multiple/cross-space/hidden/deleted prerequisites do not become an invented hint. This is not the complete C-8 dependency list or an editor. |
| `src/server/access.ts:9–16,77–100`; `src/server/auth.ts:90–95,201–210` | Space rights are read/create/reply/approve, not dependency-owner/manage rights. Configuration has `space.configure`; typed command evidence covers decisions/cancel, not dependency edits. Neither read, create, admin status nor approver membership may be silently reused as Board dependency-edit authority. |
| `src/domain/space-settings.ts:12–25,52–75` | Configuration separates `displayName` from canonical `spaceId` and opaque `settingsId`/revision. The exact value schema contains only schema version, name and template: no dependency graph, audience, assistant, approver or integration activation. |
| `src/server/space-settings.ts:187–203,226–297,299–365` — ordinary settings core | Owns a real process-local Map. `editSpaceSettings` consumes a scoped config mutation context, checks current admin/read admission and the exact expected row ID/revision, replaces only the value at the same canonical key, then checks publication authority. `readSpaceSettings` uses its own authenticated context and observation currentness. This is genuine configuration, not a simulated Board backend or durable store. |
| `src/server/desk-routes.ts:22,38–44` — `ReadSpace`, `BoardRevision` | Rendered space titles come from the injected read publication. The tracked route/render code does not consume the ordinary settings store. Changing its `displayName` alone does **not** update the visible sidebar, space page or detail. Wiring that is shared-route work, excluded here. |

### Existing test coverage, not newly executed evidence

- `tests/contract/board.test.ts`: real SDK creation with prerequisites; waiting hints; cross-space privacy; changed/deleted prerequisite observations; same-source versus independent-store separation. Reducer fault fixtures at lines 424–485 are expressly normalized observation fixtures, not claimed SDK response shapes.
- `tests/contract/requests.test.ts`: actual create payload/read-back, ordered/frozen `needs`, missing/forbidden/canceled targets and live authorization. This is creation, not existing-task replacement/removal.
- `tests/contract/request-routes.test.ts` and `tests/e2e/compose.spec.ts`: current authenticated Home create/prerequisite behavior. Do not modify or reuse interrupted working-tree compose work.
- `tests/contract/events.test.ts`: dependency-associated rebuild/privacy cases and a synthetic consistency case named `dependencies`. That synthetic case is not a real `tasks.needs` operation.
- `tests/contract/space-settings.test.ts`: S1 actual name/template edit with independent read and unchanged canonical/row identity; S2 exact schema; S3 same-revision competition; S4 wrong instance and remove/reinsert ABA; S5–S7 scoped auth, CSRF and late revocation; S8 genuine Map transition versus lost acknowledgement; S9 frozen values/current observations.
- `tests/support/space-settings-fixture.ts` constructs the real auth/settings modules with fixture-owned authority. Its signed credentials and actual Map mutations are useful local config controls; supplied Board rights are not hosted ACL evidence.
- There is no tracked `tasks.needs` invocation in `src` or `tests`. `tests/e2e/dependencies.spec.ts`, `tests/provider/board.test.ts` and `tests/contract/config.test.ts` are planned selector paths, not present baseline gates. Do not invent empty versions or count another file as closing them.

The historical [provider research](board-desk-provider-evidence.md) names `tasks.needs` and owner/manage requirements from SDK **0.50.0** documentation. It is a discovery lead, not a verified 0.57.0 invocation signature, concurrency contract or CLI command. No setter syntax or CLI equivalent is invented here.

## 4. Proposed pure validation cut

### Exact file boundary

If independently authorized, add only:

1. `src/server/board/dependency-validation.ts` — one synchronous `validateLocalDependencyDraft` function and its input/result types.
2. `tests/unit/dependency-validation.test.ts` — deterministic normalized-observation and local policy controls in §5.

Reuse, without editing, `src/server/board/read-model.ts`, `src/server/access.ts` and `src/server/config.ts`. The new module belongs beside the server-only batch contract, not in a second frontend task model. `tsconfig.core.json` already includes both new paths.

Do not edit `local-requests.ts`, `local-reader.ts`, `events.ts`, `auth.ts`, `space-settings.ts`, `desk-routes.ts`, `desk-html.ts`, the loopback harness, current compose callers, package/lock files, selectors or ledger. No route, button, hidden fixture endpoint, config writer, dependency command, SDK client, browser, listener, worker, persistent store or timer is added. No existing exported contract changes and no current caller migration are needed for this unactivated preparation.

### Inputs and trust boundary

Keep trusted observations separate from the untrusted proposed edit:

- **Trusted context:** an independently supplied binding `{ tenantId, installationId, boardId, source }`, current `AccessConfig`, `VerifiedSubject`, exact per-space `BoardSpaceRights`, and caller-owned completed local `BoardReadBatch` observations. The installation/Board stamps must agree with the configuration and subject's installation; every batch's source must be the bound object itself, not a matching channel or source string.
- **Requested draft:** `{ target: { spaceId, rootId, version }, needs }`, where `needs` is the complete ordered replacement array. An explicit empty proposal means removing every prerequisite; it is not an observation that Board currently has no prerequisites.
- Context is construction/caller-owned input, never fields accepted from a browser payload. Its supplier must establish completed acquisition and current read policy independently. `BoardReadBatch` has no field that certifies either: neither possession of the type nor calling `collectBoardRead.finish()` supplies that proof. This cut implements no production supplier, session freshness, graph acquisition or mutation authority.
- Completeness is checked **at every reached non-target root**: require an explicit full outgoing `task.needs` array from its winning detail observation. The real `local-reader.ts:181–198` validates that array; the reducer does not validate its nested shape. Missing or malformed outgoing observations cannot become leaves. The target's outgoing edges come exclusively from the proposal; its discarded old `needs` is not an input to closure resolution.
- The call is synchronous over owned, non-reentrant data. It has no asynchronous reader callbacks or retained registration. Inputs are not mutated; the returned result contains only copied scalar facts and the copied draft, never input containers or a shadow task graph.

A target version match binds the draft only to the supplied winning root version. It is not a Board compare-and-set token, backend freshness assertion or concurrent-writer fence. Separate batches may have been acquired at different times; complete reachable information below means complete for this supplied graph, not a single current Board snapshot.

### Required algorithm, graph and outcome ordering

Apply these stages in order:

1. **Draft syntax, before observation access.** Require the exact draft and target fields above. Target `spaceId`/`rootId` must be nonempty strings; `version` must be a nonnegative safe integer. Missing/extra fields, null/array/non-object containers, non-array `needs`, holes, non-string/empty entries and duplicate proposed IDs produce `invalid-draft`. Check every array index, not a predicate that skips holes. Do not coerce, trim IDs, sort, deduplicate or truncate. A syntactically valid but unmatched root/version is instead `unavailable`. Do not import the create-only 20-reference limit.
2. **Binding and batch envelopes, before protected contents.** Check the independent installation/Board/source binding and every batch's source and space identity. Malformed envelopes, mismatched scope/source or duplicate space IDs yield `unavailable`, including duplicates or mixed sources in otherwise unrelated or unreadable envelopes. Do not inspect titles, selections or records to make these checks. Matching strings cannot establish source identity.
3. **Read admission, before indexing.** For each correctly scoped envelope, call the existing `authorizeSpaceAction(config, subject, { action: 'read', spaceId }, rights)` with its exact independently supplied rights. Exclude a denied batch entirely: do not enumerate or validate its selections/records, include its associations in conflict checks, or return its title. Denial alone does not poison an unrelated readable graph. It makes the target or an edge unavailable only if that required root cannot resolve from admitted observations. Missing/failed acquisition supplies no successful empty observation.
4. **Admitted identity index.** Inspect only readable batches. For every admitted record require a nonempty map key equal to `record.id`, nonempty `rootId`/`thread`, and `record.channel === batch.space.id`. Across all admitted rows, a record ID must keep one root/thread/channel association, a thread must name one root, and a root must keep one channel and thread. Conflicts yield `unavailable`; do not choose a last batch or reconstruct a winner. This is a call-wide identity check even for rows outside the eventual closure, but never includes denied contents. For a root lookup candidate require `mapKey === record.id === record.rootId === selectedId` with selection in that same batch and `replyTo === null`. Legitimate replies may contribute associations, never root candidates; unselected rows cannot resolve a root.
5. **Target and reached-root resolution.** Resolve the target from that index in the exact requested space and at the exact requested version. It must be a live selected task root (`deleted === false`) with a nonnegative safe-integer observed version, task facts, and nonempty string owner and state. Apply the same live-root/fact requirements to every reached predecessor; copy its observed version rather than inventing an expected version. Deleted/missing/unselected roots, replies, missing task facts and target version mismatch all yield the same `unavailable`. Do not recover them from summaries, titles or another channel. Liveness and task/outgoing completeness are required only for reached roots; unrelated missing roots do not become a graph-wide completeness requirement.
6. **Exact resulting graph.** Let T be the resolved target. Its outgoing list is the proposed `needs`; every other reached root's outgoing list is its explicit full observed `task.needs`. At each such non-target root require a dense array with every index present and every value a nonempty string. Only explicit `[]` establishes a leaf. Missing, non-array, sparse or malformed observed edges yield `unavailable`, not `invalid-draft`. Repeated observed edges are not by themselves cycles or a reason to rewrite the observations. Resolve IDs exactly in the admitted same-source index, including independently readable cross-space roots. The graph is the least reachable closure from T under these lists. If traversal returns to T, use the proposal again, never T's old edges. Do not inspect, validate or follow discarded old `needs`; an unrelated cycle or incomplete outgoing list outside the closure is irrelevant.
7. **Complete resolution takes precedence over cycles.** Use an iterative visited/active-path traversal. A self-edge or back-edge records a cycle but must not end traversal: resolve every remaining reachable branch before returning a cycle result. Any unresolved/inadmissible/malformed required observation yields `unavailable` even if a cycle was already seen, independent of edge order. After full resolution, any reachable cycle yields `cycle-in-observations`, including a downstream cycle that never returns to T. Shared DAG ancestors are not cycles. Only a completely resolved acyclic closure yields `checked`.
8. **Observation, not scheduling.** Preserve state strings exactly, including pending, failed, canceled, completed and unfamiliar states, for the target and returned direct predecessors. Do not infer completion from terminality or readiness from removal. The existing create path's canceled-root rejection remains unchanged; this graph inspection establishes neither whether Board allows a proposed reference nor whether the dependent can run.

Envelope/binding and admitted-identity faults are call-wide; outgoing completeness and cycle analysis are closure-local. Thus an old prerequisite actually present in a correctly scoped denied batch does not prevent removing it, but retaining any path to it without an admitted resolution does. Denied contents never create identity conflicts. Admission proves only supplied local **read** eligibility, not backend forbidden-reference behavior or edit authority.

### Exact result contract

Return exactly one of these shapes, with no extra fields:

- `{ kind: 'invalid-draft' }` — malformed requested structure; no Board-derived content.
- `{ kind: 'unavailable' }` — any binding, admitted-identity or required-resolution failure; the identical title-free, ID-free, count-free object shape for denied, missing, deleted, stale, malformed and ambiguous evidence.
- `{ kind: 'cycle-in-observations' }` — the fully resolved proposed reachable graph contains a cycle; no path, IDs or partial observations.
- `{ kind: 'checked', scope, target, needs, predecessors }` — only the fields defined below.

| `checked` field | Exact content |
| --- | --- |
| `scope` | Copied scalar `{ tenantId, installationId, boardId }` from the admitted independent binding. |
| `target` | Copied scalar `{ spaceId, rootId, thread, version, state }` from the resolved target. `spaceId` is its canonical batch channel; `state` is its unchanged observed state, including waiting after an empty proposal. |
| `needs` | A copied dense array of the exact proposed root ID strings in their original order. |
| `predecessors` | A copied array in the same order as `needs`, one scalar `{ spaceId, rootId, version, state }` observation for each direct predecessor; no transitive records. Empty proposal means both arrays are empty. |

Freeze the result, its nested records and arrays, including each predecessor record; retain no caller-owned object. Source object identity is checked at admission, **not returned** as an SDK facade, handle, invented source token or future-currentness proof. Scalar scope stamps do not recreate that identity. Never return a full target/task record, titles, owner/actor, old raw `needs`, hidden IDs, a write token or `canSave`.

`checked` means only **no cycle in these supplied observations**; never “valid at Board,” “authorized to edit,” “saved” or “ready.” Outputs remain server-only; a future UI needs its own disclosure/currentness admission. Use per-call indexes and linear iterative traversal over admitted identities and reachable edges, without a persistent graph cache, copied graph or recursion-dependent depth ceiling. Full Board-side validation remains mandatory at any eventual dispatch.

## 5. Observable controls for the pure cut

These are prospective **unit tests of supplied normalized observations**, not executed local Board tests. Build valid batches with the real `collectBoardRead` reducer, using explicit selection/detail observations as the baseline reducer tests do. Use separately supplied config/subjects/rights with the real access predicate. Deliberately malformed nested task facts or inconsistent containers are labeled boundary-fault inputs, not real SDK response shapes or evidence that acquisition completed.

Assert the complete result, including its exact keys and scalar values, and unchanged original draft/batch observations. Failure oracles are the exact single-field objects above, not truthiness, partial success, hidden markers, “did not throw,” source-text assertions or fake SDK receipts.

| Control | Positive | Discriminating negative / observable result |
| --- | --- | --- |
| V1 — replacement, not addition | Target originally needs A; propose `[B, C]`. Return exactly the §4 payload with that ordered list and B/C's admitted identities, versions and states. Reversing the proposal reverses both returned arrays. | A's discarded path would form a cycle if retained: it must not contaminate replacement analysis. Duplicate B is `invalid-draft`, not silent repair; no sorted set or union with old edges. |
| V2 — full removal and unreadable old graph | Propose `[]` on a readable waiting target while its old prerequisite A is actually present, title-bearing, in a supplied correctly scoped but unreadable batch. Return checked empty arrays and the exact target observation, still waiting. Also cover absent old A. | Do not reject merely because A's batch is denied, inspect its outgoing graph, or return its ID/title/count. The original target's old `needs`, batch projection and history remain unchanged. V5 makes this same A reachable again and must fail. |
| V3 — valid cross-space graph | Target in `work/a`; B in independently readable `work/b`; B's explicit complete closure is acyclic. Return the exact checked scalar facts after same-source admission. | Remove B-space audience or actual read rights while retaining its title-bearing batch and the proposed edge. Return exactly `{ kind: 'unavailable' }`, never a clipped proposal. This tests local read denial, not Board edit authorization or forbidden-reference errors. |
| V4 — exact cycle scope | An acyclic chain and a diamond sharing one ancestor pass. Adding an unrelated, identity-consistent readable cycle does not change that result. | Self-edge, two-node cycle, longer cross-space cycle and T→B→C→B (cycle downstream, not through T) yield exactly `cycle-in-observations` when fully resolved. The diamond is not a cycle. |
| V5 — complete reachable information and precedence | Every reached non-target root has full outgoing observations; explicit `needs: []` is a leaf. Unreached outgoing facts are not required. | Missing/non-array/sparse `needs`, non-string/empty entries, missing batch/record, deleted root or reply/unselected row instead of a required root yield `unavailable`. Keep B with observed B→A where A is the same unreadable supplied prerequisite removed in V2: now unavailable. Visible self/back-edge cycle plus unresolved branch is unavailable in both edge orders; neither first cycle nor first missing edge may change the result. |
| V6 — envelopes and admitted identity conflicts | Same source object across authorized spaces, with consistent map keys, selection, root/channel/thread associations, resolves IDs. Correctly scoped denied contents cannot affect the admitted index or its conflicts. | Different source object with equal strings, wrong installation/Board binding or duplicate space envelopes yield `unavailable` even if unrelated/denied. Among admitted rows, wrong map key, root/channel mismatch, empty thread, cross-batch shared thread with different roots or shared root with different channels/threads also yield unavailable, even outside the closure. No last-wins merge. |
| V7 — malformed draft versus unmatched target | Exact well-formed target version equals its selected live root; the full target payload matches it. | Missing/extra/wrong-type/empty target fields, negative/fractional/NaN/infinite/unsafe versions, or non-array/sparse/non-string/empty proposed edges yield `invalid-draft`. A well-formed but unmatched space/root/version, deleted target, reply-as-target or target absent from selection yields `unavailable`. Matching the supplied version never asserts backend currentness. |
| V8 — terminal and unknown facts | In acyclic graphs return pending, failed, canceled, completed and an unfamiliar nonempty state string exactly, for direct predecessors and for the target when supplied there. Assert full payloads, not a success flag. | Failed/canceled must not become completed; an unfamiliar state or empty proposal must not become ready. The original dependent state/history/result is unchanged. This is not a test that Board permits adding terminal predecessors. |
| V9 — actual local read policy | Current supplied member, exact installation, roster/audience identity and bound Board read rights permit required-root inspection. | Removed roster entry, `teamMember:false`, wrong issuer/subject, wrong Board/space rights or create-only rights deny required resolution. Admin/approver labels or task owner/byline cannot replace a missing conjunct. Every denial returns the same unavailable object; no effective mutation-authority claim. |
| V10 — exact copied/frozen result, no retained authority | Assert all §4 fields and no others, frozen nested records/arrays, and unchanged original inputs. Mutating caller-owned draft target/arrays after return cannot change the prior result. | No source object, input record, title, owner, raw old graph or transitive record escapes. A later evaluation with mismatched source or revoked required read rights returns unavailable despite identical IDs; the earlier scalar result supplies no admission, lifetime token or durable recovery state. |

V2/V8 may pass the unchanged batch through `projectBoardSpace` and the existing presenter to assert that evaluating a draft did not rewrite its waiting/failed/blocked/history facts. That exercises real pure consumers, not a simulated mutation. No mock `Board.tasks.needs`, copied SDK implementation, hand-generated event or fixture flag stands in for actual Board validation.

## 6. Rename: reuse the genuine configuration contract

A name-only edit needs no new implementation. A successful `readSpaceSettings` result has `kind: 'present'` and a `value: SpaceSettings` that includes both the value fields and `spaceId`, `settingsId`, `revision`. From that observed value construct **exactly** `{ schemaVersion: value.schemaVersion, displayName: newName, template: value.template }`. Preserve the observed template, including `null`; do not reset it to a default.

Pass the unchanged canonical `value.spaceId` and exact current ref `{ settingsId: value.settingsId, revision: value.revision }` separately to `editSpaceSettings`, with a freshly authenticated scoped mutation context and that three-field input. Do **not** spread the whole `value` into the mutation value: its identity/ref fields would make the exact `parseSpaceSettingsValue` parser reject it as incompatible. The path is never derived from the display name. There is no channel rename, move, delete/recreate or dependency rewrite.

For read-back, independently authenticate a fresh read context and read that same canonical path under the reader's current policy. Compare the actual returned value, row ID and revision, not an edit-success label. An unavailable/unknown delivery is not permission to replay a consumed mutation context or infer rollback; S8's separate read observes the actual Map outcome.

Existing observable controls to retain, not rebrand as new evidence:

| Property | Real positive / negative control and oracle |
| --- | --- |
| Identity-preserving edit/read-back | S1 at `tests/contract/space-settings.test.ts:49–69`: actual edit then independently authenticated read; same `spaceId`/`settingsId`, incremented revision, new exact value, old observation invalid. S1 changes both name and template. The name-only recipe above preserves the prior template but is not an additional executed case. |
| Conflict and ABA | S3/S4: two same-revision edits have one winner; stale/foreign refs cannot overwrite it; removal and same-valued insertion use a different `settingsId`. Compare actual later reads, not a saved-success label. |
| Permission separation | S5–S7: malformed/wrong-action/CSRF contexts, non-admin writer, missing read entitlement, replacement authority and late revocation deny. A separate reader only receives what its current policy permits. |
| Outcome versus delivery | S8 at lines 399–428: a pre-transition fault leaves the actual row unchanged; a post-transition lost ACK returns unknown while a separate read sees the real changed row. Reusing the consumed context is denied. Never roll back or resend to make the receipt look successful. |
| No private-create or live-settings shortcut | Exact schema rejects extra activation fields. No Board instance is created by the ordinary fixture. A config row establishes neither channel existence nor visibility, assistant restriction, approver cutoff, Slack/GitHub mapping or a rendered rename. |

No extra rename implementation or new name-only test is proposed, and no durable recovery or rendered D3 credit follows. Tracked titles still come from the read publication, not this settings Map. If a later visible rename cut is authorized, it must compose the current settings observation into route titles under fresh read admission, retain canonical links, and test the actual sidebar/space/detail surfaces. That requires the excluded shared paths and a separate integrated review.

## 7. Precise blockers and required unblock evidence for real dependency edits

### 7.1 Missing application and pinned mutation contract

The tracked source proves create/read preparation, not an existing-task edit contract. Before a new mutator is designed, identify the **0.57.0 public setter** and actual CLI equivalent from pin-bound types/source/documentation. Establish replacement versus append semantics, explicit empty-list removal, supported target states and reference kinds, limit/order behavior, cycle/forbidden-reference errors, required owner/manage scope, conditional-write support if any, and original-call versus current-read semantics after an uncertain response.

There is no current dependency mutation action/authority in `SpaceAction`, `CommandTarget` or the typed auth command inventory. A local policy adapter may later use independently supplied facts, but it cannot call `space.configure` or create/approve permission “dependency authority.” Hosted enforcement still requires I3c/Q7/X3 and real principals; local profiles are not such a test.

`posted(submissionId)` belongs to existing create/reply correlation. It must not be borrowed as an unproved receipt for a task dependency edit. A new ID, current graph equality, task version, event cursor or matching event actor does not establish which competing edit committed.

### 7.2 D18 is a proof boundary, not a blanket ban on local observations

A single acknowledged SDK operation followed by exact reads could establish **those observations**, without claiming that the whole backend became quiescent. It would not by itself prove no future effect, attribution of a lost edit ACK, a stale-write fence or safe fixture disposal. The accepted create/read seams retain their existing evidence ceiling.

For a new effectful fixture, the tracked D18 inventory still identifies shared append/drain/watchdog, read-started projection, watcher/reducer reads, scheduler callbacks and snapshot work. Foreground promise fulfillment and public `close()` have not established transitive settlement or joined disposal. No dependency-specific complete noninterference/lifetime proof is present in the tracked evidence. Adding a setter wrapper, omitting sync or claims, or reading until values match does not discharge those edges.

**Unblock owner and evidence:** the Board SDK owner supplies supported instance-bound live-effect and disposal semantics for this pin, or a separately reviewed pin-bound repository proof accounts for every relevant reachable effect and is paired with supported settled disposal. The existing [exact upstream questions](board-desk-i5a-catalog-upstream-contract.md#exact-unanswered-questions-for-the-sdk-owner) remain applicable; the new inventory must also cover the setter and its negative controls. A narrower observation claim must be named and reviewed explicitly, not used to close edit/recovery requirements. No owner contact, version upgrade or new probe is authorized by this plan.

Do not substitute private drains, timer interception, delay/quiet-loop checks, process termination, a replacement backend, reseeding, HTTP response completion or a fake success flag. Avoiding catalog creation does not automatically establish cleanup of the same local engine. Conversely, the pure validator and genuine settings Map do not instantiate that engine and require no invented SDK settlement promise.

### 7.3 Required future real controls, held rather than reduced

These controls are not part of the two-file implementation gate and were not run here.

| Required behavior | Positive observation | Negative/counterexample that must remain |
| --- | --- | --- |
| Replace and remove | On one actual task, invoke the verified setter, independently read the complete new `needs`, then remove all and independently read the empty list; preserve task/root/thread identity and history. | A stale/competing edit must not be overwritten or attributed from final equality without the actual supported concurrency contract. No delete/recreate or shadow successor task. |
| State consequences | Exercise actual pending, completed, failed and canceled predecessors; independently read dependent state and graph before/after. Board decides readiness. | Failed/canceled/pending must not be turned into completion by Desk; no forced ready/unblock/reopen, fabricated claim, or synthetic event replacing the actual transition. A capability contradiction remains unmet pending disposition. |
| Cycle and forbidden reference | Real legal same/cross-space mutation reaches the backend and is independently readable. | Real self/transitive cycle attempts and actual inadmissible references have the verified failure behavior and no falsely reported accepted edit. Desk entitlement denial precedes the send; independent hosted principals, not two local profiles, prove provider ownership/ACL. |
| Uncertain outcome | Lose delivery only after entering the original real operation; retain and distinguish that invocation from response delivery; independently read current facts. | Pre-entry failure is a separate known-unsent control. Lost ACK plus a real competitor cannot be relabeled as our success from matching `needs`. No automatic replay/new operation identity absent proved safety. |
| Two-client interoperability | Actual pinned CLI reads a Desk edit and makes a change subsequently read/rendered by Desk on the same live Board. | A second SDK handle or a string labeled “CLI” does not pass either direction. Independently verify the local transport/lifecycle first; hosted selector evidence still needs its named authorized environment. |
| Lifetime and teardown | Supported accounting covers original calls, read-triggered work and descendants; no new work after closure, all running work joined before disposal. | Delayed callbacks, rejection/abort after entry, rearm and read-started projection cannot outlive closed resources. Quiet reads, successful foreground promises and calling `close()` alone are insufficient. |

No Q6 exception is necessary for the proposed pure work or existing genuine config. Durable replay/receipts/creator provenance or active decision invalidation would be different cuts with their existing Q6/I3c/I4c gates. Disabling those features here is a scope boundary, not a declaration that full dependency/settings recovery is solved.

## 8. Verification and acceptance accounting

### Prospective gate for the two-file pure implementation only

After independent authorization and the last implementation edit, use the pinned environment and the existing scripts:

```sh
npm run typecheck
npm run lint
npm run build:core
node --test dist/tests/unit/dependency-validation.test.js
```

The new test file must execute V1–V10 without skips, SDK construction or network/browser activity. It has no existing runtime callers, so no route/browser suite is pulled into this bounded gate. If implementation changes a reused contract or adds an actual caller, the two-file boundary no longer describes the change: review that delta and include its real callers' focused tests. Do not run the existing Board tests merely to claim a new setter passed.

No new rename gate is proposed because no rename code is changed. If the ordinary settings implementation is changed in a separately authorized cut, its focused contract is `dist/tests/contract/space-settings.test.js`, not a replacement fake fixture. Full rendered rename/dependency editing must later exercise the real surfaces and retain P3's exact caller/selector obligations.

For any separately authorized later browser/heavy work: first check memory and gate holders; launch through `~/.omp/bin/heavy-gate`, finite gated OMP bash calls use `async:true, timeout:0`, never a wrapping timeout. Prefer one browser and serial workers, close owned browsers in `finally`, and use only an explicit already-gated CDP browser or an existing user-owned relay. No browser or heavy command is part of this task.

### Unchanged acceptance boundary

- Pure tests would support only conditional draft analysis over supplied local observations. They are not `K.board`, `W.dependencies`, `P.board` or `P.own-agent` observations and do not close `EV11.local` by themselves.
- Existing ordinary settings remains configuration-layer evidence only. No new D3/UI credit follows from inventorying it.
- C-8 replacement/removal, real Board validation, failed/canceled cases and actual CLI round-trip remain required in full.
- D-2 private-from-first-write creation/idempotency and D-3 enforced audience/channel/assistant/approver/GitHub changes remain required in full. No shared-route workaround, hidden activation, generic policy-off setting or acceptance reduction is proposed.
- R0 applies to the pure code-only preparation: removing it reverses no Board effects. Existing process-local settings is not new R1 durability/restore proof; future effectful recovery remains subject to R2 and the respective live-setting profiles.

**Design verification performed:** static comparison of [review findings 1–4](board-desk-i5b-local-dependency-plan-review.md#required-plan-fixes) against the tracked `828b4b1` reducer/reader, access/config contracts, exact settings parser/core and S1/S8 assertions; the revised §§4–6 specify their completeness, admission/conflict ordering, payload, test oracles and rename corrections. P3 selector/cut and D18 live/disposal holds remain intact. No checks, application, SDK, browser or provider execution; no code, ledger, commit or delegation. Only this plan was edited; interrupted `LC.files` was not inspected.
