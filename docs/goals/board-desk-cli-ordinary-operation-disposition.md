# C-6.c — first ordinary create/reply: bounded CLI reference and parity disposition

**Candidate plan for independent review against `121e709ca132e0b5befc36f3e0b0a0ea78c5d73c`; not implementation authorization, a new runtime result, or product acceptance.** This plan concerns genuinely new ordinary text tasks and supplemental replies. It does not transfer, recover or replay a Desk attempt. Only this document changes in the planning cut.

## 1. Recommendation and requirement retained

Ship one small, independently useful addition to the existing admitted C10 disclosure: **a static, pinned official-CLI syntax reference for a separately initiated new operation**, alongside the already shipped selected-request read context. The only newly selectable executable lines are `vb tasks create --help` and `vb reply --help`. Do not assemble a write command from the selected request, composer, author, labels, dependencies or an attempt.

This is useful without pretending that another caller is Desk: a developer can distinguish a new task from a plain post or existing-thread conversion, find the actual ordinary-reply command, and learn the explicit privacy/dependency operands before independently choosing any write. No credential, hosted connection or submission is required to read the reference or the CLI's help. An actual external write still requires independently current authorization and an already authorized client on the intended Board.

**Disposition:** a new CLI task/reply is supported same-Board interoperability; it is not an equivalent instance of the Desk operation. C-6.c's create and ordinary-reply equivalence remains unmet. This recommendation is an additive support surface, not a waiver, a replacement AC, or a claim that missing parity is only a hosted blocker.

Controlling sources:

- [Original PRD](../../research/fable-5.2-max/board-desk/prd.md): product principle 4, C-6, B-1, the project-writer architecture and its explicitly separate developer CLI path. The PRD does not restrict the developer exit to uncertain submissions.
- [P1 §3](board-desk-delivery-evidence.md#3-requirement-to-ac-to-slice-traceability): C-6.a–c requires real identifiers, pinned behavior and per-operation disposition; B-1.a/c retains selected operands and nonduplicating recovery.
- [P3](board-desk-delivery-corrections.md): P3-05 preserves ordinary replies, original text/privacy and attempt identity; P3-09 forbids invented equivalents; P3-18 and [D25](board-desk.md#d25) separate human, project writer, profile, root author, owner, task initiator and claimant.
- [Approved handoff §3](board-desk-technical-cli-handoff.md#3-recorded-operation-dispositions) already acknowledges create/reply interoperability and excludes generated write/replay commands. The proposed reference complies with that boundary; it does not replace the shipped read/reopen recipes or own-agent guide. D31/D33's independent-recipient/authority limits remain intact.

## 2. What the current evidence actually supplies

### Pinned package, not current web documentation

The [manifest](../../package.json) and installed `@vercel/board/package.json` pin **0.57.0**; `bin.vb` resolves to `dist/cli.mjs`. The following package-relative sources were inspected statically:

| Source | Relevant contract |
| --- | --- |
| `docs/04-reference/01-cli.md`, Configuration, Output, help, reply and tasks | `tasks create CHANNEL TEXT` creates a task; `tasks create ID` converts an existing thread. Repeated `--needs ID` selects prerequisites. `reply ID TEXT` posts a message. Both take `--no-sync` and `--idempotency-key`. `--help` is help, never the write. |
| `dist/commands-7FY_8p92.mjs`, `reply` and `tasks/create`; `dist/main-Du-mKQZn.mjs`, `runOnce`, reply handler and task-create handler | Installed command specs and dispatch agree. Help returns before command execution. Reply forwards text, optional key and explicit `noSync: true`; new-task create additionally forwards the supplied ordered needs. Without the flag neither handler supplies `noSync: true`. |
| `dist/client-B0DGOt7P.d.mts`, `PostOptions`, `ReplyOptions`, `TaskOptions`, `NewTaskOptions` | Text, `id`, `noSync`, target and needs are distinct operands. `ReplyOptions.after` is a newest-message condition, not an original-attempt or task-state guard. New task options also contain assignment/claim fields; those are not part of this cut. |
| `docs/01-board/03-identity.md`, Principals, profiles, and actors; `docs/04-reference/02-board.md`, post/reply/tasks | A profile is within a credential's principal, not an independent permission or the Desk project. Keys are handle/profile-bound and backend-specific; another profile's same key can be another post. |
| `docs/01-board/04-messages.md`, Idempotent writes; `docs/04-reference/02-board.md`, post | Do not infer complete-payload equality from the option name. The messages guide says different writes conflict; the handle reference says a retry can return the original despite changed text/labels. Desk independently compares the exact current receipt. No recovery guarantee is added by this plan. |
| `docs/02-sync/01-overview.md` and the handle reference | Root `noSync` prevents starting mirrored threads; reply `noSync` suppresses that reply. Neither is Board ACL, Desk audience isolation or a revocation of an external copy. |
| Installed CLI `main-Du-mKQZn.mjs::text` | A direct text argument is returned as given. Stdin/file text removes one final LF. For task create, `--file` instead selects a JSON **plan of tasks**, not a single plain-text body. A generic file/stdin export cannot promise byte-equivalent Desk text. |

### Existing real-local consumers

These are inspected test contracts and previously recorded evidence, not tests rerun for this plan:

- [`cli-interop.test.ts`](../../tests/contract/cli-interop.test.ts), **`K.cli: original Desk create → stock vb read and reply → exact Desk detail`**: a Desk prepare/send confirms its original root. Stock CLI reads that root and adds one ordinary reply. Independent SDK and signed-in Desk read the exact root/channel/thread and new reply. The reply actor is `local:fixture:cli`, not the Desk fixture's `board:client`. It is a new reply; no Desk reply attempt is adopted. This leaf does not assert the reply's privacy field or prove a live sync audience.
- The existing **owner changes dependencies** leaf first creates a new CLI task with two ordered `--needs` operands and reads that exact order through Board and Desk. Its later replacement/removal does not license deriving a replacement from a filtered panel. The **owner reopens** leaf first creates a CLI-owned root with `--no-sync` and posts ordinary replies; that is useful new-write evidence, separate from its later reopen proof. Do not duplicate those lifecycle scenarios.
- [`stock-board-cli.ts`](../../tests/support/stock-board-cli.ts) invokes the installed binary by argv through a private authenticated loopback bridge to the fixture's actual Board. Ambient credentials/configuration are excluded. This is a consumer oracle, **not** a product connection, credential or hosted authorization witness. Reuse the same Board instance; do not bind its `local()` backend to a second `board()`.
- [`requests.test.ts`](../../tests/contract/requests.test.ts), the original **local create recovers a real lost acknowledgment**, **ordinary reply retains its draft and private choice**, **ambiguous send without a correlated object**, **changed provider receipt**, **registered actor mentions are frozen**, and **LC.create command seam freezes ordered needs** leaves: the original attempt binds the human/session, SDK actor/principal/profile, exact target, frozen text/privacy/ordered needs and one submission ID. Similar content, another preparation owner, altered input or a mismatching receipt cannot substitute.
- [`compose.spec.ts`](../../tests/e2e/compose.spec.ts), **`LC1/LC10 W.compose: filtered Home, ordered cross-space prerequisites, lost ACK and same-ID readback`**, and [`request.spec.ts`](../../tests/e2e/request.spec.ts), **`D20 W.request: lost ACK on a held task, explicit same-ID check finds the second forward window`**, retain the original draft/privacy and reconcile that ID without another create/reply or a task release.

## 3. Operation-by-operation equivalence limits

| Dimension | Genuinely NEW task through CLI | Genuinely NEW ordinary CLI reply | Why C10 cannot emit an equivalent Desk operation |
| --- | --- | --- | --- |
| Target | Independently chosen canonical channel plus new text. Creates a new root owned by the CLI actor. | Independently verified root message ID plus new text. The existing task owner does not become the reply author. | C10 admits a current root/space observation, not a new creation intent. A thread ID, receipt/submission ID or sample is not the root-message operand. A new task is not a clone/reopen of this root. Replying to a non-root also changes `replyTo`, unlike Desk's ordinary root reply. |
| Writer and human | The CLI's actual credential/profile writes and owns it; not necessarily Desk's project. | The CLI's actual credential/profile authors the new reply. | D25 requires project-attributed Desk writes and separately protected human attribution. C10 has no external-principal binding and no new action-bound human record. `--as`, displayed author/owner, labels or the logged-in viewer cannot supply either. Giving out Desk's credential is not an acceptable remedy. |
| New body | The operator supplies a new, deliberate plain-text operand. | The operator supplies a new, deliberate supplemental message. | The latest Board body is history, not a new intent or the private draft. Desk's frozen mention resolution and data-block exclusions are not reconstructed by retyping text. CLI's stdin/file final-LF handling is another non-equivalence. Do not interpolate page text into a shell command. |
| Privacy | Explicit `--no-sync` is the conservative syntax; on the root it concerns thread mirroring. | Explicit `--no-sync` concerns this reply; it does not change the root's privacy. | C10's presenter does not receive an original/new `noSync` choice. Omission is not Desk's default `true`. Root privacy does not prove a reply carried the flag. Local stored fields do not prove actual Slack delivery/suppression. |
| Dependencies | Every intended prerequisite must be independently authorized and supplied, in order; consciously choosing none is a new choice. | No prerequisite-changing operand belongs in an ordinary reply. | Detail's dependency section explicitly shows only readable/admitted rows; an empty list is not proof of no dependencies. C10 has neither the new composer's complete selection nor a completeness witness. Never silently omit needs, synthesize `--none` or generate `tasks needs`. |
| Visibility and rights | The independent CLI caller must currently be allowed to create on the exact Board/channel; each referenced prerequisite must be readable. | The independent CLI caller needs current read/post access to the exact thread channel. | Desk admission, C10's technical grant and a matching Board name are not CLI write authority or complete-thread reader authorization. `noSync` is not private-to-Desk. No assumed new-channel creation, different Board, token, login or grant-repair fallback. |
| Original attempt / key | A manual new operation has its own identity; it is not a continuation of Desk's prepared/create attempt. | A manual new reply is another message even if its text resembles an old reply. | C10 exposes neither an original frozen intent nor the original SDK handle/key binding or process-owned dispatch reservation. Both CLIs support keys; that does **not** make root ID, a new key or an externally reused submission ID valid recovery. Keep `检查原提交` unchanged. |

**Narrow conclusion:** same-Board first-write interoperability is real, not blocked on Q5. The missing equivalence inputs are specific: an admitted new intent and complete operands, current external writer/authority bound to the Desk writer, protected human attribution, and—only for recovery—the original attempt/key/owner and frozen payload. A technical read grant cannot synthesize these. [INFERENCE] a future exact transfer would require a separately reviewed pre-send ownership/authority protocol; adding a copy button or first reading the root does not establish one. No such protocol is proposed here.

## 4. One bounded user-visible deliverable

### Placement and content

Add **one static section** inside the existing default-closed `details.agent-tech`, after the existing read context and separate from the failed-owner reopen recipe:

**“另行新建或补充：官方 CLI 语法参考（0.57.0）”**

Visible explanation, in substance:

> 这里只说明如何另行发起一条新的文本请求或普通补充，不是此页操作的等价命令。Desk 不导出草稿，也不把已准备、已发送或结果不确定的提交交给 CLI。原提交仍使用原页面的“检查原提交”，不要换一种方式重发。
>
> 真正写入前，必须独立确认 CLI 的同一 Board、当前凭据/署名、目标和完整权限，并独立准备这次新的文本、隐私选择和全部前置请求；无法确认就停止。外部写入署名属于该 CLI 调用者，不会成为 Desk 项目代写或受保护的人类归因。

Provide one labeled readonly, soft-wrapping textarea, outside all forms, provisionally `technical-ordinary-help`, containing only fixed comments and these fixed lines:

```sh
# 0.57.0 官方 CLI 的静态帮助；这两行不会发送请求或回复。
# 不是 Desk 提交的转移、重试或恢复命令；不要删除 --help 后当作本次提交使用。
vb tasks create --help
vb reply --help
```

Below it, use a small semantic definition list, not executable placeholder recipes:

| Operation / syntax fragment | Required explanation |
| --- | --- |
| New task: `tasks create` | Takes a canonical **channel** and one new text operand. An existing message ID means conversion, not a new task. `--file` means a multi-task JSON plan, not the text-file analogue of reply. |
| Ordinary supplement: `reply` | Takes the independently checked **root message ID** and one new text operand. Not approval, a question-answer action, cancellation, release or retry. |
| `--no-sync` | Explicit conservative choice. Root versus reply scope as above; omitting it may permit configured external sync. It does not narrow Board readers. Do not call it a visibility guarantee. |
| `--needs` | Repeat only for the complete independently selected ordered prerequisite list for the **new** task. Do not copy this page's filtered list as a complete command. |

No full write-command line with placeholders, dynamic operands or draft text. The user learns official syntax from the pinned reference/help, not a fake runnable export. Fixed help remains useful when no independent write authority exists; absence of that authority means **stop before writing**, not ask Desk for a token.

### Admission, privacy and attempt separation

- Render only with the existing successful exact-root C10 admission (`reference`/`readHint`); no new route, grant, action or extra Board fetch. Preserve final original-cookie/publication/witness checks and protected-shell history concealment.
- Reuse the already displayed root/space/source/time and original read recipe; do not print a second read recipe or a second owner/agent guide. Do not add this material to Home, create/reply forms, notices, receipt JSON, error/retry controls or the own-agent guide.
- This is a **separate manual reference**, not a form handoff. Do not inspect composer DOM/state, bind to `prepare`, attach any `submissionId`, offer “continue in CLI”, or reveal/clear private draft text. Its contents are constant before and after any form attempt. No generated key, `--as`, `--from`, `--url`, environment assignment, secret, connection instructions, terminal link, clipboard script or run/send control.
- Existing observed owner/author/label fields remain separately escaped facts. None enters the new help textarea, comments, attributes or grammar. No title, mention/identity, body, URL, prerequisite ID or private draft can alter the selectable lines. No new authority is inferred from the observed task state.
- An operator's deliberately different CLI write is not guaranteed to be nonduplicating relative to another client. If they are trying to send the **same** prepared/submitted/uncertain work, the reference is not a supported path. Keep the original UI and recovery evidence intact; no new-ID escape hatch and no “read not found, therefore send again”.

## 5. Affected outputs and implementation boundary

| Output / file | Proposed change or retained boundary |
| --- | --- |
| `src/server/desk-html.ts::technicalDetails` | Sole production output change: the static reference, two literal help lines and semantic syntax explanations. Reuse native disclosure, textarea/focus/wrapping styles and existing lifecycle; no new script. Keep read/reopen recipes and current parity warning intact. |
| `src/domain/agent-local.ts::presentLocalTechnicalDetails` | No new field or input. Keep current exact-root/local/source/revision/generation/version checks and independently scoped disclosure. Do not widen it to body, draft, `needs`, privacy or attempt data. |
| `src/server/desk-routes.ts::agentViews`, `detailPage`, command routes and `src/server/board/local-requests.ts::LocalRequestPreparation` | No protocol or authority change; no new route, registration, writer, receipt or reconciliation behavior. |
| `tests/contract/cli-interop.test.ts` | Add one focused `C6.text K.cli: static help and independently new plain task/reply are not a Desk attempt` consumer. Extend existing C10 raw-output negatives to include its new marker. Retain all four existing stock CLI contracts rather than duplicate read/reopen/intake/dependency journeys. |
| `tests/contract/request-routes.test.ts` | Extend existing exact-purpose, adjacent-root and held-revocation consumer assertions for the new section. No HTTP fixture-control endpoint. |
| `tests/e2e/request.spec.ts` | Extend existing keyboard C10 and persisted-history cases to the help control. Extend the existing D20 original-attempt case with privately granted C10 to prove static help does not export/alter that uncertain draft or trigger a second submission. Replace incidental textarea-count/tab-count assumptions with assertions about the named controls and actual native focus path. |
| `tests/support/stock-board-cli.ts`, `tests/support/desk-loopback.ts` | Reuse installed-binary argv invocation and existing private `grantReaderTechnical`; no new transport, credential/fixture endpoint or command builder. No changes expected. |
| `tests/unit/command-policy.test.ts`, `tests/contract/requests.test.ts`, `tests/e2e/compose.spec.ts` | Original contracts are regression controls, not new product outputs. No expected assertion edits: this plan changes neither presenter return shape nor create/reply behavior. |

## 6. Exact prospective acceptance

All criteria below are future gates, not results from this planning pass.

### Positive

1. **P1 — Useful admitted surface.** An exact-root C10 grant returns the default-closed reference under that root's existing read context. The help control selects exactly the fixed comments and the two `--help` lines above. Creating and replying are separately explained; project/CLI writer distinction, explicit privacy scope, complete needs and original-attempt exclusion are visible. Read and conditional reopen controls retain their existing bytes and behavior.
2. **P2 — Actual pinned consumer.** Extract the two help lines from real signed-in rendered HTML, require exactly the allowlisted argv tuples, and invoke the installed stock CLI by `execFile` argv, never `eval`, a shell or parsed page bodies. Both exit successfully with the matching command's usage; independent before/after Board task/message observations and write accounting are unchanged. Do not snapshot all upstream help wording.
3. **P3 — New operations, not a replay.** In the same private local harness, independently supply fresh test-owned plain text and complete operands: one new CLI task with explicit `--no-sync`, no assignment/claim, and an explicitly complete ordered prerequisite choice; then one new ordinary CLI reply with explicit `--no-sync` to the separately selected Desk-created root. Each operation is deliberately sent once, by argv, with no Desk submission key and no text copied from the page. Independently read exact IDs, channel, root/thread/replyTo, text, `noSync`, full author tuple and task owner/needs/state through the actual SDK; signed-in Desk renders the new root/reply on the correct targets. Compare the new task's identity with the original Desk root, not just a task count; the reply changes no task owner, needs or hold/state. Assert actual CLI author differs from the Desk fixture writer. No claim of hosted rights or live external suppression.
4. **P4 — Native use and lifecycle.** Extend `EV18.agent-local W.request: keyboard C10 disclosure reads exact facts without changing work history`: keyboard open/select/collapse/reopen, exact selected help bytes, visible focus, and 1440/390/320 wrapping. Viewing/selecting makes no command request or Board write. In `expanded C10 is cloaked through trusted persisted history and held optional revocation`, focus the help control as well as retaining the existing reopen coverage; genuine Back/Forward keeps all old controls hidden/unfocusable until a fresh authorized document arrives.
5. **P5 — Original-attempt control.** In the existing D20 lost-ACK reply leaf, grant C10 privately on the same root. Before send, after the real lost ACK and after explicit original-ID reconciliation, selecting help leaves the form node, exact draft, `noSync` checkbox and original `submissionId` unchanged. Preserve the existing exact `prepare → send → reconcile` sequence, one real reply, paginated original receipt, unchanged hold and no optimistic timeline. The existing LC1/LC10 create leaf must retain its ordered cross-space needs, false privacy choice and one original create through lost ACK.

### Negative

1. **N1 — Grant boundaries.** Ordinary detail, guide-only/list-only viewers, the same signed viewer on an adjacent ungranted root, wrong source/revision/space, deleted targets, revoked sessions and held optional withdrawal get no new section/control/help bytes in raw HTML or attributes. Retain exact opaque/error semantics: lost exact grant is not silently reduced inside the held request; subsequent authorized ordinary detail may be reduced. Do not make every stale observation a 404.
2. **N2 — No command injection or export.** Use inert test canaries with quotes, line breaks, markup, bidi/control characters and shell-looking text in already permitted facts. They remain escaped facts where authorized, never operands/comments in the new help bytes. Undisclosed fields remain absent everywhere. An unsent or uncertain private draft, noSync choice, hidden prerequisite, session, credential and submission ID never appears in the new section. Keep assertions scoped to that section when the same fact is legitimately shown elsewhere.
3. **N3 — No invented completeness/privacy.** A root whose dependency panel is partial or empty receives the same static help, not a synthesized empty/replacement list. A public-root/private-reply case does not change the root privacy or claim whole-thread privacy. Neither a stored flag nor the local bridge is evidence of a real external audience or current external caller rights.
4. **N4 — No task/authority escalation.** No newly emitted post/create/reply write recipe, approval/answer/unblock/cancel/claim/run/assign action, owner impersonation, provider change or recipient-contact instruction. The only new executable lines terminate in `--help`. Preserve the shipped conditional reopen, not a new one. No selection, expansion, help lookup or fresh GET mutates Board or grants access.
5. **N5 — No recovery substitution.** Prepared, submitted, busy, uncertain, stopped, denied or confirmed Desk operations acquire no CLI-transfer action, new ID, altered payload, receipt adoption or resend. Similar text/current state is not an attempt oracle. An unavailable external credential/Board binding yields no default connection, secret request or alternate writer. Preserve the existing ambiguity, changed-receipt, frozen-mentions and scope/actor/target/payload recovery tests.

### Focused implementation gate

After the final implementation edit, use the project's `typecheck`, targeted lint and `build:core`; then only the affected C10 unit/route selectors, all four existing `K.cli:` consumers plus the new `C6.text K.cli:` leaf, and the original text-attempt controls named in §2. Browser scope is the two named C10 leaves, the extended D20 leaf and the LC1/LC10 create control; no unrelated browser suite, N3 diagnostic or LC.files work. Require nonzero intended leaves and report each observed result; a source check or literal string assertion is not the CLI/browser oracle.

Browser verification must be serial and gated: first `free -m` and `~/.omp/bin/heavy-gate --status`, then `~/.omp/bin/heavy-gate -n 1 -m 6G -- ...` with one worker/browser and `finally` cleanup. Finite gated Bash calls use `async:true, timeout:0`, never a wrapping timeout; no uncapped fallback. Native attachment, if needed, uses only an explicit already-gated CDP browser or existing user-owned relay. No public listener, credentials, outside service, deployment or subdelegation is part of this cut.

## 7. Review decision and residual product obligation

Recommend accepting the single static reference for implementation review, while recording **create: no Desk-equivalent write generated; ordinary reply: no Desk-equivalent write generated**. Evidence supports manual new operations, not equivalence of actor, attribution, privacy/complete operands or attempt. The original C-6.a–c and B-1/C-1/S-1 obligations remain tracked; a helpful reference cannot close them or a phase milestone.

If the reviewer rejects reference-only support as insufficient, retain the existing read/reopen surface and this explicit gap; do not invent a write command or silently suppress the AC. The next decision would need to specify which exact semantics an independently initiated CLI operation may differ on, or authorize a separately evidenced first-send transfer design. Local stock CLI operand/readback evidence is reachable without hosted access; real actor/authority equivalence and protected human attribution are different missing prerequisites, not results of the fixture.

**Planning verification:** static inspection of the original PRD, P1/corrections, ledger decisions, shipped C10/read/reopen consumers, original-attempt contracts and installed 0.57.0 docs/types/CLI only. No CLI execution, tests, browser, provider access, credential operation or state mutation was performed. Language-server navigation was unavailable (`typescript-language-server`/ESLint language server absent); source inspection supplied the references. No code changed.
