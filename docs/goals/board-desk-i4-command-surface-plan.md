# Board Desk — I4 command-surface boundary and next-cut candidates

**Design candidate only; no implementation authorization.** Baseline: verified LC.reply checkpoint `a73562f5bf64d43e164b3a44a4d190b109ec7247`, reviewed I4a pure policy, the source PRD, P3 correction registry and current ledger. In-flight Home/create implementation is excluded. **Finish the current shared-route LC.create and mandatory LC6a checkpoint before any I4 shared-route or controller work.** This document neither changes that order nor grants another implementation owner.

**Disposition:** the existing reply route is not an approval/answer/cancel substrate merely because it authenticates and reconciles a real write. Without the missing protected authority and issuance evidence, no affirmative C-7 confirmation, bound inbox decision/answer, or integrated C-5 cancellation route is presently justified. A real **auth-to-policy evidence supplier** is independently reviewable/testable locally; narrowly scoped **native cancellation-observation tests** can also investigate outstanding provider data contracts on the official disposable local backend. Neither is a substitute action or a completed command surface. Q5 blocks release, not these local cuts, and not all future release-off acceptance or cancellation work.

## 1. Controlling requirements and evidence ceiling

Sources, in precedence order:

- [Source PRD](../../research/fable-5.2-max/board-desk/prd.md): B-2, C-2/C-3/C-5/C-7, S-1, mobile, Board authority and the configuration/cache storage boundary.
- [Ledger](board-desk.md#decision-log): D4/D5/D9/D20, Q5/Q6/Q7/Q9 and the LC.create work item. Q6 remains undecided; the provisional journal direction is not permission for a confirmation table.
- [P3 §§1–4](board-desk-delivery-corrections.md), with [P4 rereview](board-desk-delivery-p4-rereview.md): corrected acceptance/use versus external execution, independent cuts, cutoff/handoff ordering and exact evidence selectors.
- [I4a plan](board-desk-i4a-plan.md), [converged code rereview](board-desk-i4a-code-rereview.md), and [LC.reply final review](board-desk-local-reply-code-round3.md). The [LC.create handoff](board-desk-local-compose-plan.md) identifies the verified reply base; [LC4g final review](board-desk-local-create-plan-handoff-round3.md) does not authorize this I4 plan.

| Obligation retained | Consequence for a candidate |
| --- | --- |
| **C-7 / P3-08** | Server-admitted typed operation, exact artifact/action/version/impact and subject/session binding; explicit Desk second step; real one-use consumption with acceptance. Reviewed I4a protects merge/deploy/publish/release/migrate for **approve and deny**. Only independently admitted non-executing plan review is ordinary. No Slack reaction/button bypass or D-3 protection-off switch. |
| **B-2 / P3-07 / EV07.surface** | Authorized ordinary approve, deny and answer must each work **directly in the desktop inbox**, without detail navigation. Each needs an unauthorized direct-server negative against the genuine handler, not a hidden control or absent endpoint. |
| **C-2/C-3** | Both approval and denial require structured actor/time/target records and safe requeue. Answer requires full bound question/context/answer and actual successor read after safe requeue. Deny is not cancellation; answer grants no operation approval. |
| **C-5 / EV08.cancel** | Current creator or admin, current space access, separately proved actual Board owner/manage authority, nonblank reason, actual canceled state and authoritative actor/time/reason read-back. External creators remain in scope; unknown provenance is not permission and safe refusal is not full coverage. |
| **S-1 / EV05.answer / EV19.surface** | Retain the exact draft and original submission through failed/unknown outcomes; distinguish historical decision, current usability, projection, release and independent progress. No optimistic removal, “continued,” or “canceled” without the corresponding observation. |
| **Phone and scope** | Shared server policy and actual phase-1 phone approval remain required; narrow read/reply layouts do not pass EV17.phone. All 43 requirements, 66 canvas states, five invariants and three milestones remain unchanged. |

C-7 governs Desk acceptance/use/release. It does **not** require a new merge/deploy/publish actuator, target credentials, external effects or control over independent CLI target credentials. Protected-operation tests can bind inert artifact coordinates; they must never perform those operations.

## 2. What the verified code actually supplies

| Exact existing path / symbol | Reusable evidence; limit |
| --- | --- |
| [`src/server/command-policy.ts`](../../src/server/command-policy.ts): `evaluateCommandPolicy`, `commandBindingDigest`, `RequestBinding`, `DecisionBinding`, `CancellationSnapshot` | Pure eligibility and canonical equality over separately supplied evidence. The module explicitly neither acquires nor vouches for that evidence. It creates no issuance, challenge, winner, cutoff, projection or provider call. |
| [`tests/unit/command-policy.test.ts`](../../tests/unit/command-policy.test.ts): literal `[EV08.policy]` and `[EV18.policy]` cases | Existing positives cover ordinary review, informational answers, protected approve/deny and eligible cancellation. The stable-two-step case deliberately evaluates the same available confirmation **eligible twice**. Known no-issuance and existing-winner cancel cases are supplied snapshots, not an implemented authority. |
| [`src/server/auth.ts`](../../src/server/auth.ts): `authCore`, `checkMutation`, `readActive`, `authenticateMutation` | Real current session read plus action-scoped CSRF. Public mutation output is identity only: no checked-step attestation, non-bearer session reference or evidence deadline. `StoredSessionContext` is opaque storage evidence, not a string to cast into I4a. `createConfigAuthenticator` is an existing narrow owner/resolver pattern, **not** decision authority. |
| [`src/server/access.ts`](../../src/server/access.ts): `authorizeSpaceAction` | Current team/roster/audience intersect independently supplied Board-space rights. I4a requires `approve` for approve/deny/**answer**, not `reply`; cancellation requires read plus its separate creator/admin and exact-task authority predicates. Admin is not an implicit approver. |
| [`src/server/desk-routes.ts`](../../src/server/desk-routes.ts): `DeskLocalBoard`, `createDeskReadHandler`, `replyContext`, `replyTarget`, `commandInput`, inner `reply` | Real original-cookie/action-CSRF admission, registered source/policy, canonical reply target, bounded body, final currentness/denial fence and private command wire. A publication token or reply-context HMAC is not a protected request generation, confirmation or cutoff. Source-bound display creator observations are not C-5 creation authority. |
| [`src/server/board/local-requests.ts`](../../src/server/board/local-requests.ts): `LocalRequestPreparation.routePhase`, `#advance`, `#admit` | Page/process-scoped frozen create/reply intent, one entered send, explicit receipt-only reconciliation, busy reservation and retirement. `LocalRequestSource.tasks` exposes **create only**. Its attempt Map and `confirmed` receipt are not a winner journal, cancel attempt register or one-use lifecycle. |
| [`src/server/desk-html.ts`](../../src/server/desk-html.ts): `detailPage`, `replyScript` | A real ordinary “补充说明” form. The blocked section explicitly says it displays the hold but cannot process it. A supplement to a held task remains a supplement; neither `needs_input` nor answer-shaped text changes its role. |
| [`tests/e2e/request.spec.ts`](../../tests/e2e/request.spec.ts): D20 lost-ACK case | Real ordinary reply, original ID, independent second forward receipt window, read-only reconciliation and unchanged blocked state/root privacy. This is useful separation evidence, not EV05.answer, EV07.projection or successor handoff. |

Ledger iteration 52 records the I4a coordinator's 25 selected passes. Iterations 231–232 record LC.reply's typecheck/lint/core build, 759 focused compiled cases and 69 gated browser cases and the `a73562f` handoff. These are **attributed existing results**, not runs by this design task, and no counts are transferred to I4 surfaces.

The inspected tree has no `src/server/approvals.ts`, `src/server/requests.ts`, `tests/contract/approvals.test.ts`, `tests/contract/approval-release.test.ts`, `tests/contract/recovery.test.ts`, `tests/e2e/inbox.spec.ts` or `tests/e2e/mobile.spec.ts`. Their P3 entries are planned paths. An all-denied new endpoint or fixture-only successful endpoint would not instantiate the missing product behavior.

## 3. Cut decision matrix

“Candidate” below means eligible for a separate bounded plan/review, not permission to implement. “Blocked” names the missing contract, not a proposal to add a disabled fake action.

| Cut | Without Q6 authority / production authority / Q5? | Disposition |
| --- | --- | --- |
| Existing C-7, answer and cancel **predicates** | Yes; already reviewed and verified within supplied-evidence limits. | Reuse I4a; do not repeat it as a new surface milestone. |
| Actual session/step evidence composed with I4a | **Yes**, in the real local auth module, with explicitly conditional non-auth policy snapshots. No Board effect or decision persistence. | Concrete candidate A below. It closes an auth supplier gap only. |
| Real challenge issuance, second-step acceptance and one-use | **No** without the chosen protected acceptance authority and exact actionable-request evidence. Production credentials are unnecessary for later local transaction tests; Q5 is unnecessary while release is absent. | Blocked by Q6 and the issuance/atomic-boundary contract, not by a need to execute a protected external operation. |
| Direct inbox approve/deny or bound answer, with accepted winner and structured projection | **No** on the present reply/auth seams. Ordinary actions still need issuance, one winner, invalidation and exact full binding. | I4c/e release-off work becomes reviewable after its real authority/supplier gates; completed C-2/C-3 additionally need Q5. |
| Integrated creator/admin cancellation | Q5 is **not** a prerequisite. Current code nevertheless lacks the real cancel authority/cutoff/recovery composition; creator provenance adds its own gate. | Blocked as a product action; see §5. Admin avoids creator evidence, not the remaining safeguards. |
| Native local cancellation observation | **Yes**, using actual `tasks.cancel(id, reason)` only against a disposable official local backend. | Candidate B, test/evidence only. No Desk cancel route, human-authorization claim or EV08.cancel pass. |
| Requeue after approve, deny or answer | **No** without the accepted/proved Q5 exact-hold fence or expressly accepted and exhaustively proved mediation. | No release adapter, unconditional first send, manual surrogate or local “safe unblock” test. |
| Actual desktop/mobile confirmation and inbox controls | They can exercise real release-off acceptance only after that underlying boundary exists. | Do not manufacture actionable requests, show a nonfunctional confirmation modal, or wire controls to ordinary reply while waiting. |

A typed action can be represented and compared without performing it. A confirmation can also be **validated as conditional data** without accepting it. Neither statement permits an in-memory accept/consume service. I4a §5 explicitly reserves consumption to the real acceptance transaction, not a process `Map`/`Set`, auth fixture, modal-open handler or independent pre-consumption write.

## 4. Candidate A — real local auth evidence, no action facade

### Proposed file boundary

- **`src/server/auth.ts`**: acquire command-mutation evidence within the existing `authCore` ownership boundary, reusing `checkMutation` and `readActive`; expose a narrowly scoped server-only command authenticator, not a second login/session implementation. Final API naming remains a separate review decision. Do not change existing `authenticateMutation` identity semantics or repurpose `ConfigActionContext`.
- **`tests/contract/auth.test.ts`**: use its real signed-token login, rotation/revocation and `mapAuthLifecycle` support; add command-evidence consumer cases here. The Map remains a **session fixture**, never a confirmation/winner/cutoff store.
- **`src/server/command-policy.ts` and `tests/unit/command-policy.test.ts`**: retain the reviewed equality, classification and separate-step contract. Compose the new auth observation with explicit conditional domain evidence; do not mint apparently verified Board/issuance evidence to make an integrated positive pass.
- No route, HTML/controller, Board adapter, config schema, manifest, migration or durable record belongs to this cut.

### Required local contract

1. The trusted caller chooses the actual command and step. Map it to I4a's existing intents: `decision-initial:<approve|deny|answer>`, protected `decision-confirm:<approve|deny>`, protected `decision-dismiss:<approve|deny>`, or `task-cancel`. The expected action is not copied from a browser-supplied attestation. The pure policy still decides which step is semantically admissible.
2. Only a successful CSRF check and current read of that **exact session** may yield auth evidence: exact installation/subject, actual checked action/step, trusted observation time and session validity ceiling. Domain-separate a non-bearer session reference from the actual authenticated credential and trusted installation/store binding. Do not expose the cookie, session lookup key or raw storage context. Do not derive the reference from subject alone.
3. Repeated observations of one live session preserve its binding; two live sessions for the same subject differ; rotation changes the binding. Revocation, expiry, wrong realm and incompatible store incarnation refuse on the next acquisition. A previously returned observation is not a transferable permit or acceptance-time revocation fence.
4. Current team eligibility, roster/audience/approvers, independently scoped Board rights, policy/classifier revisions and deadlines remain separate suppliers. Identity-only auth cannot fabricate them. Do not stamp an old observation with `now` or provide default “clear,” “absent,” “available” or “not applicable” domain facts.
5. Initial and confirm authenticate different CSRF intents while retaining the **same immutable decision binding**. Submission ID, decision text and subject/session do not change between steps. Confirmation ID and actual step remain independently checked, not inserted into the stable decision digest.
6. No challenge issuance, consumption, dedup, winner lookup, cutoff mutation, projection or cancellation is performed. Simultaneously valid policy evaluations may both return eligible; this is an explicitly retained limit, not a failed one-use implementation.

### Executable evidence to require after separate review

Proposed local case prefix: `[I4.auth]` in `tests/contract/auth.test.ts`; this is a plan-local case name, not a new P3 selector or a declaration that a test exists.

- Real login → initial mutation evidence → `requires-desk-confirmation` for protected approve **and deny**, with conditional domain snapshots labeled as such. Real second-step CSRF must compose with the same frozen decision and an independently supplied confirmation snapshot. Repeated available-snapshot evaluation remains non-consuming.
- One-field controls: ordinary reply CSRF, first/confirm swap, opposite decision's CSRF, another session of the same subject, another subject/installation/store binding, changed decision text/submission and wrong challenge ID. Each has a live eligible/confirmation-required control; no all-denied fixture.
- Real rotation, revocation and expiry at the boundary invalidate subsequent evidence acquisition. Do not simulate rotation by merely changing a fixture's `sessionRef`.
- Same authenticated identity with current roster/audience/approver withdrawal or absent Board rights refuses policy. A valid login or admin role alone cannot answer/approve; an answer containing “approved” remains informational.
- `task-cancel` evidence composes with the existing admin and exact-creator conditional cases, including no issuance and existing winner. Wrong action, blank reason or missing task-specific authority refuses; no SDK cancel is invoked.
- Auth storage unknown/unavailable failures remain errors/refusals according to the existing seam; no optimistic evidence or replacement session is created to hide them.

Use the manifest's `typecheck`, `lint` and `build:core`, the changed auth file's cases and actual callers, plus the existing policy/access regressions. The existing policy-only selector is executable as:

```sh
node --test --test-name-pattern='\[EV08\.policy\]|\[EV18\.policy\]' dist/tests/unit/command-policy.test.js
```

For the proposed auth cases, after they exist and are compiled:

```sh
node --test dist/tests/contract/auth.test.js dist/tests/contract/access.test.js
```

The post-LC.create rebase must identify the affected real auth callers, including `request-routes.test.ts` and configuration consumers if shared auth internals change, and pin their narrow checks in the implementation plan. No frozen pre-Home test count or empty name-pattern match is evidence. This candidate needs no browser or provider account and can claim only local auth/policy composition, not EV07.local, EV08.cutoff, C-7 or C-5 completion.

## 5. Cancellation: real primitive versus a real Desk action

### What is independently executable

The pinned [SDK task contract](https://unpkg.com/@vercel/board@0.57.0/docs/04-reference/02-board.md#tasks) exposes `tasks.cancel(id, reason): Promise<MessageView>`. It has no client submission-ID argument. Message `id`/`posted(id)` semantics from LC.reply therefore cannot be assumed for cancellation. The [SDK spike](board-desk-sdk-spike-evidence.md) already observed cancellation and the inability of local profiles to prove ownership isolation; **do not re-probe that known limitation**.

[`tests/contract/board.test.ts`](../../tests/contract/board.test.ts), `reads exact-space Board task and reply pages into the presenter, including all terminal states`, already creates a real task, cancels it with `Runner retired`, and reads its canceled state through `readLocalBoardSpace`/`projectBoardSpace` into the presenter. That is native task/read behavior, not a Desk C-5 command.

**Candidate B: a targeted cancellation-observation contract**, if the coordinator chooses to investigate the still-missing data contract after LC.create:

- Extend **`tests/contract/board.test.ts`** with a distinct proposed `[I4.cancel-observation]` case family. Use only `board({ backend: local({ memory: true }) })`, existing real read paths and teardown of the owned backend. No shipped cancellation adapter or UI is added.
- Bind the exact backend/space/root and supplied nonblank reason, perform one actual cancel, then read independently of its ACK. Require observed canceled state, exact reason read-back and preserved root/history/dependency facts. A dependent task must not be fabricated as ready or resumed because its prerequisite was canceled.
- Lose an ACK **after the real cancel** using an explicitly labeled fault wrapper over that handle. An independent read may prove that Board is canceled; it must not by itself assert which authenticated human/submission caused it. No retry, fresh attempt ID, `posted` lookup or compensating reopen is introduced.
- Identify whether the public pinned observation/event contract actually supplies an unambiguous cancellation actor and time for that exact transition. Root `by`, root `createdAt`, task creator/owner and local clock are not those facts. If the required observation/correlation is unavailable, record that concrete gap; do not synthesize it or call a green canceled-state assertion actor/time evidence.
- No independent-profile denial is used as an ACL oracle. No active acceptance/winner subsystem, release, claim completion or external action is part of this candidate.

After separately authorized tests exist, the narrow invocation is:

```sh
node --test --test-name-pattern='\[I4\.cancel-observation\]' dist/tests/contract/board.test.js
```

Static checks/core compilation precede it after the final edit. Retain positive independent observations, exact API/error behavior and fault-injection boundaries. This is supporting local provider-contract evidence only; it cannot pass the H-level EV08.cancel or EV19.cancel selectors and is not authorization to expose cancellation.

### Why “admin plus no decisions yet” is not the next route

I4a's cancellation branch deliberately does **not** require an issued actionable request or no winner. That makes cancellation independent of the decision branch's eligibility predicate, not independent of its own evidence contract:

- Current admin avoids the creator-provenance input; it still needs current space read and independently evidenced exact-task owner/manage rights.
- Known no issuance/no winner is an authoritative observation. Empty process state, an absent command endpoint, a fresh fixture, or a display creator grant does not supply protected cutoff/recovery evidence.
- Before any provider cancel send, P3 requires the canonical bound cancel attempt and confirmed cancel-in-progress/use cutoff. Unknown cutoff commit permits no send. With issuance/decisions enabled, this covers even the pending/no-winner issuance race and orders against the **proved durable handoff boundary** for projection/release, not just a last eligibility check.
- Decision acceptance first invalidates that winner before cancel dispatch; cutoff first prevents fresh issuance/acceptance/use. A potentially in-flight or unknown handoff remains tracked. Failed/unknown cancel does not reactivate an old winner or permit a fresh-ID bypass.
- LC.reply's final auth/publication fence protects its bounded ordinary-reply invocation. It is not cancellation/acceptance serialization, cross-worker suppression, durable handoff acceptance or rollback recovery.

A hypothetical isolated installation with structurally impossible issuance might justify a different bounded local cancel plan, but it would have to prove that lifetime/exclusion contract, actual rights and outcome correlation without fabricating I4a evidence. **No such alternative is established or selected here.** Do not silently replace the reviewed P3 contract with “decisions currently disabled.” Full creator, external-origin, worker-race and recovery coverage remains required.

## 6. Eventual real command paths and their executable gates

These are exact **candidate locations and evidence obligations**, not files to stub out now. They become implementation candidates only after their named gates are satisfied and an independent plan is adopted.

| Boundary | Candidate code paths | Required executable evidence; outstanding gate |
| --- | --- | --- |
| Exact request issuance | **Planned** `src/server/approvals.ts`, consuming the existing auth/policy seams and a separately proved source/authority adapter | `tests/contract/approvals.test.ts` (K.approval) plus `tests/provider/approvals.test.ts` / `tests/provider/board.test.ts` (P.approval/P.own-agent). Independently prove exact proposal/question ID, version/revision, role, full content and proposer → current hold instance and establishing claimant. Post-without-block, lost claim then same-reason hold, coincident/conflicting proposal and edit/delete remain unissued. **EV07.issuance remains blocked**; a local receipt, task reason or cursor cannot fill the association. |
| C-7 challenge and winner | **Planned** `src/server/approvals.ts`; existing `src/server/command-policy.ts` and the separately reviewed auth supplier | K.approval exercises the **selected real protected transaction**: same immutable decision across initial/confirm; single winner across competing submissions; submission dedup, exact live challenge consumption and frozen reply intent in that same operation; revocation/cutoff orderings and lost commit lookup. The one-use positive and competing negative must run against that boundary, not a Map fake. Q6 and authority/supplier review precede EV07.local/EV08.cutoff; zero release sends. |
| Structured decision / full answer projection | **Planned** `src/server/approvals.ts`; reuse the verified same-principal/original-ID/current-visible-read principles, not `LocalRequestPreparation` as acceptance authority | K.approval/P.approval: original receipt versus `duplicate_id`, changed payload, edited/deleted/missing visible record, exact issuer/target/binding, original frozen intent through lost ACK. An independent authorized reader reads full bound paginated Q&A **while still held** (EV07.projection). Q6, exact issuance and real handoff/cutoff ordering are required; Q5 is not required for held-task evidence. |
| Direct inbox, detail and phone | Existing `src/server/desk-routes.ts` and `src/server/desk-html.ts`, after LC.create rebase, with the genuine protected command owner rather than ordinary reply's attempt Map | Existing K.routes `tests/contract/request-routes.test.ts`; **planned** W.inbox `tests/e2e/inbox.spec.ts` and W.mobile `tests/e2e/mobile.spec.ts`; existing W.request/W.errors. Three separate authorized ordinary approve/deny/answer positives directly in the inbox, each paired with an unauthorized direct POST that reaches the genuine command boundary and causes zero acceptance/projection/release. Same handlers for detail and phone; protected operations enter exact C-7 confirmation. Release-off evidence must explicitly say accepted/held, not C-2/C-3 complete. |
| Task cancellation | **Planned** `src/server/requests.ts` for canonical cancel/outcome orchestration, calling the protected cutoff owner; existing routes/renderer and pure policy | K.board/K.approval/K.recovery, W.request and P.board/P.identity/P.recovery. Creator, admin and supported external creators; exact rights and nonblank reason; frozen expected snapshot; no-winner and existing-winner cases; cancel/worker/acceptance races; cutoff unknown and lost ACK; actual actor/time/reason and canceled-state read-back. EV08.cancel/EV19.cancel require the actual authority/recovery contract. No Q5 dependency for cancellation itself. |
| Protected cutoff versus handoff | Chosen authority/dispatch implementation under the separate Q6/R2 design; not a new generic outbox selected here | **Planned** `tests/contract/approvals.test.ts`, `tests/contract/recovery.test.ts`, `tests/provider/approvals.test.ts`, `tests/provider/recovery.test.ts`. Pause after final eligibility but before durable provider handoff acceptance; cutoff wins → no first provider send. Handoff wins then cutoff/lost ACK/restart/old backup → original potentially effectful call remains tracked, late projection is unusable history, no unproved resend. Local EV08.cutoff cannot pass production EV19.decision. |
| Safe requeue and actual successor | A separate release implementation only after Q5; **no unconditional adapter is proposed** | **Planned** `tests/contract/approval-release.test.ts`, P.approval/P.own-agent/P.recovery. Independent-principal first-send and delayed/retry/in-flight replacement barriers, identical reblock and edited hold, dependencies, approve **and deny** requeue, actual next claimant's complete paginated Q&A. EV07.release/EV19.release remain blocked; unrelated external requeue is not evidence. |

### Shared-route integration constraints

After LC.create lands, rebase these candidate locations onto its **actual** shared command API; the reply-specific names in §2 are historical anchors, not instructions to create another transport or restore old names.

- Reuse canonical target selection, original cookie, server-selected action CSRF, bounded closed request grammar, owner/publication fencing, private response envelope and history/controller disposal. Give decisions and cancellation distinct command discriminants and server-selected intents; `/replies` must not acquire approval semantics by an extra label or text interpretation.
- Source-bound metadata must supply the actionable proposal/question and typed operation. Neither the inbox lane nor `task.blocked.reason` establishes those roles. Unknown evidence leaves the real read view truthful; it does not produce a guessed action card.
- Keep actual text/privacy/recoverable-reference retention for answer failures distinct from the ordinary C11 reply form. A record-only result must not remove the held item as though requeue occurred. Session or publication loss must hide stale protected controls and prevent old-page replay while retaining only what the reviewed privacy contract permits.
- Modal dismissal means no decision and no task cancellation. Protected denial still uses confirmation. Changing artifact/version/impact, subject/session, policy, generation or cutoff requires fresh review rather than refreshing the old challenge identity.
- Do not mark W.inbox/EV07.surface green from a detail-only flow, a phone screenshot, an absent-handler 404 or a fake acceptance response. Full EV17.phone still requires working actions and safe handoff.

Any eventual browser verification must use the existing real loopback app and actual controls, not page-state injection. It is a later separately authorized stage: `~/.omp/bin/heavy-gate`, one browser/serial cases, finite gated calls with `async: true` and `timeout: 0`, close owned browsers in `finally`. No browser work is performed or requested by this design artifact.

## 7. Concrete blockers and what would change each disposition

| Gate / responsible role | Missing evidence or decision | Concrete next deliverable; no authorization implied |
| --- | --- | --- |
| **Q6 — product/storage owner** | PRD configuration/cache boundary has not been changed; neither protected authority branch is proved. A config/session adapter does not authorize runtime decision records. | Recorded choice of minimal protected creation/issuance/decision/invalidation/dedup/recovery evidence with retention, **or** retain the literal boundary and prove isolated Board-native writer/CAS/winner/read-retention/revocation/recovery. Then independently review the actual atomic authority. No broader workflow engine, task store, Slack archive or external-effect journal is requested. |
| **Exact issuance — Board/CLI integration owner** | No independently verified source proves the exact proposal/question revision's association with the specific current hold and establishing claimant. This is separate from the missing release precondition. | Supported pinned provider correlation/receipt and its interpretation, followed by authorized real CLI positive and replacement/lost-claim/edited-source negatives. Do not substitute an owner-side block, worker lease secret, matching prose or app registration. |
| **Production actor/creator authority — identity/integration owner; Q7/Q9** | Actual current subject/team/roster freshness, stable production writer/profile/owner rights and protected creator mapping remain open. Local profiles are known not to be a hosted ACL test; I3b/LC receipts are not creator authority. | Accepted topology/attribution/entitlement contract, authorized environment, actual OIDC/preview/grant/owner evidence and explicit external-creator handling. These are not prerequisites for candidate A or disposable candidate B; they do gate production commands. |
| **Cutoff/handoff/R2 — selected authority and delivery owners** | No named proved production boundary orders durable provider handoff acceptance against cutoff and recovers accepted/unknown calls through loss/restore. | An implementable boundary contract with authoritative acceptance correlation covering every dispatch/retry/recovery path, plus both barrier orderings and restore evidence. More journal fields, a mutex, final recheck or socket entry alone do not satisfy it. |
| **Cancel outcome correlation — Board integration owner** | A message receipt lookup is not a cancellation receipt. Human actor/time attribution and unknown cancel settlement cannot be inferred from root authorship or a nonterminal read. | Narrow public native observation/correlation evidence, local characterization where possible, then authorized hosted ownership/outcome/race proof. Missing fields or unresolvable in-flight outcomes remain explicit blockers; no invented audit success. |
| **Q5 — provider/design owner** | Pinned `tasks.unblock(id)` lacks an expected-hold precondition; the known first-send replacement race remains. | Supported exact-hold transition rejecting identical/edited replacements, or explicit changed-CLI acceptance **and** hosted proof covering every claimant, owner/manager, editor/sync, raw credential, break-glass and in-flight path. Then the independent successor/dependency/recovery gates. No repeat of the known unsafe experiment. |
| **Slack — Q4/X5/X6 owners** | Current authenticated ingress, actor/link, audience/mapping and historical/in-flight suppression remain separate unproved boundaries. | Authorized pinned transport evidence and shared policy/acceptance integration. C-7 reactions/buttons can only lead into Desk confirmation; Board text, status labels or reaction counts never establish approval. |

Production evidence owners and Q9 environment/access must be assigned by the coordinator/authorized owner; this document does not claim assignments or permission to contact or mutate a team/workspace.

## 8. Ordering and handback

1. **Keep LC.create + LC6a first.** Its current authorization, independent code review and exact coordinator gates remain its own work. Do not inspect/adopt in-flight Home behavior as this plan's baseline or change the shared route concurrently.
2. After that verified checkpoint, separately review **candidate A** as the smallest real local I4 supplier cut. Candidate B is optional targeted evidence for an actual unknown cancel-observation contract, not a second cancellation implementation or a repeat of known SDK/ACL findings. Neither is authorized here.
3. Q6 and production/provider questions can advance as decisions/evidence work without blocking unrelated local engineering. Do not freeze protected storage, issue confirmations or build an accept-then-reply service under this document.
4. Only after the selected authority, issuance suppliers and ordering contract are reviewable should the actual I4c/I4b and shared I4e cut be concretized. Release-off local tests can then use real boundaries without production effects, retaining their local-only ceiling. Live activation requires the corresponding production proofs; safe release and completed C-2/C-3 remain a separate Q5 gate.
5. No fake buttons, no-op command endpoints, fixture approval authority, ordinary-reply-as-answer, automatic/manual unconditional release, shadow task/dependency workaround, external actuator or storage expansion is proposed. No AC, selector or milestone is closed, dropped, weakened or rescheduled by this plan.

**Static verification of this document:** compared the PRD B/C/M/S and storage clauses, P3-07/08/18/19 and their exact selector paths, ledger D4/D5/D9/D20/Q5–Q7/Q9, reviewed I4a semantics and the verified reply-route source/evidence. Distinguished actual existing files and observed historical gates from proposed files/cases and outstanding contracts. Only this planning document was authored. No code, checks, browser/provider operation, exploit reproduction, ledger edit, commit or delegation was performed.
