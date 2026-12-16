# Board Desk: candidate delivery and evidence plan

Status: PLAN only; independent review pending. No implementation or production capability is established by this document. All AC below are candidates, not completed criteria. The coordinator owns the goal ledger, decisions, acceptance, and commits; this document does not change them.

The status statements above reflect this plan’s creation; see the [single goal ledger](board-desk.md#work-items) and the [current whole-product account](board-desk-final-gate-accounting-review.md#appendix--whole-public-product-residual-handback-at-8b997701) for current implementation and blocker evidence.

## 1. Authority, scope, and confidence

Inputs read:

- [Goal ledger](board-desk.md), including its prohibition on implementation before independent plan review and its final whole-change gate.
- [PRD](../../research/fable-5.2-max/board-desk/prd.md), all 43 requirement rows: phase 1 = 19, phase 2 = 17, phase 3 = 7.
- [Summary](../../research/fable-5.2-max/board-desk/summary.md) and [original proposal](../../research/fable-5.2-max/fable-5.2-max.md).
- [Canvas](../../research/fable-5.2-max/board-desk/design/project/canvas.json), all 66 board entries; the base components Main, A1, A3, A13, C1, D1, E1, F1, G1, H1, M1, S1 and key wrapper boards; all three PRD diagram sources.

Precedence proposed for review: ledger decisions, then numbered PRD requirements/non-goals, then design behavior not contradicted by those requirements, then earlier proposal rationale. Do not silently remove a design behavior because its provider support is uncertain. Contradictions below need recorded disposition, not an implementation shortcut.

Confidence labels throughout:

- **F — proposed firm:** explicit source behavior or a necessary safety invariant; suitable for independent review now. F does not mean reviewed, implemented, or externally verified.
- **T — tentative:** recommended engineering choice or conflict resolution; reviewer must accept or amend it.
- **U — unknown-until:** names a specific evidence trigger below. Unknown is not proof of impossibility and is not yet a valid external blocker.

The independent research stream is not assumed to have any result. Versions, limits, API names, identity claims, and integrations quoted by the PRD are hypotheses to check against that stream's primary sources and, where required, an authorized environment. In particular, `@vercel/board` 0.50.0 is the PRD's reported version, not a version verified in this plan.

### Firm invariants proposed for every slice

1. Board is authoritative for tasks, threads, leases, dependencies, results, and approval records. Desk may store configuration and a disposable read model; it must not invent a parallel task state machine. Lost cache is recoverable from Board.
2. Server-side authenticated identity and current authorization govern every read, mutation, subscription, and attachment fetch. A profile/display name is not an authorization principal. Browser-submitted actor IDs and ordinary Board messages are not approval proof.
3. Work notes are internal by default. Synchronization is an explicit external disclosure: Board access restrictions do not retract or protect copies already delivered to Slack or another service.
4. UI state reflects observed results: no timer-driven “connected,” “claimed,” “approved,” or “done”; no production fallback to fixtures, local memory, or demo success when credentials/capabilities are absent.
5. Preserve all 43 requirements and all 66 design states. Implementability and release acceptance are separate: local tests cannot close live deployment, platform, security, or pilot-usage AC.
6. Requests/spaces/assistants are the primary nouns; raw Board terminology belongs in expandable technical details. No general chat, native mobile app, replacement Board, or new agent orchestration framework.

## 2. Conflicts and design findings requiring disposition

| Finding | Source evidence | Proposed disposition; consequence |
| --- | --- | --- |
| Original proposal has buttons before the later PRD's reaction-based phase | Proposal decisions versus H-3/H-4 | F: use the numbered PRD: authenticated reactions in phase 2, own-adapter buttons in phase 3. If reaction identity cannot be proven, H-3 remains unfulfilled; a link/button is not an equivalent replacement without a decision. |
| Phase numbers on screens are not requirement IDs | PRD explicitly separates C-7 from C3, etc. | F: use the exact crosswalk below, never match numbers mechanically. |
| Phase-1 behavior appears in phase-2 screens | A-4 versus A10; B-1 prerequisite selector versus C7; phase-1 non-goal promises phone approval but M-1 is phase 2 | T: phase 1 includes own-agent flow via E4, prerequisite selection at creation, readable waiting status, and responsive approval/read views. Phase 2 adds the full wizard, dependency editing, and all five mobile actions. Do not defer those phase-1 behaviors just because a board is assigned phase 2. |
| Phase-2 restricted-space creation requires privilege whose setup UI is phase 3 | D-2/D2 offer team/specified/self visibility; D2 says owner/manage required; F-2 is phase 3 | U X8, T sequencing: prove a safe privilege bootstrap before D-2 acceptance. Unrestricted creation alone is not D-2 complete. Rephasing F-2/bootstrap or a documented prerequisite needs coordinator approval; a disabled privacy selector cannot pass the full AC. |
| Phase-2 F-1 requires the warning inside a share dialog, while grant editing is phase 3 | F-1/F3 versus F-3/F1 | T: provide the real read-only sharing/audience surface and warning in phase 2; do not claim grant editing until phase 3. Preserve the full warning in the later editor. |
| Several mockups bypass irreversible-approval safety | H1 approval variant uses a database migration and reactions; M1 approval variant and Main offer direct approval; C3 requires second confirmation | F: C-7's server policy applies to every entry point, including mobile, inbox, reactions, and buttons. T: build this common safety boundary with approval commands, before enabling dangerous requests, even though C-7's delivery phase is 2. The mock migration cannot be the reaction-approval demo. |
| Mockup success copy skips Board requeue/claim | S1 toast says fixer continues; H1 says continued immediately | F: after record + unblock, say recorded/returned to queue; only claim progress after observed Board claim/progress. Denial records a denial; requeue must not authorize the denied operation. |
| Mock data changes task state based on page variant | Main `noAssistant` moves doing cards to queue; `inboxEmpty` moves waiting cards to doing | F: do not port this behavior. Assistant offline, inbox empty, and stream disconnected never change authoritative task status. C8 appears only after observed requeue. |
| Grant-bootstrap mockup is unsafe as implementation guidance | F1 unauthorized variant asks for a personal token and suggests `--can '*=all'` | U X8: no blanket grant or token collection by default. Prefer a verified narrow owner-authorized path. A privileged-token flow requires separate security approval, accurate lifetime/revocation evidence, and no persistence/logging. A command shown in a mockup is not evidence that it is valid or least-privileged. |
| Permission explanation mockup asserts rule precedence | F1 explain says more-specific rules win | U X3/X8: use actual Board explanation output and documented semantics. Do not implement an invented ACL evaluator from this sentence. |
| Prototype contains additional integration promises | A3/G1/D1 describe GitHub inbound issues/PRs, optional replies, and Linear issue creation; G6 adds daily 09:00 digest and admin offline notification | Preserve as design-derived AC under G-2/G-3 below. X10 must establish support; unavailable support needs explicit replan, not decorative “connected” cards. |
| G5 phase-1 screen contains phase-3 guest toggle | G1 members variant | F: membership works in phase 1; guest entry remains unavailable and truthfully explained until F-6 is complete. Do not turn guests on as a membership shortcut. |
| Restrictive-default claims can precede actual grants | Proposal says preview denied; G1 says only formal Desk deployment syncs; F1 shows preview denied | F: these are enforcement claims, not UI defaults. Measure effective preview/sync access before displaying them. Scope production credentials appropriately from first deployment; enforce Board grants when X8 permits. If Board defaults cannot be restricted, record the exposure and do not label it private. |
| Design files are specifications, not a shipped app | Custom `x-dc`, `sc-if`, `dc-import`, `DCLogic`; references to `./support.js`, not present in the listed project export; static self-check only in PRD | F: implement real reusable app components. Neither imported HTML nor screenshot matching proves a working backend. This plan did not render the boards. |

## 3. Requirement-to-AC-to-slice traceability

Notation: each lettered clause is an independently traceable candidate AC (`B-1.a`, etc.). `S0`–`S10` are implementation slices in §6. Test/evidence keys resolve to concrete paths and execution in §7. `Xn` names an external evidence requirement in §5. F behavior and U integration can coexist in one row. Every row remains not implemented/not verified.

### Phase 1 — 19 requirements

| Exact ID | Testable candidate AC | Concrete slice / boards | Required evidence |
| --- | --- | --- | --- |
| A-1 | a. Deploy Button creates Desk in the selected team's project, not a vendor-owned shared team. b. First authenticated opening routes to environment self-check; reload does not reset completed configuration. | S2; A1, A13 | W.setup plus P.deploy in a clean authorized team; X2. Local build does not close this row. |
| A-2 | a. Vercel sign-in establishes a verified subject/session; registered deployer, not arbitrary first visitor, becomes initial admin. b. Invited member succeeds; uninvited/removed account receives A2 and no protected page/API/stream payload. c. Login describes identity-only scopes and actual project-attributed writes accurately. | S2; A1, A2, G5 | K.auth, W.auth; real login/claim/bootstrap evidence P.identity; X2/X3, Q1/Q2. |
| A-3 | a. Show observed Board principal, team, read/write capabilities and their effective space scope. b. Missing required capability identifies one actionable repair; absent manage does not prevent ordinary supported work. c. No green check for an untested connection; no-agent and event-health states are distinct. | S1/S2; A13, S2 | K.board capability failures, W.setup; P.identity/P.events; X1–X4. |
| A-4 | a. Copy a usable prompt containing actual project/space/assistant identity and documented claim origin selector. b. Stay waiting until that agent's first observed Board message, then display owner and connection. c. Explain the owner's actual broad permissions; do not imply phase-3 scoped pairing. | S3; E4, E1, A10 | K.board, W.agents; P.own-agent with real CLI writing the same Board; X1/X3. |
| B-1 | a. Submitting a sentence creates one Board task; selected space, assistant preference, prerequisite, and attachments survive round-trip. b. Exercise 10,000 versus 10,001 text units, 10 versus 11 attachments, and per-file 100 MB boundary; communicate the measured SDK unit, not an assumed Unicode/byte rule. c. Denied/failed/indeterminate submission preserves draft and does not duplicate a task on retry. | S3; B1, B6, B7 | U.commands, K.board, W.compose; P.board cross-read from CLI, X1/X3 and limit evidence. |
| B-2 | a. All visible human-blocked requests appear with approval/question/unknown reason; do not infer approval from arbitrary text. b. Authorized user can approve, deny, or answer directly; unauthorized action is rejected server-side. c. Successful action uses C-2/C-3, not a client-only removal from the inbox. | S0 partial, S4; B1, B5 | U.core, K.approval, W.inbox; P.approval; X1/X3. |
| B-3 | a. `waiting`/`ready` map to 待接单 column with distinct labels; `claimed` to 进行中; `blocked` to 等人; `completed`/`failed`/`canceled` to 已结束 with distinct labels. b. Each card shows actual assistant attribution and latest progress where present; totals match the authorized projection. c. Unknown states are explicit, not silently “ready.” | S0/S3; B1, S4 | U.core; K.board projection round-trip; W.home and P.board. |
| B-4 | a. Under a documented healthy deployment/test load, each sampled persisted Board state mutation is visible within 5 seconds, with timestamped mutation-to-render evidence. b. Disconnect shows stale/reconnecting state and last successful sync; reconnect recovers missed changes without duplicate cards or subscriptions. c. Rebuild after cache loss agrees with Board; authorization revocation removes cached data/streams. | S3; B4, B3, S3 | K.events, W.realtime; P.events in deployed runtime, X4. Local timers alone cannot prove the 5-second requirement. |
| B-5 | a. Empty board offers editable examples without auto-submitting them. b. Empty inbox is separate from empty board. c. No observed online assistant warns that new requests queue; stale presence is not shown as certain offline/online, and existing claimed tasks do not requeue locally. | S0 partial, S3; B2, B5, B9, E5 | U.core, W.home, W.agents; presence semantics X1/X4. |
| C-1 | a. Timeline orders requirement, plan, progress and result by source chronology, with stable tie handling. b. Work notes are collapsed initially and reveal only to authorized viewers. c. Internal notes do not become external sync content; historical records survive lease loss and retry. | S0/S3; C1, C8, C10 | U.core, K.board, W.request; K.sync/P.slack for external suppression when sync ships; X1. |
| C-2 | a. Approve and deny create structured Board records containing authenticated human subject, server time, request and exact blocked-operation object/version, decision, and Desk issuer. b. Only after durable record persistence may Desk unblock; both decisions return to queue and the next agent reads the decision, including denial. c. Duplicate clicks, conflicting approvers, changed block, and crash between record/unblock cannot silently approve twice, approve a new action, or report false success. d. Ordinary replies/forged profiles are not accepted as approvals. | S4; C2, B1, S3 | U.commands, K.approval, W.inbox/W.request, P.approval with agent handoff; X1/X3 atomicity/provenance evidence. Not a claim of cryptographic human intent. |
| C-3 | a. Answer is durably linked to the actual question before unblock. b. Another claimant reads the full question and answer after requeue. c. Failed send retains text; concurrent/stale answers do not unblock a different question. | S4; C4, C11 | K.approval, W.request, P.approval; X1. |
| C-4 | a. Completed result is pinned above the chronological record. b. Failed request shows authoritative reason and supports retry with prior record preserved. c. Retry outcome/status is read back from Board, not fabricated; forbidden or duplicate retry reports its real outcome. | S0 partial, S4; C5, C6 | U.core, K.board, W.request; P.board; X1 mutation semantics. |
| C-5 | a. Creator or Desk admin may cancel, other members may not. b. Nonempty reason is required server-side and persisted with actor/time; canceled state is read from Board. c. Cancel racing an assistant/approval does not resurrect the task or lose the reason. | S4; C9, C6 | U.commands, K.board/K.approval, W.request; P.board; X1/X3. |
| C-6 | a. Expand actual message IDs, labels and operation-specific equivalent command or command sequence; default collapsed. b. Generated commands use real identifiers and safe escaping, never secrets; advertised equivalence is checked against pinned CLI behavior. c. Every supported operation has this developer exit; absent CLI parity requires recorded disposition, not an invented command. | S3/S4 and later command slices; C10, A13 | K.board CLI equivalence, W.request; P.own-agent; X1. |
| D-1 | a. Sidebar lists only spaces the effective Desk access policy allows; page/API/counts do not disclose forbidden spaces. b. Space board is the same projection filtered by canonical space ID, not a second store. c. Missing and unauthorized deep links show indistinguishable S1 without leaking titles. | S3; D1, D4, S1 | U.core, K.auth/K.board, W.spaces; P.identity; X3 and Q2. |
| E-1 | a. List each observed assistant's owner, effective activity range, evidence-based online/last-seen condition, and current request. b. Owned agent versus scoped hosted identity is explicit; alias alone never proves narrowed permissions. c. Empty/waiting/stale states do not invent agents. | S3; E1, E4, E5 | K.board, W.agents; P.own-agent; X1/X3/X4. |
| G-1 | a. Admin can invite/remove members and assign admin/member; member cannot administer. b. Invitation binds a verified login identity, not unchecked display text. c. Removal invalidates access on existing sessions/subscriptions and does not remove another team's membership. d. Initial-admin/last-admin recovery is safe; guest toggle cannot bypass F-6. | S2; G5, A2 | K.auth, W.members; P.identity; X2/X3. |
| S-1 | a. Unavailable versus rate-limited Board yields actionable distinct errors and automatic safe retry respecting provider backoff. b. All affected composer/reply/answer forms retain user input and attachment selections/recoverable upload references. c. Retries reconcile uncertain writes before resubmission; retries never duplicate authoritative mutations or silently turn permission errors into success. | S1/S3/S4; S2, S3, B4, C11 | K.board error/indeterminate-write cases, W.errors; P.board rate-limit headers where accessible; X1/X4. |

### Phase 2 — 17 requirements

| Exact ID | Testable candidate AC | Concrete slice / boards | Required evidence |
| --- | --- | --- | --- |
| A-5 | a. Choosing a scenario creates the specified real spaces, default labels, and one example request. b. Resume/double-submit does not duplicate template objects; partial failure is visible and resumable from observed objects. c. Supported scenarios correspond to A3, not static switches. | S5; A3 | K.board, W.setup; P.setup; X1. |
| A-6 | a. Guide through actual Vercel Connect/Slack pages and automatically detect connector/install/bot membership, with separate pending/error/ready states. b. Before enabling a mapping, show observed channel audience count and visibility, including unknown/private/external audience caveats. c. Missing bot/channel permissions produce the verified repair and re-detection, not a fake automatic deployment. | S6; A4–A7 | K.sync, W.setup, P.slack/P.setup; X5, Q1. |
| A-7 | a. After required provider/repository authorization, one add action provisions a usable hosted assistant and reports observed readiness. b. It can act only in selected spaces/repository, has no user account credential or manage permission, and rejects out-of-scope access. c. A harmless real request is claimed and completed; a canned reply is not acceptance. | S7; A8, A9, E3 | K.agents, W.agents, P.hosted; X7, Q4. |
| A-8 | a. First request shows created, claimed, and real work-progress milestones from distinct observations; it can remain queued/error without invented advancement. b. Reload recovers progress and eventual navigation; no terminal intervention in the full phase-2 path. | S5/S7; A11, A12 | W.setup, P.setup/P.hosted; X1/X7 and phase-2 milestone. |
| B-6 | a. Space/assistant/state/“我提的” filters combine correctly and use canonical authenticated subject, not name. b. Board/list toggle preserves filters and represents the same authorized result set. c. Empty results, live changes, and removed access remain consistent. | S5; B8 | U.core extensions, W.filters; K.auth/K.events. |
| C-7 | a. Merge/deploy/release and the design's high-impact migration example require a Desk second confirmation bound to the exact current action. b. Missing/expired/reused confirmation or altered object rejects execution. c. Slack reactions and direct Slack button actions cannot approve these operations; all desktop/mobile/inbox paths invoke the same policy. | S4 safety foundation; S5 completion; C3, M2, H3 | U.commands, K.approval, W.request/W.mobile, P.approval/P.slack; X3/X6; no emoji fallback. |
| C-8 | a. Show authoritative prerequisites and allow authorized replacement/removal with Board validation. b. Pending, failed, or canceled prerequisite does not falsely unlock the dependent; cycles/forbidden references are rejected per verified backend behavior. c. CLI edits appear in Desk and Desk edits in CLI. | S5; C7 | K.board, W.dependencies, P.board; X1. |
| D-2 | a. Name/scenario/visibility are sufficient to create a real space with correct labels/config. b. Team, selected-members, and self-only options actually enforce the stated visibility; unsuccessful permission setup cannot transiently publish private content. c. Repeat submission does not duplicate a space. | S5 plus S9 prerequisite; D2 | K.access/K.board, W.spaces; P.grants; X8 and phase-conflict decision. |
| D-3 | a. Edit name without accidentally changing Board identity/path. b. Change connected channel, eligible assistants, and approver list; stored policy is enforced, not just displayed. c. Channel change rechecks external audience; rollout/redeploy status is truthful and old mapping cannot continue leaking data. | S5/S6/S7; D3 | K.sync/K.approval/K.agents, W.spaces; P.slack; X5/X7/X8 as applicable. |
| E-2 | a. Rename, narrow scope, pause, and remove a real hosted assistant. b. Paused assistant claims no new tasks; removal revokes authority and stops new work; existing lease/history is handled without pretending completion. c. Scope changes affect execution, not only the label. | S7; E2, E3 | K.agents, W.agents, P.hosted; X7. |
| H-1 | a. New human thread in a mapped Slack channel creates exactly one real request with correct author/source/space. b. Replies stay on that request; bot/status messages, duplicate deliveries, and unconnected channels do not create loops/tasks. c. Later Board and Slack edits follow verified sync behavior and internal notes remain private. | S6; H1 | K.sync, P.slack; X5/X6. |
| H-2 | a. Each request has exactly one Desk status message in its Slack thread, edited in place across lifecycle changes. b. Durable message association survives retries/restart; stale/out-of-order events cannot regress the displayed state. c. Work/result links point to the authorized real request and show true progress, not mock typing. | S6; H2, H4 | K.sync, P.slack, real before/after message IDs; X5/X6. |
| H-3 | a. Trusted reaction event identifies workspace/user and maps to a currently authorized Desk approver. b. Approved check/cross reactions on the intended pending approval produce the same C-2 record and thread attribution; other people/messages/replayed events do not. c. Reaction removal, contradictory reactions, and late delivery never silently reverse an already recorded decision; high-impact actions route to Desk. | S6; H3 | K.sync/K.approval, P.slack actor evidence; X6. A reaction-count-only event is insufficient. |
| F-1 | a. Before connection and inside sharing view, show actual connected Slack channel, audience count, visibility and warning that Desk rules do not constrain Slack. b. Unknown/stale audience cannot appear as a precise fabricated count or “private.” c. Work-note no-sync default and any external export choice are explicit. | S6; A6, F3, D3 | W.setup/W.share, K.sync, P.slack; X5. |
| G-2 | a. Display observed Slack/GitHub/Linear connection state, mappings, and recent sync failures; disconnected is distinct from unavailable/unknown. b. Inspect failed delivery, cause and retries; explicit resend cannot duplicate successful deliveries or block later messages. c. Design behavior: GitHub issues/PRs/comments/review/status inbound; replies default off, opt-in Desk-origin replies only, never Slack relay; Linear request-to-issue mapping is real and deduplicated. | S6/S8; G1–G4, A4, D3 | K.sync, W.connections, P.slack/P.integrations; X5/X10; verify reported five-retry limit rather than invent it. |
| G-3 | a. An eligible user's waiting item triggers actual opted-in Slack DM and/or email, with authenticated deep link and no unauthorized request content. b. Persist preferences, unsubscribe, and daily digest; local-day scheduling and retries do not duplicate a digest. c. Design's 09:00 digest and admin-only offline alert work with an explicit timezone/presence basis. | S8; G6 | K.notifications, W.notifications, P.notifications; X10; delivery receipts, not a local “sent” flag. |
| M-1 | a. At 390×844 and a narrower 320-pixel viewport, a person can view, approve, deny, answer, and create requests through the real web app. b. Keyboard/touch, scrolling, validation, drafts and second confirmation work without clipped controls or horizontally scrolling the page. c. Uses the same auth/mutations as desktop, not a separate mobile state store. | S3/S4 minimum approval; S8 full scope; M1–M3 | W.mobile plus real touch/browser review; P.approval as shared backend proof. No native app needed. |

### Phase 3 — 7 requirements

| Exact ID | Testable candidate AC | Concrete slice / boards | Required evidence |
| --- | --- | --- | --- |
| E-3 | a. Single-use pairing code expires after the design's 10 minutes and binds an authenticated owner-selected space. b. Paired agent uses scoped Desk-mediated authority, not the person's full Board credential; direct attempts outside scope and after revocation fail. c. Real compatible agent can read, claim, reply, and finish its allowed request; intercepted code replay and URL/path manipulation do not widen scope. | S10; E6 | K.agents/K.access, W.agents, P.pairing; X9. Truthful broad-permission warning is not a replacement for this requirement. |
| H-4 | a. Own Slack adapter renders real approval buttons and authenticates Slack requests/user/workspace before invoking C-2. b. Duplicate, replayed, stale, forged, and unauthorized clicks fail safely; result updates the original thread. c. Irreversible action opens Desk confirmation rather than approving inside Slack. | S10; H3-derived button design state still needs design review | K.sync/K.approval, P.buttons in actual Slack; X6/X10. A web button painted like Slack does not count. |
| F-2 | a. Verified team owner grants the minimum required manage authority once using an evidenced browser-accessible flow. b. Read-only/no-authority state guides the user without displaying granted access; success is re-read from Board and revocation returns to guidance. c. Secrets never enter browser storage, logs or durable app config. | S9; F2, F6, A13 | K.access, W.share, P.grants; X8. Arbitrary personal-token upload or terminal-only setup does not establish the no-terminal claim. |
| F-3 | a. Read/post/manage tiers map to verified Board permissions; “post” says it can command assistants. b. Team/specified/self visibility and each human/assistant/deployment row reflect effective authority, with production/preview identities separate. c. Save persists grants and independent Board checks agree; unsupported individual profile restrictions cannot masquerade as narrowed authority. | S9; F1, F3 | K.access, W.share, P.grants with second principal/preview probes; X3/X8. |
| F-4 | a. Tightening first secures the acting user's necessary access; failed preservation aborts before broader rules are removed. b. Removing self requires explicit second confirmation and a verified recovery administrator/owner path. c. Concurrent edits and partial failures do not lock out the last recovery principal or broaden access during rollback. | S9; F4, F2 | K.access failure/concurrency cases, W.share, P.grants; X8. |
| F-5 | a. Selecting a person displays effective rights plus the actual deciding rule(s), scope and provenance from Board. b. Overlapping grants, denied access and stale/revoked rights produce correct explanations; no claim about precedence is synthesized without API evidence. | S9; F5 | K.access, W.share, P.grants compare with supported CLI/API explain; X3/X8. |
| F-6 | a. Only owner can enable guests; disabled remains default until approved policy. b. Invitee without Vercel membership proves identity, enters only invited spaces and never obtains Desk-wide read or management authority. c. Revocation removes active session/stream/attachment access; Board attribution honestly indicates Desk mediation. | S10; G5 guest state plus missing invite/accept/revoke states to design | K.auth/K.access, W.members, P.guests; X2/X3/X8 and Q2/Q3. Leaving guest control disabled does not fulfill F-6. |

### Cross-cutting and milestone AC not represented by extra PRD IDs

- **INV.read-model:** delete projection/cache and rebuild from the same Board; request IDs, source status, chronological records and visibility agree. No cache mutation alone can finish/cancel/unblock a task. All caches/events are team-scoped and permission-filtered before reaching clients.
- **INV.interop:** developer CLI and Desk see and change the same requests; use two independent clients, not two functions over the same mock store. Agent lifecycle/leases/dependencies remain Board behavior. The six-node illustration does not delete `canceled` from the seven-status vocabulary.
- **INV.approval:** central server policy applies to inbox, detail, mobile, reactions, buttons, and agent consumption. Binding to a specific blocked action and reliable issuer identity are release prerequisites. Never promise cryptographic nonrepudiation from project-authored messages.
- **INV.privacy:** no leaked forbidden titles/counts/search options/attachments; no external note export; explicit provider-specific export directions. Cached data and active subscriptions obey revocation. Project privileges must not silently substitute for the human access model accepted in Q2.
- **INV.design:** one component per state family, Chinese labels and status shapes retained; errors/statuses accessible beyond color; keyboard focus, dialog focus return, associated form errors, live-region announcements, text selection and reduced-motion behavior reviewed. These are proposed quality AC, not claims that the prototype has passed accessibility checks.
- **MILESTONE.1:** phase-1 technical AC plus real records showing at least five distinct non-developers creating/responding in the selected pilot team in a defined week. Agree the cohort/week definition first; synthetic traffic and developers acting as users do not pass.
- **MILESTONE.2:** observe a previously unconfigured authorized team proceeding from Deploy through setup to a real first claim without terminal commands or hidden developer/manual database steps. External Vercel/Slack browser consent and Slack `/invite` are not shell commands, but record them and any friction; do not secretly configure prerequisites during the run.
- **MILESTONE.3:** demonstrate the actual sharing workflow replacing routine `grants` commands: invite/change read/post/manage, tighten audience, inspect effective access, and safely remove self. Verify with independent principals, not only saved UI fields.
- **METRICS:** PRD's suggested median setup <10 minutes, nondeveloper share 30% after four weeks, work-hours median approval response <30 minutes, and five weekly active nondevelopers remain measurement proposals pending baseline/target approval. Record event definitions, denominator, timezone and cohort; missing usage cannot be manufactured by a test. The phase-1 five-user milestone remains explicit even while broader metric targets are tentative.
- **MARKETPLACE:** phase 3 includes an evidence-backed evaluation of Marketplace identity/install/sync/deployment tradeoffs; not an automatic rewrite or an omitted work item. No extra application shape is required without a decision.

## 4. Complete design-state crosswalk

All paths below are relative to `research/fable-5.2-max/board-desk/design/project/`. `B1` is `Main.dc.html`; other IDs use `<ID>.dc.html`. Phase is the source's screen assignment, not a permission to defer earlier requirement behavior. Counts remain 30 / 30 / 6. A real visual/interaction check is still required when UI exists; this plan performed static inspection only.

| Board | Source phase | Candidate observable design AC; requirement / slice |
| --- | --- | --- |
| A1 | 1 | Identity-only login, team/admin context, real redirect; A-2 / S2. |
| A2 | 1 | Uninvited verified account, request-invite/help and account switch; A-2 / S2. |
| A3 | 2 | Four-step scenario selection and actual resumable template creation; A-5 / S5. |
| A4 | 2 | Tool choices with real disconnected/available states, no mock connect buttons; A-6, G-2 / S6/S8. |
| A5 | 2 | Connector/install/attachment/channel progress reflect separate observations; A-6 / S6. |
| A6 | 2 | Connected channel/space selector, real audience, internal-note default; A-6, F-1 / S6. |
| A7 | 2 | Missing-bot/permission repair, re-detect, retry/skip without fabricated readiness; A-6, S-1 / S6. |
| A8 | 2 | Hosted versus own-agent choice truthfully names prerequisites/permissions; A-7, A-4 / S7. |
| A9 | 2 | Hosted ready only after health/scope proof; A-7 / S7. |
| A10 | 2 | Own-agent prompt, first-message detection and broad-permission warning; A-4 / S3, wizard reuse S5. |
| A11 | 2 | First-request editor with retained draft and real creation; A-8, B-1 / S5. |
| A12 | 2 | Created/claimed/working steps from Board; queued/error remain possible; A-8 / S5/S7. |
| A13 | 1 | Principal/scope/event checks, no-manage/no-agent distinctions; A-3 / S1/S2. |
| B1 | 1 | Composer, human inbox before four-column board, true counts/progress; B-1/B-2/B-3 / S3/S4. |
| B2 | 1 | No-task example selection edits draft, does not create a task automatically; B-5 / S3. |
| B3 | 1 | Loading skeleton/accessible busy state distinct from empty data; B-3/B-4 / S3. |
| B4 | 1 | Persistent stale banner, last-sync and safe reconnect; B-4/S-1 / S3. |
| B5 | 1 | Empty inbox without hiding or changing other requests; B-2/B-5 / S3. |
| B6 | 1 | Expanded space/assistant/dependency/attachment controls and internal-only choice; B-1 / S3. |
| B7 | 1 | Boundary error with draft retained, associated validation and count; B-1/S-1 / S3. |
| B8 | 2 | Four combinable filters and consistent board/list toggle; B-6 / S5. |
| B9 | 1 | No-assistant warning does not reclassify claimed tasks; B-5/E-1 / S3. |
| C1 | 1 | Actual timeline, latest progress, collapsed notes and metadata sidebar; C-1 / S3. |
| C2 | 1 | Approve/deny/question controls, authenticated record, honest requeue; C-2 / S4. |
| C3 | 2 | Second confirmation binds exact irreversible operation across entry points; C-7 / S4/S5. |
| C4 | 1 | Answer choice/free text persists full question/answer before unblock; C-3 / S4. |
| C5 | 1 | Real result pinned, actual link and approval attribution; C-4 / S4. |
| C6 | 1 | Real failure reason, retry with/without added detail, cancellation; C-4/C-5 / S4. |
| C7 | 2 | Explain wait including failed predecessor; authorized dependency replacement/removal; C-8 / S5. |
| C8 | 1 | Requeued notice only after backend transition, prior history retained; B-4/C-1 / S3. |
| C9 | 1 | Canceled actor/time/reason, no active execution claim; C-5 / S4. |
| C10 | 1 | Expand/collapse real IDs/labels and verified safe equivalent commands; C-6 / S3/S4. |
| C11 | 1 | Failed reply retains text, safe retry has visible outcome; C-3/S-1 / S4. |
| D1 | 1 | Authorized space board, counts and truthful connected audience; D-1 / S3. |
| D2 | 2 | Name/scenario/visibility produce real enforced space, not cosmetic privacy; D-2 / S5/S9 prerequisite. |
| D3 | 2 | Name, mapping, approvers and assistants actually editable/enforced; D-3 / S5/S6/S7. |
| D4 | 1 | Space-specific empty state; only suggest Slack when actually connected; D-1/B-5 / S3. |
| E1 | 1 | Owners/scopes/presence/current work, broad identity warning; E-1 / S3. |
| E2 | 2 | Real scope/recent tasks, rename/pause/remove behavior; E-2 / S7. |
| E3 | 2 | Hosted name/space/repository selection and real constrained provisioning; A-7/E-2 / S7. |
| E4 | 1 | Copy observed-identity prompt and wait for real first message; A-4 / S3. |
| E5 | 1 | No assistant exists; available onboarding is truthful about phase/capability; E-1/B-5 / S3. |
| E6 | 3 | Ten-minute single-use scoped pairing; no real personal credential delegation; E-3 / S10. |
| F1 | 3 | Three sharing tiers, audiences, distinct human/agent/deployment rows; F-3 / S9. |
| F2 | 3 | Owner-authorized change request/confirmation, no accidental member escalation; F-2/F-3/F-4 / S9. |
| F3 | 2 | Audience warning in actual sharing view before edits exist; F-1 / S6. |
| F4 | 3 | Self-removal confirmation, real recovery path and preserved access ordering; F-4 / S9. |
| F5 | 3 | Person-specific rights and real deciding rules, not illustrative prose; F-5 / S9. |
| F6 | 3 | No-manage guidance; replace unverified broad-token prescription only after evidence/review; F-2 / S9. |
| G1 | 2 | Slack/GitHub/Linear actual state and recent-failure navigation; G-2 / S6/S8. |
| G2 | 2 | Channel/space/direction/audience/health; mapping changes take effect safely; G-2/A-6 / S6. |
| G3 | 2 | Actual undelivered messages, reason/retry history and safe resend; G-2/S-1 / S6. |
| G4 | 2 | GitHub repository/type mapping; inbound default, deliberate Desk-only outbound; G-2 / S8. |
| G5 | 1 | Member/admin management and verified Vercel identity; guest feature phase-gated; G-1, later F-6 / S2/S10. |
| G6 | 2 | Persist user notification toggles, delivery and daily local-time digest/admin offline alert; G-3 / S8. |
| H1 | 2 | Real Slack new-thread-to-request behavior; illustrated Slack is not evidence; H-1 / S6. |
| H2 | 2 | Same Slack status-message ID updates with observed progress; H-2 / S6. |
| H3 | 2 | Authenticated reactions only for eligible low-risk action; forbidden high-risk demo corrected; H-3/C-7 / S6. |
| H4 | 2 | Real completion/result links update status in place; H-2/C-4 / S6. |
| M1 | 2 | Touch-friendly inbox/answer links and new-request navigation; M-1/B-2 / S8. |
| M2 | 2 | Full context, approve/deny/ask; exact-action second confirmation also on mobile; M-1/C-7 / S4/S8. |
| M3 | 2 | Real mobile composition/space/internal-only controls and retained draft; M-1/B-1 / S8. |
| S1 | 1 | Missing and forbidden request indistinguishable to unauthorized viewer; D-1/A-2 / S2/S3. |
| S2 | 1 | Unavailable/rate-limited distinction, observed backoff not fixed 30-second fiction; S-1 / S1/S3. |
| S3 | 1 | Persistent actionable banners; success toast only after confirmed outcome; B-4/S-1/C-2 / S3/S4. |
| S4 | 1 | Seven backend statuses/eight display labels, text+shape+color, accessible controls; B-3/all UI / S0/S3. |

Design implementation notes (T): use shared `AppShell`, `RequestComposer`, `Inbox`, `RequestBoard`, `RequestTimeline`, `ApprovalPanel`, `ShareDialog`, `ConnectionStatus`, and `StatusBadge`, not 66 page copies. Baseline tokens from S4: background `#F4F5F7`, surface `#FFFFFF`, text `#14171C`, secondary `#4A5160`, border `#E3E6EB`, progress `#1D4ED8`, waiting `#B54708`, done `#0F6B4F`, error `#B42318`; retain the hollow circle/blue circle/orange square/green circle status markers. Desktop canvas is predominantly 1440 pixels wide, sharing 720×880, Slack illustrative 720×640, mobile 390×844. Implement responsive content, not fixed-height clipped canvases. Fonts may use local/system Chinese fallbacks; Google Fonts network access is not a functional prerequisite.

Missing designs are not missing requirements: H-4 actual buttons, F-6 guest invitation/acceptance/revocation, attachment upload failures, empty filters, expired auth/confirmation, concurrent actions and partial permission-save failures need reviewable states in their owning slices. No empty stub route passes design acceptance.

## 5. External evidence and material choices

Each X item needs a dated primary URL/source location, exact package/API version where relevant, applicable plan/team/scope/environment restrictions, and redacted observed output for claims documentation alone cannot establish. Keep credentials and user/private content out of artifacts. The researcher may satisfy the documentation part; do not claim the environment part until it happened.

| Trigger | Required evidence; why hard/external | Enables; unblocked work meanwhile |
| --- | --- | --- |
| X1 Board contract | Obtain actual distributable SDK/CLI types/source and license, pin versions; demonstrate official local backend if supported. Confirm all seven states, task ownership/origin rules, create/reply/unblock/retry/cancel/dependencies, attachment count/size/text units, record authenticity, dedupe/conditional writes, replay/pagination and CLI equivalents. Local runtime evidence is possible without team credentials only if the real package supports it. | S1 and all task mutations; S0 requires no SDK. No invented `BoardGateway` implementation if a method is missing. |
| X2 Deployment/login | Deploy Button behavior, sign-in app registration/scopes/callbacks, verified identity and deployer binding, project credentials, required persistent storage/secret setup, region and plan availability. Real clean-team deployment/login requires authorized account/team and setup. | A-1/A-2/G-1 and no-terminal flow; local projection and UI semantics remain unblocked. |
| X3 Identity/access/provenance | Verify project actor versus profile/human attribution, effective read/post/manage rights, viewer/nonmember restrictions, which principal can forge/modify approval labels, and whether Desk authorship is sufficient against the agreed threat model. Compare actual effective grants, not only names. | Auth, approvals, visibility, guest safety; pure presentation remains unblocked. |
| X4 Events/limits/runtime | Document event/watch/replay/onState capabilities, watcher cap (PRD says 32 per deployment), quota/backoff, serverless lifecycle, cache persistence and reconnect. Timestamp actual deployed mutation-to-render latency and missed-event recovery. | B-4/S-1 acceptance; local replay algorithms can be tested but cannot close deployed latency. |
| X5 Connector/mapping/audience | Verify creation/detection/install flow, bot membership, metadata and audience-count access (private/shared channels included), mapping reconfiguration at runtime versus redeploy, and sync permission enforcement. Real workspace/channel admin consent is needed for observed evidence. | A-6/D-3/F-1/G-2; no invented counts or silent channel exposure. |
| X6 Slack identity/edits/actions | Inspect trusted events for stable acting user/workspace, verification mechanism, reaction target/event ID, message edit identity and idempotence. Prove allowed/denied approvers in Slack. Establish whether standard connector suffices or own adapter is necessary. | H-1/H-2/H-3/H-4; reaction identity missing is a hard H-3 blocker only after evidence, not presumed now. |
| X7 Hosted assistant | Verify reusable factory/runtime/license, sandbox scope enforcement, repository access, model/billing credentials, health/pause/revoke behavior and execution budget. Real harmless claim/work/result needed. Board storage and `sandboxPolicy()` alone are not an agent service. | A-7/A-8/E-2; no model/provider choice presumed. Do not build a new runtime to hide a missing dependency. |
| X8 Grant management/bootstrap | Verify least-privilege owner authorization without shell, actual grant/explain precedence, ability to restrict preview/sync, mutation concurrency and preservation/recovery guarantees. Include independent-principal tests after changes. | D-2 private visibility plus F-2–F-5; plan UI/policy first, never claim CSS-only privacy. |
| X9 Scoped local-agent pairing | Establish real agent protocol compatibility and a supported delegated credential or reviewed proxy boundary, expiration/revocation/scope coverage for reads, writes, claims, events and attachments. Code exchange alone is insufficient. | E-3; no broad user token substitution. |
| X10 Other providers/delivery | GitHub/Linear connector scopes/directions/event semantics; Slack adapter credentials; email provider/domain and delivery, scheduler/timezone behavior, notification identity mapping. Observe actual delivery and failure recovery. | G-2/G-3/H-4; policy/rendering tests can proceed, service integration cannot be declared complete. |
| X11 Trial/compliance | Chosen team's authorization and data-residency/retention acceptance (PRD reports US-only Board data), cost limits, pilot cohort and real usage/elapsed-time records. | Milestones and release approval; synthetic tests cannot substitute. |

Evidence intake outcomes: **documented + locally demonstrated**, **documented + live demonstrated**, **contradicted**, **not documented**, or **requires authorized access**. Only a named unavailable prerequisite with evidence and an unblock action may become a recorded blocker. An unsupported requirement needs a coordinator/user-approved replan; “we showed a warning instead” is not completion. Unknown-until sections retain their trigger; they must not disappear when a local slice passes.

### Decisions that require separate evidence or owner input

| ID | Recommendation / label | Needed before |
| --- | --- | --- |
| Q1 Deployment shape | Decided in [ledger D25](board-desk.md#d25): one team-owned Vercel project in phases 1–2; Marketplace evaluation in phase 3. X2 must still prove deployment and installation binding. | Production scaffold/deployment, not S0. |
| Q2 Mediated identity and audience | Decided in [ledger D25](board-desk.md#d25): Board shows the Desk project as the writer. Desk separately identifies a verified person only from protected, action-bound evidence. Sign-in supplies identity only; current independent team eligibility, the administrator-approved roster and exact space audience are required, subject to the project’s effective Board rights. | Production reads/writes, approvals and invitations; X2/X3 evidence still required. |
| Q3 Guests | U until owner decides whether seatless guests are permitted and X2/X3/X8 establish a safe identity/scope model. Default off is safe but does not retire F-6. | Guest implementation/release. |
| Q4 Pilot and hosted execution | U until selected team/scenario, allowed repository/data, model/runtime credentials and budget are known. Recommend a harmless bug-fix pilot; do not select a model unasked or use canned agent output. | Live hosted work and phase-1 usage evidence. |
| Q5 Conflicts/approval defaults | T: initially explicit approver allowlist seeded with verified admin; D-3 exposes management later. Apply irreversible safety across every surface. Record D-2/F-2 sequencing and phase-1 mobile interpretation from §2. | Approval/space-policy implementation review. |
| Q6 Store/recovery design | T: one durable SQL store for config, invitations and rebuildable projections; no task-state authority. Provider-compatible store choice follows X2/X4. Cross-service idempotence may need operational receipts/outbox beyond the PRD's “configuration and cache”: review that explicitly, or use authoritative Board receipts if proven sufficient. | Persistent web app and multi-step mutations, not S0. |

Engineering defaults need no product meeting: a small TypeScript codebase, thin provider boundary, semantic HTML, shared components, and isolated tests. They remain T until the plan reviewer checks compatibility with the actual package/runtime. No decision in this table blocks the credential-free first slice after plan review.

## 6. Implementation seams and sequencing

### Paths/interfaces (proposed, not existing APIs or files)

Recommended shape: single TypeScript web application, React/Next.js server routes once deployment evidence supports that conventional Vercel path; no service mesh or new task framework. Pin actual compatible runtime/package versions during S0/S1. Domain modules do not import Next, Board, Slack, storage, or environment variables.

| Boundary | Proposed paths | Interface / invariant |
| --- | --- | --- |
| Read-only domain | `src/domain/request-view.ts`; `tests/unit/request-view.test.ts` | `RequestSnapshot` is a normalized, already-authorized Board observation; `presentRequest` and `groupRequests` produce labels, columns, stable timeline/latest progress/result/failure presentation. Pure functions do not fetch, mutate, infer permission, or transition tasks. Unknown source status remains visible/unsupported. |
| Command policy | `src/domain/command-policy.ts`; `src/server/requests.ts`; `src/server/approvals.ts` | Trusted server `Principal` + request/block identity + intent and expected source version/identity. Authenticate/authorize, validate current Board state, persist record, then unblock and re-read. Exact concurrency primitive is U X1, not an assumed `version` SDK argument. |
| Board adapter | `src/server/board/client.ts`, `src/server/board/read-model.ts`, `src/server/board/events.ts` | Only location importing the pinned Board SDK. Small wrappers for actual verified capabilities, not a speculative generic plugin framework. Normalize provider errors, identity, pagination and events once. Production missing config fails closed; official local backend allowed only explicitly in development/tests. |
| Configuration/auth | `src/server/auth.ts`, `src/server/access.ts`, `src/server/config.ts`, `db/migrations/` | Verified external subject, team ID, admin/member role, invitations, explicit space/approver policy, connector mappings, assistant config, preferences, schema revision. Credentials server-only. Projection rows carry source/cursor provenance and can be rebuilt. |
| Web routes | `src/app/page.tsx`, `src/app/requests/[id]/page.tsx`, `src/app/spaces/[id]/page.tsx`, `src/app/assistants/page.tsx`, `src/app/setup/page.tsx`, `src/app/login/page.tsx`, `src/app/denied/page.tsx`, `src/app/settings/{members,connections,notifications}/page.tsx` | Server filters before serializing. Request/inbox/mobile share command handlers. Deep links must not disclose existence. Settings named here are concrete route directories, not a required literal brace path. |
| Components/styles | `src/components/` for the nine shared components in §4; `src/app/globals.css` | Semantic controls and responsive CSS; data-driven variants, not production mock flags. No production screenshot-fixture route. |
| Events and external webhooks | `src/app/api/board/route.ts`, `src/app/api/events/route.ts`, `src/app/api/slack/route.ts`; `src/server/sync/` | Verified server ingress; scope/dedupe/replay before commands, one user-safe event stream per session, one projection source. Message/status mapping identities survive retries. Route names may change only with actual SDK entrypoint requirements. |
| Hosted/pairing | `src/server/assistants.ts`, `src/server/pairing.ts`, adapter routes selected after X7/X9 | Existing supported execution service, scoped capability issuance/revocation, no handing project/user master tokens to agents. Pairing handles all protocol surfaces that otherwise escape scope. |
| Governance/notifications | `src/server/grants.ts`, `src/server/notifications.ts` | Explain effective rights using Board; preserve/recheck acting access before tightening. Notification delivery rechecks recipient authorization at send time. |

Approval record candidate fields: schema version, operation ID, request ID, blocking question/action identity and content/version binding, `approve`/`deny`/answer kind, authenticated human subject, verified Desk issuer, server timestamp, entry channel, and answer/decision object. Persist authoritative record on Board, not solely in SQL. Data-label names and immutable/conditional semantics are determined from X1/X3. A crash after record persistence but before unblock yields “record saved, waiting to resume,” not a fabricated second approval or task-state row.

### Reviewable first slice — S0

> I0 plan refinement and partial D-1.b credit: see [ledger decision D7](board-desk.md#decision-log) and the independently reviewed contract; later integration requirements are unchanged.

**Goal:** reusable request-presentation core with demonstrable consumer behavior, no credentials, provider account, model, deployment choice, guest policy, approval policy, or pending research answer.

- Add minimal package/lockfile/TypeScript/lint configuration and the real pure domain module plus its focused tests. Use the project's actual available compatible Node/TypeScript versions, pinned by the implementer; no unverified dependency version is mandated here.
- Input is an explicit normalized snapshot contract, not an invented Board wire schema. Output covers all seven PRD states/eight human labels, four columns, dependency wait description, stable chronology, latest progress, collapsed-note classification, pinned completed result and failed reason. A separate view flag describes stale/loading/empty UI without changing source state.
- Test shuffled chronology/ties, ready versus dependency-waiting, approval versus question, failed/canceled versus completed, no-agent/stale flags not requeuing claimed tasks, no-result-yet and unknown backend states. These catch consumer-visible misclassification, lost history and false completion; no test of source wording or merely exported symbols.
- Fixtures live only under `tests/fixtures/`, labeled as normalized contract examples. They prove presenter behavior, never Board/Slack feasibility. No synthetic provider, fake login, timer-based assistant, in-memory production Board, or success-returning integration placeholder is introduced.
- This slice partially establishes B-2/B-3/B-5/C-1/C-4/D-1 presentation and S4 semantics. It closes none of the complete production feature rows. It is useful code for the later real read path, not a demo masquerading as a usable Desk.
- Acceptance: independent plan approval first; focused compiled test + static checks after final edit; independent code review; attributed commit by coordinator. If normalized contract changes after X1, update the adapter and affected consumers/tests together. Domain has no provider-compatibility promise yet.
- No browser surface in S0, so no browser or credentials are needed to review it. A shell of nonfunctional pages is deliberately not the first slice.

### Ordered slices after S0

| Slice | Deliverable and closure boundary | Prerequisites / next evidence |
| --- | --- | --- |
| S1 Real Board boundary | Actual pinned SDK adapter, official isolated local backend if available, capabilities/error normalization, read/projection/rebuild contract and CLI interop test. No synthetic fallback if local backend absent. | X1; X3/X4 before related security/runtime claims. If package support is inaccessible, record that narrower blocker; S0 still stands. |
| S2 Trusted entry | Deployment template, identity-only auth, safe deployer bootstrap, membership/admin enforcement, persistent config, self-check and denied/not-found surfaces. | Q1/Q2/Q6, X2/X3; live team required for A-1/A-2 closure. |
| S3 Useful phase-1 read/create loop | Real request composition including attachments/prerequisite, home/space/detail read views, agent discovery and own-agent prompt, event reconnect, technical details, errors/drafts. Minimal responsive read/approval layout groundwork. | S1/S2, X4, actual CLI for interop. Finish caller tests and real UI, not just route wiring. |
| S4 Complete phase-1 commands | Audited approve/deny/answer, retry/cancel, races/partial failure recovery, shared safety boundary and responsive approval. Agent reads records on handoff. | S3, X1/X3 approval semantics and accepted Q5. Phase-1 feature gate then MILESTONE.1. |
| S5 Phase-2 navigation/workflow | Scenario/wizard progress, list/filter, dependency editing, space settings and enforceable creation visibility; full irreversible confirmation contract. | Prior milestone per PRD; D-2 additionally needs safe X8 bootstrap/disposition, even if S9's general editor remains later. |
| S6 Slack loop | Actual connector guidance/detection, external-audience warning, new-thread requests, one editable status message, authorized reactions, runtime mappings/redeploy, failure history/resend. | X5/X6; prove before promising H-3. Reuse S4 commands. |
| S7 Hosted assistant | Adopt supported execution/runtime boundary, authorized repository/model setup, scoped actual work, health/pause/revoke. Wire observed first-request progress. | X7 and Q4. Reuse existing runtime rather than building an orchestrator. |
| S8 Finish phase 2 | Actual GitHub/Linear design behaviors, notifications/digest/offline alerts, all mobile actions and associated failure/access states. | X10; MILESTONE.2 after every phase-2 AC and visual gate, not merely one golden path. |
| S9 Governance | Verified owner bootstrap, grants editor/explain, preservation/self-removal/recovery, real preview/sync restrictions. Earlier minimal bootstrap may be needed by D-2 but does not prematurely close all F requirements. | X8; MILESTONE.2 before phase-3 product delivery unless explicitly replanned. |
| S10 Final scope | Scoped pairing, native Slack buttons, scoped guest lifecycle, Marketplace evaluation. | X9, X6/X10, Q3 and guest identity evidence. Finish MILESTONE.3, all-state review and final ledger gate. |

PRD stage gates are real dependencies, not a license to stop after S0 or drop later scope. Static investigation of later capabilities can proceed while waiting for a pilot; phase advancement without its milestone requires a recorded decision. Unsupported external paths should become precise blocked items while unrelated firm work continues. No release or “done” claim for an unavailable integration.

## 7. Actual targeted and full gate strategy

There is no app or project gate manifest in the starting tree per the ledger. Commands below are a **proposed executable contract for the implementation**, not commands claimed to exist or to have run. Create the relevant scripts when their implementation appears; do not create no-op `test:contract`/browser/provider scripts to produce green early gates.

### Script contract

| Script | Required command/behavior |
| --- | --- |
| `typecheck` | `tsc --noEmit` against the actual source and test tsconfig. |
| `lint` | `eslint src tests`; fail on real errors, no blanket disables. |
| `build:core` | `tsc -p tsconfig.core.json`, emitting domain/server tests to `dist/` for the built-in Node test runner. The actual compilation boundary is kept aligned as web modules arrive. |
| `build` | Initially same core build; after web scaffold, core compilation plus the real production web build (`next build` if the recommended stack is adopted). Never a static mock HTML copy. |
| `test:unit` | `node --test dist/tests/unit/*.test.js`; deterministic fixtures, no network or credentials. |
| `test:contract` | `node --test dist/tests/contract/*.test.js`; isolated actual SDK local backend and relevant real server/config store. No network impersonation credited as provider proof. |
| `test:e2e` | `playwright test`; caller supplies explicit files/grep and `--workers=1`. Run actual compiled app, not only component HTML. Browser/resource policy below is mandatory. |
| `test:provider` | `node --test dist/tests/provider/*.test.js`; explicit opt-in authorized scratch team/workspace only; missing required access is reported as not run/blocked, never a green mock or silent skip. These tests are not part of unauthenticated local development. |

Use only instantiated tests. S0's complete gate is `npm run typecheck && npm run lint && npm run build:core && node --test dist/tests/unit/request-view.test.js`. The focused test is the core build plus that single compiled file; checks run once after the last edit, not between changes. As the tree grows, targeted verification is own tests plus actual callers' tests whenever returned/displayed values change. Use TypeScript references to find callers, not test-name guessing.

### Evidence key → exact planned file / observable result

| Key | Planned file(s) and evidence |
| --- | --- |
| U.core | `tests/unit/request-view.test.ts`: exact status grouping, timeline/result/notes, stale/no-agent/unknown-state behavior; later filters and scope-ready projection inputs. |
| U.commands | `tests/unit/command-policy.test.ts`: input limits, creator/admin/approver policy, exact-action confirmations, safe generated commands. Provider-specific limits also require K/P evidence. |
| K.board | `tests/contract/board.test.ts`: real local SDK/CLI same-Board round-trips, visibility/errors/attachments/dependencies/cancel/retry, projection rebuild, safe retries. |
| K.auth | `tests/contract/auth.test.ts`: real server session/membership/config boundary, denied direct endpoint/stream/download, invitation/removal/isolation. External sign-in itself is P.identity, not a forged local token. |
| K.events | `tests/contract/events.test.ts`: actual SDK events/replay where supported, cache resync, duplicates/missing/reordered updates, revocation, watcher lifecycle. Fault injection is labeled and does not prove cloud latency. |
| K.approval | `tests/contract/approvals.test.ts`: actual record-write then unblock, alternate claimant reads, duplicate/concurrent/stale/partial mutation failure, all entry channels call identical policy. |
| K.sync | `tests/contract/sync.test.ts`: authenticated fixture ingestion and projection/delivery idempotence, origin/direction/note protection and failure ordering. Fixtures must be derived from evidenced schemas; actual provider identity/edit behavior is P.slack/P.integrations. |
| K.agents | `tests/contract/assistants.test.ts`: real available sandbox/proxy boundary for scope/revoke tests; pure control-policy tests cannot be credited as sandbox or live-agent evidence. |
| K.access | `tests/contract/grants.test.ts`: real supported grant/explain operations, overlap/preservation/race/partial-failure/recovery and scoped guest/pairing enforcement. Unsupported local features explicitly move to P.grants. |
| K.notifications | `tests/contract/notifications.test.ts`: recipient access/preferences, timezone/day-boundary digest and idempotence, denied content removal; actual delivery is P.notifications. |
| W.auth / W.members | `tests/e2e/auth.spec.ts`, `tests/e2e/members.spec.ts`: login/denied/session loss and member operations; no production-only auth bypass shipped for tests. |
| W.setup / W.agents | `tests/e2e/setup.spec.ts`, `tests/e2e/assistants.spec.ts`: every owned setup/assistant state and resumed operations. Local tests clearly distinguish official local resources from cloud-only states. |
| W.home / W.compose / W.inbox | `tests/e2e/home.spec.ts`, `tests/e2e/compose.spec.ts`, `tests/e2e/inbox.spec.ts`: real surface outcomes and accessible statuses. |
| W.request / W.dependencies | `tests/e2e/request.spec.ts`, `tests/e2e/dependencies.spec.ts`: detail commands, stale confirmation, notes/results, cross-request dependency behavior. |
| W.realtime / W.errors | `tests/e2e/realtime.spec.ts`, `tests/e2e/errors.spec.ts`: two-client observed updates, disconnect/reconnect, draft/attachment preservation and safe resubmit. |
| W.spaces / W.filters | `tests/e2e/spaces.spec.ts`, `tests/e2e/filters.spec.ts`: no forbidden space/count leaks and consistent filtered views. |
| W.share / W.connections | `tests/e2e/sharing.spec.ts`, `tests/e2e/connections.spec.ts`: audience/permission states and meaningful provider status/failure navigation. |
| W.notifications / W.mobile | `tests/e2e/notifications.spec.ts`, `tests/e2e/mobile.spec.ts`: actual preference controls; five mobile actions plus high-impact confirmation and narrow viewport. |
| W.design | `tests/e2e/design.spec.ts`: state inventory in §4, screenshots and accessibility/keyboard assertions for the relevant phase. Screenshot approval is human review, not automatic baseline regeneration. Fixture-only rendering is supplemental visual evidence, not functional completion. |
| P.deploy / P.identity / P.setup | `tests/provider/deployment.test.ts`, `tests/provider/identity.test.ts` plus redacted browser walkthrough: actual project/team, sign-in claims/scopes, clean setup and no-terminal elapsed steps. |
| P.board / P.events / P.own-agent / P.approval | `tests/provider/board.test.ts`, `tests/provider/events.test.ts`, `tests/provider/approvals.test.ts` plus CLI/agent transcript: actual IDs/issuer, observer read-back, latency timestamps and handoff. |
| P.slack / P.buttons | `tests/provider/slack.test.ts` plus real Slack visual/action evidence: actor/workspace identity, unchanged status-message ID, denied actors, signed button/reaction behavior, note privacy. |
| P.hosted / P.pairing | `tests/provider/assistants.test.ts`: real scoped execution, repository boundary, denial outside selected space and revocation; record budget/resource cleanup. |
| P.grants / P.guests | `tests/provider/access.test.ts`: real owner grant, independent member/preview/guest outcomes, effective explanation and recovery. |
| P.integrations / P.notifications | `tests/provider/integrations.test.ts`, `tests/provider/notifications.test.ts`: real GitHub/Linear events/mappings and notification receipt IDs with private content redacted. |

Target examples after compilation:

- S1 adapter change: `node --test dist/tests/contract/board.test.js`; include `events.test.js`/`approvals.test.js` only when their called contracts are affected.
- S4 approval change: `node --test dist/tests/unit/command-policy.test.js dist/tests/contract/approvals.test.js`; gated browser run of `inbox.spec.ts request.spec.ts mobile.spec.ts`, plus `slack.test.js` when Slack is an implemented caller. A UI-only return change still requires tests of consumers asserting its output.
- S6 mapping/sync change: `node --test dist/tests/contract/sync.test.js`; gated `setup.spec.ts connections.spec.ts sharing.spec.ts`, and one authorized provider scratch-thread probe for the capability actually changed.
- S9 grant change: `node --test dist/tests/contract/grants.test.js dist/tests/contract/auth.test.js`; gated `sharing.spec.ts spaces.spec.ts members.spec.ts`, then independent-principal scratch-space proof where local grant support is insufficient.

### Full final-tree gate, not the default inner loop

After all final edits and independent whole-change review, the ledger explicitly requires the complete instantiated gates on that final tree:

1. `npm run typecheck && npm run lint`.
2. `npm run build` (gated if the web/compiler workload can exceed 2 GiB).
3. `npm run test:unit && npm run test:contract` on the resulting build, small isolated data sets and no unrelated repo-wide benchmark.
4. Gated `npm run test:e2e -- --workers=1`, including all implemented phase flows and W.design's 66 states; collect actual visual review, not only an exit code. Where a state requires an unavailable external platform, identify exactly which observation is blocked; local rendering does not close it.
5. Authorized targeted P checks for changed external boundaries plus the accumulated still-valid primary/live evidence for unchanged boundaries. Record exact package/environment/version and freshness; do not claim replayed fixtures are a fresh live run.
6. Phase milestones and every remaining unknown/blocker/decision reconciled in the coordinator's ledger. No open actionable Fix/Replan/Ask finding; final independent whole-change review converged; no weakened/dropped/superseded AC without its decision entry. Commit only attributed implementation and the coordinator's final ledger. No push implied.

A local full gate can be green while release remains externally blocked. Conversely, a walkthrough cannot replace build/typecheck/lint/tests. Keep raw check command, final-tree identity, result, timestamp, requirement sub-IDs, board IDs, provider version, observed IDs/latency and redacted artifact paths together. Suggested generated artifact location: ignored `artifacts/board-desk/<run-id>/`; coordinator links the evidence from the ledger. Do not add generated evidence containing credentials or private user text to Git.

### Resource and execution constraints for future implementers/verifiers

No browser or heavy execution was used for this plan. Before any future fan-out, inspect `free -m` and `~/.omp/bin/heavy-gate --status`. Every browser launch, Electron/emulator, or command expected above 2 GiB runs through `~/.omp/bin/heavy-gate [-n N] [-m 6G] -- <command>`; stop if isolation is unavailable. Shared machine limit is two slots; prefer one browser and `--workers=1`, reuse contexts/pages, close in `finally`. Example: `~/.omp/bin/heavy-gate -n 1 -m 6G -- npm run test:e2e -- tests/e2e/request.spec.ts --workers=1`.

Finite gated OMP bash calls require `async:true, timeout:0`; never wrap the gate in `timeout`, weaken limits, or invent another lock. Gate the actual browser/build command, not the whole agent session. Eval browser attachment is allowed only to an already-gated explicit `app.cdp_url`, or an existing user browser with `app.relay:true`, with `app` first; no implicit browser launch. Stop owned tabs/browsers/services after proof. Reserve dev-server ports before launch, bind `127.0.0.1`, use isolated scratch stores/teams/channels and delete only owned disposable resources. Do not run cloud destructive approval payloads to demonstrate a button: approve a harmless controlled test operation and verify binding/policy.

## 8. Rollback, migration, and failure handling

- **S0/S1:** pure-code rollback is a normal attributed revert. Pin SDK/CLI and normalized schema together. An SDK change requires adapter and caller-contract updates before deployment; never leave old/new compatibility shims silently interpreting different states.
- **Config schema:** version migrations; back up only necessary config securely; test against a tiny prior-version dataset. Prefer additive rollout while old deployment exists, then remove superseded fields/callers in the reviewed cutover. If backward compatibility is not supported, stop writes, migrate once and use a compatible rollback build; never boot older code against incompatible config.
- **Read model:** disposable and rebuildable from Board. Changing projector schema invalidates/rebuilds cache with an explicit source cursor; atomically replace the read view only after reconciliation. Preserve auth filtering throughout; no empty “all clear” page while rebuilding.
- **Task mutations:** deployed-code rollback does not undo real Board cancellation, publication, approval, or agent effects. Stop new writes/subscriptions and reconcile authoritative outcomes before resume. A failed request after unknown commit must be read back/deduplicated; blind resend is not rollback.
- **Approval record/unblock split:** recover using the original authoritative record/action binding; never create a second decision just because unblock failed. If the SDK lacks enough dedupe/concurrency guarantees, block unsafe release and review a supported receipt/outbox design instead of storing parallel task truth.
- **Mappings/status delivery:** retain old/new mapping revision and original external message identity through safe cutover; drain or suppress only owned pending deliveries. A redeploy fallback needs API authority and visible pending/failure state. Never replay old internal notes or duplicate an entire Slack history into a newly mapped channel.
- **Grants:** capture prechange effective rules, prove acting/recovery access before tightening and check after each step. On partial failure, preserve safe access and stop; do not blindly restore broad public grants. Never delete someone else's rules. Reversal of intentional self-removal needs another verified authorized principal.
- **Hosted/paired/guest access:** revoke credentials/codes/sessions and subscriptions on pause/removal/disconnect as appropriate; keep historical attribution. Stop owned runtime/sandbox work. Issued real grants/tokens require explicit revoke; deleting a UI row is not revocation.
- **External disclosure:** disconnect prevents future sync; it does not erase Slack/GitHub/Linear/email copies. Explain this before connecting and on disconnect; any destructive cleanup needs scope/authorization and independently observed provider results.

## 9. Risk register and review entry criteria

| Risk | Earliest evidence / mitigation | Release consequence |
| --- | --- | --- |
| Human identity confused with project/profile authority | X3, Q2, trusted issuer tests and server allowlist | No production read/write/approval claim until the human access boundary is explicit and enforced. |
| Agent treats denial/free text as approval | K.approval + P.approval alternate claimant, agreed record protocol | No approval completion claim from a UI record alone. A malicious agent with broad privileges is outside an unqualified safety guarantee; scoped runtime is separately tested. |
| Duplicate or stale write after retry/concurrent responses | X1 conditional/dedupe evidence; authoritative read-back and partial-state UI | No fabricated exactly-once guarantee. Unsupported safe recovery blocks that mutation, not the presentation core. |
| Board experimental API drift | Pin actual package and SDK types, small boundary, CLI+SDK contract tests | Re-review changed semantics/limits; prior evidence may be invalidated. |
| Project-wide privilege or stale cache leaks hidden spaces | X3/X8, denied direct requests/counts/streams/attachments; cache revocation tests | Cannot accept “private” because UI hid a card. |
| Shared quotas/watch limits break 5-second updates | X4, shared projection/event feed, narrow subscriptions, actual latency evidence | B-4 stays open; do not weaken it to best effort without decision. |
| Hosted-assistant promise actually needs unavailable runtime/model/repository access | X7, harmless actual execution and scope-denial proof | A-7/E-2/A-8 blocked precisely; don't ship pretend agents. |
| Slack identity/count/edit/mapping unsupported | X5/X6 technical probes before S6; source-specific candidate state | H/F/A items remain in scope; no reaction-count approval, made-up member count, or copied mock card. |
| Restricted creation requires later management privilege | §2 D-2/F-2 conflict, X8 | Resolve prerequisite/rephase explicitly before claiming phase 2 complete. |
| No real pilot/no baseline | X11, agreed privacy-conscious observation and milestone owner | Local gates don't satisfy business milestone; record waiting evidence, not invented adoption. |
| Unrendered prototype hides layout/accessibility problems | W.design + mobile/keyboard review per slice | Static source and screenshots alone do not prove operable controls. |

Independent plan reviewer entry checklist:

1. All 43 exact IDs have candidate sub-AC, a concrete slice, test path and required external evidence; all 66 boards have a design/requirement mapping. Check that no phase or non-goal is silently reduced.
2. Accept/reject the F/T classification, the conflict dispositions, the S0 normalized input contract and its intentionally partial coverage. S0 must remain useful without settling Q1–Q6 or assuming R1 findings.
3. Reconcile incoming R1 claims against X1–X11 with primary citations and limitations. Separate documented support from observed environment behavior; register blockers only where evidence establishes them.
4. Decide Q1/Q2 before production scaffold/writes, Q5 before approval/private-space implementation, Q3 before guests, Q4 before live pilot/hosted work, Q6 before persistent multi-step services. These are not implicitly decided by this plan.
5. Preserve the full and targeted gate distinction, actual visual proof, resource rules, final whole-change review, and rollback limits. Coordinator records accepted decisions in the ledger; this file remains an uncommitted proposal until they choose otherwise.

Plan verification scope: static source inspection and traceability only. No SDK installed, app implemented, browser launched, provider called, runtime test executed, or production permission changed in preparing this plan. Live/source capability verification is owned by the independent research and later authorized verification work, not inferred here.
