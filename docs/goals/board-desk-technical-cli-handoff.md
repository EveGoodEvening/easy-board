# C-6 — bounded technical CLI handoff

**Candidate delta plan against product `492bfd0` plus the current docs-only decisions; not implementation authorization or new runtime evidence.** Scope: the existing admitted C10 request-detail disclosure. No mutation route, CLI runner, credential/configuration flow, broader metadata grant, LC.files or N3 work.

## 1. Evidence changes the wording, not the authority

Sources: [C-4/C-6/B-1](board-desk-delivery-evidence.md#3-requirement-to-ac-to-slice-traceability), [P3-09 / I4b](board-desk-delivery-corrections.md), [D25/D26 and entry 365](board-desk.md), and the four [stock CLI contracts](../../tests/contract/cli-interop.test.ts).

| Existing stock `vb` proof | What may be claimed; what may not |
| --- | --- |
| Original Desk create → `read` → ordinary `reply` | Same root/channel and exact reply are independently read through Board and signed-in Desk. Not a reproduction of Desk's submitter, frozen attempt, privacy choice or lost-ACK recovery. |
| Owner-qualified ready intake → completion | `--from` selects the observed `task.owner`; it does not change the caller or confer rights. The fixture's empty queue makes the selected root unambiguous. Never recommend queue intake as a read or exact-request retry. |
| Owner changes prerequisites | `tasks needs` replaces the entire ordered set; cycle rejection and failed-predecessor waiting are observed. Not a Desk editor. A privacy-filtered prerequisite list is not a complete replacement operand list. |
| Owner reopens failed task | The **CLI-created, CLI-owned** root retains its ID, thread, task count and prior replies; Board and Desk observe ready, and the current failure panel disappears. The extra reply is posted **after** reopen. No Desk-origin retry, added-context-before-intake, forbidden/duplicate/uncertain retry, or hosted authorization proof. |

**Premise correction:** `agent-local.ts` still accurately says there is no verified **Desk retry equivalent**. A blanket inference that Board reopen has never been demonstrated is now wrong. Replace the ambiguous warning with operation-specific limits, not a claim that CLI reopen completes C-4. Local profile success does not prove owner isolation; [the SDK spike](board-desk-sdk-spike-evidence.md#executed-observations) explicitly found cross-profile mutations.

## 2. Small, useful disclosure

Keep default-closed native `details.agent-tech`, actual IDs/allowlisted labels, separate owner/task.by/root-author/claimant fields and the observed local source/time. Add two clearly separated sections:

1. **读取此请求** — preserve the existing `vb read` recipe with the admitted `reference.rootId` as its single quoted operand. This is the actual root message ID, never `thread`, a receipt/submission ID, a displayed example or a guessed hosted ID. Retain `only on a CLI connected to the same Board` and the statement that Desk has not established that external connection.
2. **失败任务：供 Board 所有者使用的外部命令** — only when that same admitted live root reports `task.state === 'failed'`, no claimant, and a nonempty safely displayable exact owner, show `vb tasks reopen` with that same quoted root operand. Identify the observed owner and say explicitly: this changes Board, **is not a Desk retry control**, and is usable only by an independently authorized CLI caller acting as that owner on that exact Board. Owner unknown, another state, unsupported mode or failed admission means no reopen recipe—not a disabled action or guessed substitute.

A technical read grant permits displaying this **conditional recipe**, not declaring the viewer eligible to execute it. There is no registered external CLI principal/connection proof. Do not show “you can retry,” synthesize `--as`, equate the Desk human/project/claimant with the owner, or advertise the documented-but-unproved manager alternative. If owner authority or Board binding cannot be established independently, stop.

Require a fresh read before any deliberate external change and another read afterward; do not concatenate read/write/read into an execute-all script. The page is an observation, not a lease on state. Say “read the actual outcome,” not “now ready,” “resumed” or “work started.” Uncertain/lost acknowledgement is **not permission to repeat reopen**; a later state read does not prove which attempt caused it or that an outstanding call cannot still land.

**Native affordance:** use labeled, read-only, soft-wrapping textareas inside the disclosure, outside all forms, for keyboard/touch selection with ordinary copy. Include the applicable same-Board/own-credential/owner/stop warnings as shell comments in the selectable recipe; no prose/label/body-derived command operands. Keep the read and owner-change recipes separate. Reuse existing textarea/focus styles and protected-shell history handling; no clipboard handler, terminal link, submit/run button or new script. Label the syntax POSIX-shell; no claim of PowerShell/cmd or hosted-ID portability.

Use only canonical positive safe-integer local IDs and fixed command words. HTML-escape all rendered text, including textarea content; reject command-comment owner text containing controls, line separators, bidi controls or malformed Unicode. Never copy task bodies, arbitrary labels, URLs, tokens, claim secrets or undisclosed references. A CLI read may disclose the whole thread and pending schedules, beyond this Desk panel: independently authorize the reader/recipient for that scope before use or forwarding, use their own existing credential, and do not transfer Desk's credential. The fixture's authenticated loopback CLI bridge is not a shipped transport; never emit its URL/token or point `vb` at the Desk listener.

## 3. Recorded operation dispositions

| Operation | This delta |
| --- | --- |
| Read | Actual-root recipe; pinned CLI consumer oracle below. |
| Failed-task reopen | Conditional exact-owner external recipe only. Preserve the explicit absence of Desk retry parity. |
| Dependency replace/remove | Proof acknowledged, command omitted: no admitted user-selected replacement exists here, and visible predecessors may be incomplete. No fabricated operands or unsolicited `--none`. C-8 editing remains open. |
| Desk create / ordinary reply | Same-Board interoperability acknowledged; no generated write/replay command. Recreating current text is a new operation, not B-1 recovery. Existing `检查原提交` remains the lost-ACK path; no new ID, CLI reply or reopen fallback. C-6's operation-specific parity for these writes remains unmet, not waived. |
| Claim/run/complete/fail/assign | Not detail actions; no queue/worker command palette. Intake proof establishes neither routing nor actual work. Preserve the separate own-agent guide. |
| Approval/denial/question answer/cancel/unblock | No equivalent demonstrated. Ordinary replies are not decisions; raw unblock is not approval. Preserve Q5, protected attribution/cutoff and action-policy requirements. |

## 4. Exact implementation ownership and privacy

- **`src/domain/agent-local.ts`**: `presentLocalTechnicalDetails` owns the delta, not `src/server/command-policy.ts`. Admit observed task state in its task input; derive the bounded reopen recipe from the same live-root check. Update the parity explanation only here. Keep `readHint`, the own-agent guide and presence output contracts unchanged.
- **`src/server/desk-html.ts`**: change only `technicalDetails` and any strictly necessary scoped style. Retain `detailPage`'s actual reason/result/history, ordinary reply form and CSP/lifecycle behavior.
- **No production route/read-model changes needed:** `desk-routes.ts::agentViews.liveRoot` already passes the winning `record.task`, whose `BoardTaskFacts` contains state/owner/claimant. `AgentRegistration.technical` is independently per viewer/space/root; the final session/publication/witness fence precedes derivation and rendering. Neither a general read nor a guide/list grant inherits it. Do not widen registration, perform a second fetch, derive authority from labels, or expose recipes on Home/error/denied pages.
- **Tests only:** `tests/unit/command-policy.test.ts`, `tests/contract/request-routes.test.ts`, `tests/contract/cli-interop.test.ts`, `tests/e2e/request.spec.ts`, and narrowly necessary in-process provisioning in `tests/support/desk-loopback.ts`. No HTTP fixture-control endpoint, new framework or alternate command builder.

## 5. Focused acceptance, prospective only

| File / selector | Required consumer oracle |
| --- | --- |
| `tests/unit/command-policy.test.ts` — existing `EV18.agent-local` / `U.commands` | Exact root and owner, failed-versus-every-other-state, missing owner/claim conflict, invalid ID/control/bidi inputs, source/revision/generation/version mismatch and foreign disclosure. Add actual task state to fixtures. Replace the old parity wording-only assertion with the operation/authority contract; retain inert-label and guide non-escalation cases. |
| `tests/contract/request-routes.test.ts` — existing `EV18.agent-local K.routes:` plus `C6.readback K.routes:` | Real failed root and signed cookie receive the scoped conditional recipe; real reopen then fresh GET removes it. Ordinary-only/guide-only/revoked viewers receive no technical payload anywhere in raw HTML/attributes. Preserve held-read withdrawal, supersession and exact-source tests; no Board writes on GET or disclosure expansion. |
| `tests/contract/cli-interop.test.ts` — all four `K.cli:` cases | Provision the exact technical grant through the existing private fixture publication. Extract the actual rendered recipe, check its fixed words/operand, and invoke the pinned package's real CLI via argv—not `eval` or shell execution of page content. Exercise the emitted plain read/reopen forms as well as independent JSON/SDK oracles. In the CLI-owned failed-root case, prove identical root/thread/owner, unchanged task count/replies and actual fresh signed-in status; after reopen the recipe disappears. Do not substitute the unrelated Desk-created root, reconstruct a second `board({backend})`, or accept exit 0 alone. |
| `tests/e2e/request.spec.ts` — existing `EV18.agent-local W.request:` / `D20 W.request:` plus `C6.readback W.request:` | Real keyboard expand/collapse, labeled readonly selection by native keys, correct selected bytes, 1440/390/320 wrapping and focus; no command submission or mutation. A fresh GET tracks the real state change. Expand and focus the new recipe before genuine persisted Back/Forward; while reauthorization is held, old content/controls stay hidden and unfocusable; revoked detail loses disclosure. Retain D20's lost-ACK same-ID reply recovery, unchanged held task and no duplicate write. |

After the final implementation edit: project `typecheck`, targeted lint and `build:core`; execute the named unit/route selectors, all four CLI consumers, and only the request browser selectors above. Require intended leaves to execute; no zero-match pass or full-suite substitution. Browser verification is one serial gated stage: check `free -m` and gate status, then `~/.omp/bin/heavy-gate -n 1 -m 6G -- node --test --test-concurrency=1 …`; finite gated Bash uses `async:true, timeout:0`, no wrapping timeout, owned browser closed in `finally`. No browser or command is run for this plan.

## 6. C-4 remains a separate, evidence-gated product cut

A local retry investigation is reachable now; do not call it blocked merely by Q5 or hosted deployment. **Full tracked C-4 is not established by current Board+Desk authority.** `access.ts::SpaceAction` has no retry entitlement; `LocalRequestPreparation` and its route transport support create/reply only; the decision policy evaluates decisions/cancellation, not retry. The tested CLI owner is not the signed-in Desk human or its project writer.

Before authorizing a separate C-4 implementation, require:

1. A reviewed Desk retry entitlement and current exact-writer owner/manage proof on a **Desk-created** failed root; independently denied caller tests, not profile names or client-visible owner equality. Retain D25 and I4b's provenance/recovery gates; do not extend a read/reply/approve grant to retry.
2. Real pinned outcomes for forbidden, unchanged duplicate, claimed/blocked/completed/canceled targets and lost response. Bundled CLI docs describe `unchanged`, but current K.cli does not exercise it. Check the task and prior record independently, not only a receipt or UI chip.
3. Both unchanged retry and **added context durably visible before possible successor intake**, including partial reply/reopen failure and unknown outcomes. The current reopen-then-reply test proves neither that ordering nor an immutable failure-attempt history; it explicitly clears current `task.reason`.
4. Evidence against a delayed/replayed retry of failure A affecting failure B after intervening reopen/claim/fail. The documented `tasks.reopen(id)` has no failure-version or idempotency argument. **[INFERENCE]** current reads alone cannot fence that race; test the pinned boundary before choosing a provider primitive or an explicitly accepted mediation design. Never resend automatically or resurrect old decision authority; if issuance/decisions become enabled, their protected cutoffs/handoff ordering also apply.

This disclosure can earn bounded C-6 local evidence after those focused checks; it cannot close C-4, B-1, all-operation C-6, hosted ownership or a pilot milestone. A separate local feasibility result must identify which remaining prerequisite is missing evidence versus a demonstrated provider limitation.
