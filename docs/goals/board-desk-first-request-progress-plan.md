# Follow the request just created — A-8 local progress plan

**Proposed, ready for independent plan review; not implementation approval or acceptance evidence.** Basis: product `492bfd0` and its later documentation in the designated delivery checkout. This document owns only the narrow customer-facing A-8 proposal. The [ledger](board-desk.md), [A-8 account](board-desk-resume-phase2-account.md#a-8--first-request-progress), [delivery A-8/A11/A12](board-desk-delivery-evidence.md#3-requirement-to-ac-to-slice-traceability) and [P3-02/EV02.journey](board-desk-delivery-corrections.md) control. D25, D22, D23, Q5 and D24 remain intact; the later D27 does not authorize release or provider work.

## 1. Decision: use confirmation → ordinary request detail

Give a member one useful path: create through the existing Home form, follow its confirmed exact request link, then read that request's separately evidenced creation, current claim and completion facts in its existing detail. Offer an explicit fresh read and the existing return to its Space. Actual work stays unconfirmed unless a separately reviewed source proves it; none exists in this cut.

Do **not** introduce a first-request wizard, a progress URL, a “first request” badge, a sticky onboarding completion flag, a background collector or another task store. This path works for any request. The confirmation identifies the particular submission within the existing local owner lifetime; it does not establish that it was the person's or team's first submission, nor protected human authorship.

| Choice | Reason / rejected alternative | Trigger to reconsider |
| --- | --- | --- |
| Reuse actual confirmation and detail | Both already read and write the real local Board. A separate setup page would duplicate navigation, admission and result presentation. | A reviewed full onboarding journey with authoritative original-attempt association and real claim/work evidence. |
| Read on entry, reload and explicit refresh | Existing detail/Space GETs provide observable current reads. No assumed subscription, automatic progress, timeout-to-success or ≤5-second promise. | Separately proved deployed reconciliation and freshness contract, not a UI timer. |
| Show independent facts, not a cumulative stepper | Completion can be observed after the claim has disappeared and without any work evidence. An all-green sequence would invent missing history. | A supported, authorized source for each additional historical/current fact. |
| Leave `presentFirstRequest` and its tests unchanged | That pure presenter needs a server-bound submission and separately admitted acquisition/revision/run facts; detail has no durable submission binding, verified-first history or work supplier. Manufacturing those fields from a URL or a timestamp would weaken the seam. | A reviewed real supplier of those exact facts, with recovery and authority guarantees. |

This is **partial local A-8 support**, not EV02.journey, full A11/A12, A-5/A-7 or phase-two/milestone completion. P3-02 still requires the wizard's normal Home transition to wait for actual first claim. Ordinary existing Home/Space navigation here is not that transition; returning while queued earns no wizard credit. Back/skip/retry/error/reload and the full no-terminal journey remain obligations, not replaced by this cut.

## 2. Actual starting points and evidence ceiling

| Source | What exists | Limit relevant to this plan |
| --- | --- | --- |
| [`local-requests.ts`](../../src/server/board/local-requests.ts), `LocalRequestPreparation.#admit`, `matches`, `confirmation` | Exact original `posted(submissionId)` plus bound detail read; verifies source-owned frozen payload, root/thread, space, writer, privacy and ordered prerequisites before confirmation. | Process-scoped receipt recovery, not a durable attribution record or a general live progress read. |
| [`desk-html.ts`](../../src/server/desk-html.ts), `commandScript` | Validates the complete command envelope. Only confirmed creation sets the readback link to the granted create path plus returned root ID. Copy is `已确认创建请求。` and `读取已创建的请求`. | Page-lifetime command state is retired on departure; no browser/restart recovery store. |
| [`desk-routes.ts`](../../src/server/desk-routes.ts), `appendRequests` and detail publication | Source/space-bound ready batches feed existing detail, Home and Space. Detail rechecks the original session, publication, witnesses and applicable settings before serialization. | Not a new hosted reader or an atomic Board snapshot. |
| [`local-reader.ts`](../../src/server/board/local-reader.ts), `taskFacts`; [`read-model.ts`](../../src/server/board/read-model.ts), `projectBoardSpace` | Winning root supplies task state, actual owner/actor, claimant, settlement text, reason and prerequisites. Ordinary replies start as replies. | The normalized task facts do **not** retain a claim epoch/run, lease-expiry deadline, verified first claim or work event. Settlement text is not a result-message identity. |
| [`request-view.ts`](../../src/domain/request-view.ts), `presentRequest`; `detailPage` | Existing state chip, pinned result/settlement section, failure/hold sections, ordered timeline, collapsed work notes and authorized ordinary reply. | `progress` presentation metadata or a note's prose does not establish independently verified work. |
| [`setup.ts`](../../src/domain/setup.ts), `presentFirstRequest`; [`setup.test.ts`](../../tests/unit/setup.test.ts) | Pure exact-submission/source/read/run discrimination, including a supplied `verified-first` claim. Current code consumers are unit tests, not the real create/detail route. | No collector, historical proof, completion projection or durable resume. Do not wire it with invented submission IDs or synthetic run IDs. |
| [Independent CLI intake](board-desk-unassigned-cli-intake-evidence.md) and [`cli-interop.test.ts`](../../tests/contract/cli-interop.test.ts) | Signed-cookie Desk create → stock `vb` owner-qualified ready claim → independent SDK read → signed-in detail → stock completion → exact result panel. | Real local claim and settlement, **not** execution of work, hosted rights, selected-assistant routing or D18 settlement/disposal proof. |

The existing CLI result is deliberately a settlement string. Calling it work, a checked artifact or an assistant-produced solution would exceed the evidence. The first chronological reply, an arbitrary `progress` label, `noSync`, presence, a profile/byline and the viewer's identity are not alternate suppliers.

## 3. Customer journey and canonical addresses

All addresses are same-origin and scoped to the installed Desk's current Board binding. Encode the entire canonical space ID as one segment; never use its editable display name or split it into route segments.

| Action | Canonical address / behavior |
| --- | --- |
| Create | Existing Home `/` (including its existing filtered variants); existing `POST /spaces/${encodeURIComponent(spaceId)}/requests` prepare/send/reconcile protocol. No new endpoint or payload. |
| Follow confirmed creation | `GET /spaces/${encodeURIComponent(spaceId)}/requests/${rootId}` from the admitted confirmation, not from title, task order, sample text or last-visible card. |
| Refresh progress | A `data-read` anchor to that same request URL, labelled `重新读取进展`. It performs a fresh authorized GET; never resends the create or replies. |
| Return to the request's Space | Existing `GET /spaces/${encodeURIComponent(spaceId)}` and existing `返回<空间显示名>` link. The same root's card links back to the same detail. |
| Own-agent technical path | Preserve the separately granted `${requestUrl}/connect-agent` and existing collapsed `技术详情`; not a required step for ordinary members. |

For example, space `work/questions`, root `43`: `/spaces/work%2Fquestions/requests/43` and `/spaces/work%2Fquestions`. These are syntax examples, not a claim that that fixture root exists in a running installation. No `?first=1`, submission ID, actor, credential, lease secret or “completed setup” bit goes into the URL.

### Confirmation

Keep `已确认创建请求。` and the existing `读取已创建的请求` link; do not break the already exercised confirmation/readback path just to rename it. Add short supporting copy in the confirmed presentation: **`打开这条请求，查看接单状态和结果。`** No redirect, countdown or forced wait. The user deliberately follows the confirmed link, including when the request is queued.

Uncertain, busy, contradicted or stopped submissions keep their existing original-attempt controls and copy. No progress link appears until confirmation. `检查原提交` remains a read/reconciliation of that original attempt, not another send. A missing acknowledgement cannot select a same-title request or promote a sample into the original submission.

### Detail

Add one compact **`请求进展`** section after the title/status and before the substantive record. Use labelled facts, not a percentage, stopwatch, animation, four checked steps or predicted waiting time. Its explanation is **`以下是本次读取的记录，不会自动更新。`** Then `重新读取进展`. Existing task status, result, failure/hold reason, prerequisites, work record, ordinary reply and technical disclosure remain intact; do not duplicate the full result text in this section.

A fresh GET replaces the entire observation. The page may show a later fact without intermediate ones; it must not invent the transitions it missed. The existing `进行中` chip remains the Board `claimed` translation, not a promise that execution has begun. The progress section makes that distinction explicit.

## 4. Separate facts, exact copy and ownership

All positive facts below require an admitted, currently publishable detail for the same source, canonical space and live root. “Current” means **reported by this read**, not a guarantee that the task remains unchanged while the member leaves the tab open.

| Fact | Positive evidence / source owner | Member-facing presentation and negative cases |
| --- | --- | --- |
| Creation / existence | Existing command owner proves the exact creation at confirmation. On detail, Board's winning live task-root record proves that this resource exists. | **`已创建 · 本次已从 Board 读到这条请求。`** The detail claim is existence, not “you created it”, “created by Desk”, “your first” or a reconstructed submission receipt. A deleted/missing/inaccessible root has no positive panel. |
| Current claim | Same root's normalized `state === 'claimed'` **and** a nonblank actual claimant from that same winning record. Board owns this fact. | **`本次读取：已接单。接单不等于已开始工作。`** An admitted assistant display name can accompany it; without one, keep the existing `已接单，助手名称未确认` distinction. Do not use owner, `task.by`, assignment, presence or replies as the claimant. |
| No current claim / inconsistent observation | The root is readable but the positive current-claim condition is absent. | `waiting`: **`排队中；尚未观察到当前接单。`** `ready`: **`待接单。`** For a non-claimed state with no claimant: **`本次读取没有当前接单者。`** A claimed state without a nonblank claimant, or a claimant attached only to a non-claimed state: **`当前接单情况未确认。`** Neither is a historical “never claimed”. Do not repair contradictory facts locally. |
| Actual work | Requires a separately reviewed supplier proving a real work event for this installation/Board/space/root and the specific claim/run, source version and current validity. No such supplier is activated here. | **`工作进展未确认。`** Supporting copy: **`回复保留在工作记录中；有回复不代表已核验实际工作。`** Current claim, arbitrary replies, declared reply roles, completion and elapsed time never turn this positive. Do not add an inert work API or test-only production fallback. |
| Completion | Board's current winning task state is `completed`. Display its actual result through the existing result section; absent text stays absent. | **`Board 已记录完成；结果见下方。`** It can coexist with “no current claimant” and “work unconfirmed”. This reports settlement, not correctness or execution verification. Existing empty result copy remains `没有记录结果说明。` |
| Other current outcomes | Same root's actual task state and applicable reason. | Before completion: **`尚未记录完成。`** Failed: **`没做成；原因见下方。`** Canceled: **`已取消。`** Blocked: **`等待处理；原因见下方。`** Unknown state: **`状态未确认。`** Preserve the existing state chip/sections. No retry, unblock, approval or cancel control is added. |

### Historical versus current; expiry and unavailable reads

- A claim observed on a previous page is **not** a permanent completed milestone. After completion, release or requeue, render the new current claim fact. Do not retain a green “claimed” tick in browser state. No verified-first claim is available from the ordinary detail projection.
- Keep existing authorized chronological messages/work notes, including earlier attempts. Their record text is history, not proof of the current claimant or of executed work. A stock actor's reopen can return the same root to ready while the record remains; do not reset the thread or keep a completed banner.
- Missing claim/run identity cannot be replaced by a root version, event cursor, actor ID or local counter. In particular, a reclaim by the same actor would still need independently bound new-run evidence before any current-work claim.
- No claim lease deadline or observation TTL is supplied by the current normalized reader. Therefore this cut has **no invented lease countdown or `接单已过期` diagnosis**. A later admitted Board state governs; an aged open page is explicitly only its last read. If a future work supplier supplies an expired fact, it must be shown as expired/history-only, never current, under its own reviewed contract.
- Stale/rebuilding/conflicting/unavailable acquisition does not publish a cached positive panel. Reuse current opaque error pages: `暂时无法确认最新内容`, `暂时无法读取`, or `Board 让我们稍等一下`, with their existing safe read retry. Do not call an outage “still working” or an unknown result “failed”.
- Expired session/eligibility, removed roster/audience, denied Board rights and a missing/deleted/wrong-space root retain the current non-disclosing response: `找不到这个页面` / `页面可能已不存在，也可能未分享给你。` Do not reveal which cause applies, a request title, its progress, a claimant or cached result. The normal entry/account routes remain the place to resolve access.

## 5. Binding, reload and implementation boundary

### One source of task truth

Use the existing `projectBoardSpace` row from the admitted detail batch. The route already compares `batch.source` with the registered source, checks the exact space/root, handles deletion/uncertainty and fences publication with current session/policy/read witnesses. Derive the new section inside that same synchronous publication boundary. No supplemental Board read after the final fence, no joins by text, and no separately mutable progress state.

The only extra fact needed beyond `RequestDetailView` is whether the **actual** claimant satisfies the current-claim condition. Carry the minimum scalar classification from `appendRequests` to `detailPage`; do not use the current `claimed: claimant !== null` boolean alone, nor an optional assistant name, to establish that condition. Keep existing generic assistant/history behavior separate. State, settlement and reason continue to come from the already-read winning root. No SDK/reducer/run/expiry fields need inventing for this local cut.

D25 applies on every GET and again before publication: verified session, independently supplied current team eligibility, Desk roster, exact space audience and Board rights. A local fixture can test withdrawal of supplied eligibility; it cannot prove a real directory. The Board writer/owner and claimant are separate from human attribution. Preserve restricted technical disclosures rather than exposing raw actor/owner data to make the new section look authoritative.

### Reload is a fresh read, not durable submission recovery

Once the confirmed URL is known, reloading/bookmarking it in the **same still-bound local Board/installation** re-reads that exact canonical root and can show new Board facts without the original page's JavaScript. Test this, including after completion. No browser history state, session storage or server progress row is needed.

The URL does not encode a Board identity. It is not proof of the original submission after backend replacement, installation rebinding, loss of the local command owner or server restart. Existing source/publication retirement must reject in-flight old observations and old command results; do not transfer a receipt or banner to a replacement source with coincidentally equal IDs. Cold navigation to a legitimately reconfigured installation is an ordinary read of its current resource, **not** a claim that it recovered the old creation. Cross-rebind/restart original-attempt recovery remains outside this cut and needs its own authoritative binding/restore proof.

If the page is lost before a confirmed root link is obtained, do not discover “the original” by title/order or replay its create. Existing correlation-window recovery is the only local recovery claim. The full A-8.b durable original-attempt obligation remains open; D22/D23's journal design is not an installed recovery service.

### Proposed implementation ownership after review

- **`src/server/desk-html.ts`:** confirmation helper copy, the compact fact section and same-detail refresh link. Reuse current protected shell, `data-read` navigation and escaping. Preserve the two editable samples, genuine empty/draft-only Home, real composer, ordinary reply, result/history and collapsed technical flow. No new timer, automatic read loop or global first-request state.
- **`src/server/desk-routes.ts`:** minimum same-row claim classification passed into the existing detail renderer after its existing fences. No new route, command or authority source; Space/Home keep the same canonical projection and card identity.
- **Tests:** existing request routes, CLI interop, compose/request and protected-history files as below; only necessary fixture support for those tests. No app changes to `setup.ts`, scenario provisioning, the Board adapter, dependencies, configuration persistence, the journal, LC.files or N3.
- **Verification ownership:** implementer supplies focused test/visual evidence; an independent reviewer checks exact bindings, unknown-state copy and evidence ceilings; the coordinator alone changes ledger status/AC accounting. This document does not authorize those mutations.

## 6. Required local round trip and named tests

The main proof is a real interaction, not another isolated presenter test. Reuse the pinned stock-CLI harness and original signed-cookie create seam. A separate stock actor is independent at the exercised local transport/actor boundary; local profiles are not hosted ACL evidence.

### Mandatory round trip

1. In a disposable existing local Board, a member uses the **actual** Home create form to create an unassigned harmless text request in a writable space. Do not run the A-5 catalog or provision a hosted assistant. Keep existing draft and two sample flows; samples never submit themselves.
2. Record the original submission ID and exact confirmed root through the test seam. Independent `sdk.thread` read verifies root ID, `re: null`, channel, actual `task.owner`, text and ready/waiting state. Follow the confirmation link, not a test-constructed substitute for the click. The initial progress read shows existence and truthful queue/work/completion facts.
3. A separate **stock `vb`** process reads the same root and claims it. Reuse the current discriminating case: fresh empty target, `tasks claim --ready <channel> --json` reports `nothing_ready`; adding only `--from <independently read task.owner>` claims the confirmed root. Assert the returned ID and epoch and fresh SDK state/claim actor. On a nonempty queue this selector could claim another request; never advertise it as an exact-target member action.
4. Fresh detail GET/browser refresh shows this same root as currently claimed, without claiming actual work. An arbitrary CLI reply such as “working” is rendered only as a reply; it cannot advance work. Independent root/reply read verifies the association.
5. The same stock claimant records a harmless settlement using `tasks complete <rootId> <result> --json`. Independent SDK read verifies unchanged root/space/owner, `completed`, no current claim and the exact settlement. Detail must show completion and that exact text in the dedicated result section, while work remains unconfirmed. A result-string match anywhere in HTML is insufficient.
6. Reload the canonical detail, return to its Space and reopen the same card. Verify exact canonical URLs, root content/status/result and no extra task. Exercise two same-title roots in a separate discrimination case: only the confirmed ID is followed, even when another request changes.
7. Through the existing held-read and history seams, withdraw authorization or retire the source while a refresh is pending. No old title/progress/result may publish. Browser Back/Forward must conceal the protected surface until its own fresh authorized GET, without restoring a progress tick from the old DOM.

One targeted browser scenario should exercise steps 1–6 with the same real fixture and stock actor; share/extract the existing CLI harness only as needed instead of introducing a second protocol implementation. Its private credential/claim-store setup is test infrastructure, never a customer prerequisite. No fixture reply or completion in this scenario receives actual-work credit. Run stock CLI through the pinned package's resolved bin as the existing harness does; do not assume a globally installed CLI or a new TypeScript interpreter.

### New/extended acceptance selectors (proposed, not executed)

| Exact proposed test name | Existing owning path | Consumer-visible oracle |
| --- | --- | --- |
| `A8 K.cli: confirmed Desk root → independent stock claim → same-root completion readback` | `tests/contract/cli-interop.test.ts` | Extend the existing owner-qualified intake case with the four distinct detail facts, ordinary-reply negative, canonical Space round trip and no duplicate root; retain owner-omitted control and independent reads. |
| `A8 K.routes: only the admitted root supplies progress; replies and settlement do not prove work` | `tests/contract/request-routes.test.ts` | Same-title/wrong-root/space/source/version negatives; ordinary and presentation-labelled replies; completed without observed claim history. Known state/status/result remain independently correct. |
| `A8 K.routes: current claim disappears without erasing request history` | `tests/contract/request-routes.test.ts` | Actual current claimant versus absent/blank/inconsistent claimant; terminal or requeued state removes only the current positive, with replies/history retained. No guessed lease-loss cause. |
| `A8 K.routes: failed reads and withdrawn authority publish no prior progress` | `tests/contract/request-routes.test.ts` | Stale/conflicting/unavailable/throttled reads, tombstone, wrong-space and held read/final-auth withdrawal of session, team decision, roster, audience, source/rights. Preserve opaque denial and do not resend. |
| `A8 W.request: confirmed create link follows stock actor progress on the same request` | `tests/e2e/compose.spec.ts` | Actual form → admitted link → current claim → settled result → reload → Space → original detail, under the mandatory round trip above. Capture the fact section beside the real status/result, including work unknown after completion. |
| `A8 W.request: progress refresh and protected history never restore a stale milestone` | `tests/e2e/request.spec.ts` | Keyboard refresh to the same URL; held fresh GET, access withdrawal and native persisted Back/Forward concealment. No current claim retained from a previous successful page. |

Preserve these existing discriminators rather than weakening them or counting their old pass as new proof:

- `K.cli: original Desk create → stock vb read and reply → exact Desk detail` and `K.cli: exact owner enables ready intake → signed-in Desk shows the settled result`.
- `K.cli: owner reopens a failed task → signed-in Desk shows ready on the original thread with its work record` — historical record survives; not a Desk retry control or automatic continuation.
- `LC3/LC5 K.routes: first-send reservation, terminal writer loss and qualified original create receipt` and `LC.create K.routes: Home grants are stable and independent of filters; witnesses preserve exact stored order`.
- `LC1/LC10 W.compose: filtered Home, ordered cross-space prerequisites, lost ACK and same-ID readback`; `LC1 W.compose: genuinely empty Home creates in its one writable space`; `LC7 W.compose: native Back and Forward keep the old real form cloaked through held reauthorization`.
- `EV18.agent-local W.request: keyboard C10 disclosure reads exact facts without changing work history`; `EV18.agent-local W.setup: request-bound own-agent entry is not Slack or hosted setup`; `W.space-history: native history conceals the ordinary Space until a fresh GET`.
- Existing `EV02.local U.setup` cases remain untouched: exact binding, conflicting state, missing claimant, same-actor new run, no live root, stale/revoked reads, scenario-example mismatch, prose/timer and back/skip negatives. They are policy guardrails, not evidence this UI executed work.

After implementation, use the manifest's compiled Node toolchain and focused selectors above, plus directly affected existing caller cases. The current exact CLI leaf is `node --test dist/tests/contract/cli-interop.test.js` after `npm run build:core`; route and browser selectors should target the named A8 and retained affected cases, not a whole-suite claim. Typecheck/lint/build follow the repository's coordinator gate. UI verification must capture the real surface at desktop and 390/320 widths, keyboard activation and history behavior; no N3 diagnostic or repair is reopened.

All later browser/CLI-fixture verification must respect the shared host policy: inspect `free -m` and `~/.omp/bin/heavy-gate --status` before fan-out; one serial browser via `~/.omp/bin/heavy-gate -n 1 -m 6G -- <command>`, finite calls `async:true, timeout:0`, never wrap the gate in `timeout`, never exceed the machine-wide two slots, and close owned pages/contexts/browser/listeners in `finally`. Fixture listeners remain loopback-only. Native browser attachment, if used, must be app-first with explicit already-gated `app.cdp_url` or existing user-owned `app.relay:true`; no implicit launch. No verification is run by this design task.

## 7. What remains unproved and who supplies it

| Claim | Can this local cut establish it? | Additional evidence owner / requirement |
| --- | --- | --- |
| This confirmed Desk submission produced this exact root, then an independent stock actor claimed/settled it and Desk read it | **Yes, within the existing process/source binding**, through the mandatory round trip. | Implementer and independent local reviewer; no hosted/production implication. |
| Same canonical detail can be reread/reloaded and reached through the same Space | **Yes, same live installation/source**, with fresh authorization and no retained milestone state. | Local route/browser tests; no post-restart provenance claim. |
| Member identity and current team/roster/audience enforcement | **Only local supplied-authority behavior and withdrawal.** | D25/X2/X3: supported production login, independent same-subject team source, actual Board project actor/rights and production-versus-preview proof. Sign-in alone is insufficient. |
| First request / first claim / durable original-attempt recovery | **No.** Current root and claimant are not that history. | Reviewed protected creation/recovery binding, authoritative history and current-authority/restore proof. D22/D23 design is not runtime storage approval; Board remains sole task truth. |
| Actual work and correctness of the delivered result | **No.** Independent CLI claim/completion proves state changes, not the job. | X7 owner: permitted harmless task, supported scoped runtime/repository/model/budget, actual execution/artifact evidence, precise root/run/version association and independent verification. Review work semantics and expiry before accepting any supplier. No runtime or provider is selected here. |
| No-terminal fresh-team A11/A12 journey, real first claim/work, automatic progression and durable resume | **No.** A stock CLI test actor is an engineering oracle, not the member's setup journey. | EV02.journey, X1/X7 plus X2/X3 and authorized Q9 fresh-team/pilot evidence; preserve all back/skip/error/queued/reload states and normal-Home first-claim gate. |
| Hosted lossless reads, ACLs, live events/SLA | **No.** Local SDK/HTTP facts cannot establish them. | I1ah supported lossless per-endpoint contract, authorized X2/X3 principals and X4 deployed reconciliation/latency evidence. |

No scenario provisioning or local live-instance settlement/cleanup exception is inferred from the stock-CLI test: D18 remains in place. No approval, release, retry, cancel, lease renewal, journal implementation, provider call, deployment, credential operation, LC.files or N3 work is authorized. Q5 still blocks unconditional automatic release, including its first send.

**Design verification:** static inspection of the specified delivery sources, current contracts and recorded CLI evidence only. No application check, browser, SDK/CLI run, provider operation or git mutation was performed. The named A8 tests are proposed acceptance tests, not passing results. Only this supporting document was authored.
