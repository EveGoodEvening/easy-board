# I7a — local assistant-policy preparation

**Baseline: `828b4b1`. Revised for independent design review only.** This task changes only this uncommitted plan, addressing the three residual findings in the [independent rereview](board-desk-i7a-local-policy-plan-rereview.md) after the [original review](board-desk-i7a-local-policy-plan-review.md). Source contracts remain tied to that tracked revision, not the working-tree implementation. It authorizes no implementation, test execution, runtime control, provider operation or acceptance credit. Interrupted `LC.files` is neither an input nor a dependency; do not inspect, reuse, repair or continue its uncommitted work.

## 1. Decision and controlling requirements

Propose a small, synchronous, side-effect-free policy module over **separately supplied trusted observations and untrusted requested changes/work coordinates**. It answers whether a request satisfies the supplied local policy and projects what is actually known. It cannot accept a change, persist policy, grant a credential, claim a task, pause a process or revoke authority.

Controlling sources:

- [Source PRD](../../research/fable-5.2-max/board-desk/prd.md), A-7/A-8, D-3, E-1/E-2 and technical dependencies: requested space restrictions, assistant ownership/activity/current request, rename/scope/pause/remove; Board remains task authority. The PRD explicitly excludes building an agent runtime/orchestrator. E-3 pairing remains separate.
- [Delivery overlay §3, I7a/I7b](board-desk-delivery-corrections.md#3-independently-reviewable-delivery-cuts): I7a is tentative runtime/control preparation; pure logic proves neither a sandbox nor a worker. I7b separately requires I3c, accepted scoped identity, X7 and Q9's authorized repository/runtime/model/budget.
- [Overlay §4](board-desk-delivery-corrections.md#4-reciprocal-selectors-paths-and-evidence-amendments-to-p1-7): `EV16.policy` = local scope/pause/remove/unknown-health logic through `U.agents`; `EV18.runtime-policy` = local owner/scope/credential separation through `U.agents` and `K.auth`. Their paths are `tests/unit/assistant-policy.test.ts` and `tests/contract/auth.test.ts`.
- [Delivery evidence E-2 and X7](board-desk-delivery-evidence.md): a real pause must prevent new claims; real removal must revoke authority and stop new work without inventing completion of existing work. Board storage or `sandboxPolicy()` alone is not an agent service.
- [Existing provider research](board-desk-provider-evidence.md#deployment-local-pairing-and-factory-reuse): `as(profile, { can })` is a trusted-server handle restriction, not an independently scoped principal. `sandboxPolicy({ can })` describes an external credential-injecting network proxy; that is not a transferable local-agent token. Factory source is a reuse lead, not supported-runtime/license or onboarding proof.

**Included in the proposed pure cut:** requested name/scope validation; exact actor/owner/source association; proposed pause/removal eligibility; conditional new-work denial; credential-boundary metadata checks; honest observed presence/current-work/unknown/error projection.

**Excluded:** add/provision/resume execution, workers, claim/renew/release/finish calls, scheduler/watchers, repository access, sandbox/proxy implementation, runtime package installation, model selection, credentials, hosted/CLI/provider operations, routes/UI, storage/configuration writers, durable control receipts, approval operations, offensive probes and deployments. No alternative orchestrator, fake runtime, factory fork or permissive fallback.

This is a proposed **independently reviewable pure subcut**, not a declaration that all I7a prerequisites are met. No E-1/E-2, A-7/A-8, D-3, milestone, hosted selector or local selector is passed by this plan.

## 2. Dependency split: pure work versus selected runtime

| Dependency | Evidence at this baseline | Consequence |
| --- | --- | --- |
| Existing identity/access and normalized I3 observations | Source files below exist. Their local contracts distinguish identity, actual task owner, actor/claimant, supplied presence and admitted disclosure. | Available inputs for a conditional pure evaluator. No new live observation supplier is implied. |
| Runtime package, exact version/source revision, redistribution license and supported control API | `package.json` directly pins only `@vercel/board@0.57.0`; it does not select a managed-assistant runtime. Existing factory research does not verify a pinned reusable runtime/license for this cut. **Not verified.** | No runtime import or adapter. Keep runtime-specific I7a preparation explicitly open. Do not call the pure result compatible with a selected runtime. |
| Current assistant ownership/control entitlement, repository target authority, admitted Board batches, viewer disclosure joins, credential-boundary assessment and effective runtime scope | Existing seams do not establish production suppliers for these combined assistant-policy inputs. | New types describe conditional trusted inputs, not implementations of these suppliers. Missing observations refuse the relevant eligibility/disclosure; tests label supplied facts as assumptions. |
| I3c/Q7 scoped identity and provenance; X7 runtime/enforcement; Q9 repository/model/budget | Remain independent activation prerequisites under the overlay. | Block runtime activation and hosted assertions, not review of pure predicates. |
| R0 / R5 | R0 applies to code-only preparation. R5 requires actual pause/revoke/access-loss and truthful history when activation exists. | A pure-code revert needs no runtime cleanup. It does not roll back or revoke any future external effects. R5 remains unproved. |

Two review decisions must remain separate:

1. **Pure subcut:** review the typed contracts, source reuse and tests in this document; implementation could then proceed without a runtime or hosted account.
2. **Runtime-dependent remainder:** identify a supported pinned package/source and license; inspect its actual principal, credential proxy, scope, pause/removal, current-work and error contracts. Only that later review can bind these generic observations to real runtime evidence. If it cannot, report the missing dependency; do not create a replacement runtime.

A future runtime review must document where raw Board/project/user credentials remain, which principal actually calls Board, every scope-enforced operation, management permission exclusion, the ordering of pause/revoke versus new claims, and what happens to already-running work. Package source inspection alone will not pass those behavioral gates.

## 3. Existing seams and exact file boundary

### Reuse, without changing their contracts

| File / symbol | Reuse and limit |
| --- | --- |
| `src/server/config.ts`: `InstallationScope`, `SubjectId`, `AccessConfig` | Exact tenant/installation/Board and `(issuer, subject)` identity; current roster and canonical space audience. Configuration is not assistant ownership or an effective runtime grant. |
| `src/server/access.ts`: `authorizeInstallationRead`, `authorizeSpaceAction`, `VerifiedSubject`, `BoardSpaceRights` | Require current independent team eligibility and membership. For each requested/work space, use current `read` authorization to prevent planning/disclosing forbidden scope. Existing rights describe the bound Desk deployment, **not** the runtime. Do not extend `SpaceAction` or translate `read`, `approve` or admin into assistant-control/manage authority. |
| `src/server/auth.ts`: `createAuth` | Real local auth contract returns identity only. Signed role/team/email/profile fields confer no extra rights. This cut adds no assistant action to `configActions` or `commandIntents`, and no credential accessor. A successful policy result is not authenticated mutation acceptance or CSRF proof. |
| `src/server/board/read-model.ts`: `BoardTaskFacts`, `BoardTaskObservation`, `BoardReadBatch` | Resolve work and claim roots from an independently admitted `BoardReadBatch`, retaining its source and the root's identity/version. `BoardTaskObservation` drops source/version; neither task type contains a repository. Actual `owner`, `actor`, `claimant` and state come from the live root, never a candidate task object. A completed traversal is not an atomic snapshot or lease/control fence. |
| `src/domain/agent-local.ts`: `presentLocalAgentPresence` | Reuse exact local publication binding (`mode`, source/revision object identity, generation), actor and `fullScope`, presence windows, conflicts and explicitly readmitted incidents. It does **not** know the viewer, assistant incarnation, repository scope or desired-policy revision. The wrapper must supply §4.5's independent joins and reconstruct each claim from an authorized batch, as `desk-routes.ts` does; descriptive principal/profile/owner/scope strings are not authorization. |
| `src/domain/agent-local.ts`: `presentLocalOwnAgentGuide` | Preserve the existing exact observed `task.owner` meaning of `--from`; no new CLI command or prompt is needed. `--from` is neither a grant nor cross-principal routing. |

### Proposed implementation footprint, after review only

| File | Planned change |
| --- | --- |
| **New** `src/server/assistant-policy.ts` | One pure module with `evaluateAssistantChange`, `evaluateAssistantWork` and `presentAssistantPolicy`, plus their closed input/result types. Imports existing access functions and presence projection; no SDK client, IO, timer, random ID, secret, global registry or persistence. |
| **New** `tests/unit/assistant-policy.test.ts` | `U.agents` consumer-contract cases below. Exercise exported policy APIs, not private helpers, source text or copied implementation. |
| `tests/contract/auth.test.ts` | Exactly two focused `EV18.runtime-policy` consumer cases using its existing real RSA/JWKS/login/session fixture and the new evaluator. No auth implementation changes. |

These are the **only three implementation paths**. `tests/unit/command-policy.test.ts` is read-only regression support for the reused presence/owner contract; do not relocate, retag or rewrite established I3 tests. This design task edits only this plan, with no ledger or new evidence artifact.

No changes to `auth.ts`, `access.ts`, `config.ts`, read-model/presence implementations, route/HTML files, package manifests, settings/catalog storage, compose or attachment code are proposed. If implementation discovers that the cut requires one, stop and revise the boundary rather than quietly broadening it. Use `Parameters<typeof presentLocalAgentPresence>[0]`/derived types, as existing tests do, instead of cloning its observation schema or exporting unrelated internals. The wrapper is pure composition, not a new disclosure registry or observation supplier.

## 4. Data contract and trust boundary

Use immutable, closed records; no arbitrary settings/metadata bag. All policy time values are explicit finite server Unix seconds; current authority requires `observedAt <= now < validUntil`. The provider/supplier, not this module, establishes validity windows and exact source-to-realm mappings. No fixed TTL, cache-renewal trick or new freshness authority. A historical presence record retains its original observation/window and needs a separate current disclosure admission; it need not be a current presence sample.

### 4.1 Common assistant association

Every current authority-bearing observation must bind the applicable coordinates of the same association:

- tenant, installation, Board and environment/realm; an independently established source mapping, not a Board name copied from the request;
- trusted source identity, including object identity where the existing local contracts require it;
- stable assistant ID and incarnation (a replacement with the same label is a different assistant);
- current desired-policy revision, distinct from the local publication's opaque `revision` object and `generation`;
- **owner principal** and **runtime principal**, each with explicit namespace/realm and identifier;
- current observation window.

Separately supplied ownership evidence associates a human `SubjectId` with the assistant owner principal for control. It must never be obtained by parsing a profile/byline or equating an issuer subject with a Board actor string. A control grant binds the exact authenticated subject, assistant/owner association, permitted operation and scope ceiling. It comes from an independent current authority, not the requester.

No universal rule that a Desk admin owns all assistants is invented. Owner and non-owner delegates both need the explicit current control grant; another subject, owner namespace, assistant incarnation or operation refuses. Human ownership/delegation and control grants govern **changes**, not runtime intake: revoking a human control grant alone does not veto otherwise eligible work. Work separately requires the assistant/runtime association and exact task-owner intake authority. Who supplies these authorities in production remains a dependency, not a local enum named `verified`.

### 4.2 Inputs kept separate

| Input | Meaning and required distinctions |
| --- | --- |
| Current subject/config/Desk rights | Fresh `authenticate()` output supplies installation-scoped identity only. Independent current team proof, roster, Board/environment/source binding and exact Desk read rights are separate inputs. Missing subject or removed membership refuses; a surviving session is not continuing membership. |
| Current desired policy observations | One or more independently supplied purported-current facts for the exact assistant association: display name, finite requested scope and desired lifecycle `active`, `paused` or `removed`. Their revisions/content must agree in this evaluation (§4.6). No policy store or cross-call memory is implemented. Missing/unknown/conflicting policy is not a new active assistant. |
| Requested change | Exact expected assistant incarnation/revision and one of `rename`, `set-scope`, `pause`, `remove`. Only a new name or requested scope accompanies its corresponding operation. No actor/owner replacement, credential, runtime URL, command, ready flag or provider result is accepted. |
| Requested/effective scope | Exact allowed **space/repository pairs**, with canonical space IDs and independently established repository identities. No path prefix, wildcard, URL inference, display-name mapping or Cartesian product. Requested scope and observed effective runtime scope are separate facts; empty means no work. |
| Independent repository target authority | This cut treats the repository as a **caller-selected, independently authorized target**, not a property inferred from a Board task. A current grant binds the exact caller, assistant/runtime association, repository namespace/ID and selected space/repository pair; it permits that target's selection for scope planning/work. A known repository or runtime allowlist alone is insufficient. No task-to-repository association is claimed. |
| Independent control entitlement | Current exact subject/assistant/owner/operation grant, plus scope ceiling for `set-scope`; separate from repository target authority, task ownership, Desk read rights and runtime intake. Unknown/conflicting/revoked grant refuses that change. |
| Runtime authorization assessment | Independently supplied effective scope, runtime principal and effective-authority observation identity/revision, plus a credential assessment bound to that **same complete effective pair set and authority observation**. Its absence prevents work, not an otherwise authorized pause/removal. Presence and saved requested scope cannot supply it. |
| Work coordinates and admitted Board evidence | Candidate contains only expected realm/source, assistant incarnation/policy revision, space/repository pair, root ID and expected root version. A separately trusted per-viewer/per-space work admission supplies the exact `BoardReadBatch`, publication/window and `expectedRoot: { rootId, thread }`: an independently established root-to-thread binding for that exact viewer/realm/Board/source/publication/space. Neither the request nor the batch record being checked supplies this expected binding. §4.4 resolves the ready root against it. Candidate task records, thread assertions, owner/claimant fields and ready flags are rejected. |
| Independent task-owner intake authority | Current grant for the exact observed Board task-owner namespace/realm/ID, actual runtime principal and work pair, bound to this admitted source and assistant association. It does not derive from the human's control grant or owner-name equality. |
| Presence/current-work disclosure | Independent grants for the current viewer, exact assistant association and each returned field/space/repository pair, plus original local observations. §4.5 performs the missing joins; a successful change/work evaluation does not grant disclosure. |
| Supplier health/error | Per-source acquisition condition `available`, `unavailable` or `unknown`, distinct from an observed offline sample. §4.6 makes current presence acquisition failure override a supplied unexpired sample; independent Board/history admissions remain separate. No raw exception/provider response is returned. |

Credential-boundary inputs contain **metadata only**, never cookie, ID/access token, Board/project/user secret, model key, repository credential, lease token or a reference that can redeem one. A positive assessment must identify the same realm/source, assistant/runtime principal, effective-authority observation and exact complete effective space/repository set used in the work check, with current external enforcement, no manage authority and no raw Desk/project/user credential exposed to the worker. Compare canonical sets, not a subset, pair count or just the principal. An assessment for the other allowed pair, a narrower/different set, another realm/source or another authority revision refuses even if the work pair appears elsewhere in evidence.

Unknown boundary, raw-user/raw-project authority, mere profile restrictions or manage authority refuse. Supplied metadata is a premise of the local test, not proof of a real proxy or repository sandbox. The module neither chooses nor fabricates a credential mechanism.

### 4.3 Exact owner separation

Keep these coordinates distinct even when fixture strings happen to match:

1. Authenticated requesting human `(issuer, subject)`.
2. Assistant ownership principal and independently established human ownership/delegation.
3. Actual runtime principal and its separately assessed effective rights.
4. Desk deployment principal whose `BoardSpaceRights` the read policy uses.
5. Actual normalized task `owner`, task `actor`, current `claimant`, root author and optional profile.

For proposed work, the owner comes only from §4.4's exact admitted live root. Board's owner string is interpreted in the independently established source/Board namespace, not split or rewritten to manufacture an identity. The intake grant must name that exact namespaced owner and runtime principal; equal text in another namespace/realm refuses. `desk`, `by`, display name, a profile, `for`, an existing claim or an unrelated task owner cannot substitute. This cut emits no `--from` command, changes no task owner and grants no independent CLI authority.

### 4.4 Work-root resolution and repository choice

The evaluator, not the candidate, derives task facts. Require the current subject's installation admission and current `authorizeSpaceAction(..., { action: 'read' }, ...)` for the work space, plus the independent batch admission for that exact viewer, realm, Board/source and publication. Then:

1. Match `batch.source` by identity to the trusted source mapping and expected source; match `batch.space.id` to the authorized canonical space. Candidate realm/source mismatches refuse rather than selecting another batch.
2. Require the candidate root ID to equal `admission.expectedRoot.rootId`, occur in `batch.selectedRootIds`, and resolve through `batch.records.get(rootId)`. Require a live, task-bearing root with `id === rootId`, `rootId === id`, `replyTo === null`, matching channel/space, `record.thread === admission.expectedRoot.thread` and the expected root `version`. The expected root/thread association is separately trusted, not copied from this record or asserted by the candidate. Missing/foreign expected binding, a missing/deleted/unselected root, reply masquerading as a root, or wrong version/thread refuses.
3. Require the record's actual `task.state === 'ready'`; read its actual `task.owner` for the intake grant. Never import `ready`, owner, version or source from `BoardTaskObservation` or a supplied request snapshot. The admission establishes the batch's currency; these comparisons are not a claim fence.
4. Separately require the repository target grant, requested/effective pair membership, intake authority and exact credential assessment. A caller-authorized repository is a proposed execution target, **not** proof this task belongs to that repository. If product/runtime work later needs a task-to-repository relationship, it needs a separate independently supplied exact association and reviewed denial contract; this cut does not infer one from an allowlist, root text, URL or label.

If independently observed effective scope is broader than desired scope, this cut permits a conditional positive for a work pair in the intersection when every other predicate passes. The credential assessment must still cover the **whole observed effective scope**, including the excess pairs. Desired-only and effective-only pairs refuse. The positive reports neither enforced desired scope nor convergence/narrowing of actual authority.

### 4.5 Exact disclosure and presence association

`presentLocalAgentPresence` is not the admission boundary. Its wrapper needs the equivalent of the baseline route's per-viewer/per-space grants and live-root reconstruction, with additional assistant/repository/policy bindings:

1. Authenticate the current viewer and independently establish installation/team/roster eligibility. A current assistant disclosure grant must match that exact `(issuer, subject)`, realm/source, assistant ID/incarnation and namespaced owner/runtime association. A grant valid for another viewer or assistant yields unavailable, without borrowing its fields. Control entitlement does not imply this read grant.
2. Each returned name/principal/profile/owner/lifecycle field needs its explicit field admission. For every requested or observed scope pair, require its explicit pair disclosure, current Desk `read` admission for that space and independent repository-identity disclosure to this viewer. Filter pairs independently; losing `work/a` must not suppress an otherwise admitted `work/b`. Do not return denied pair IDs, labels, counts, placeholders or a total that reveals omitted entries. A filtered list is explicitly partial, never the full/effective permission set. `fullScope` is only an opaque join key, not a disclosed scope list or grant.
3. A trusted current publication binding must associate the exact local tuple `(mode: 'local', source, revision, generation, actor, fullScope)` with this assistant incarnation, runtime principal, desired-policy revision and the particular requested/effective-scope observations it describes. It independently maps the Board actor to the namespaced runtime principal. Require the original supplied target/disclosure/samples to match; do not manufacture the binding from descriptive strings, update an old generation/timestamp or stamp a sample with a new policy revision. A changed policy or effective-authority observation/scope needs independently supplied current binding and matching original evidence; absent that, current presence is unknown and work refuses. The existing normalizer then handles sample agreement/time, not these external joins.
4. Each displayed current claim needs an independent grant for this viewer, assistant and exact source/publication/space/root/thread/version. Recheck current space access and resolve its live selected root from the admitted batch using §4.4's identity checks, **without** requiring `ready` or current requested-scope membership. Here the claim grant, not a work admission or the checked record, supplies the independent expected root/thread/version. Rebuild the normalizer's claim from that root and original admitted publication/time; require its actual current claimant to match the independently mapped runtime actor. Never accept a prebuilt candidate `LiveTask`. Loss of that space or a stale/foreign root suppresses the claim, even if a disclosure object still names it. If current presence binding is missing, a claim-only normalization may use its separately admitted exact assistant/publication target, with no current samples; it lends no presence or work eligibility. Withdrawing only a scope-pair disclosure does not withdraw an independently admitted claim.
5. History is explicitly readmitted for this current viewer and exact assistant incarnation, including every disclosed space/repository identity; it retains its original publication/source/scope association, observation times and original resolution admission. It is not current-policy evidence. Matching-history inputs can use the unchanged normalizer's incident rules. History under an older publication/`fullScope` must be normalized separately under its original target, with history only and **no current samples**; keep those admitted historical groups distinct, never relabel them to the current target or use them to resolve a current incident. A current readmission permits display, not a newly invented resolution or recovery of omitted records.

A current claim outside newly requested scope may therefore remain visible while work there refuses. A scope edit is neither audience loss nor authority to disclose the old scope. Missing current publication binding does not erase an independently admitted Board claim or original history; their own exact assistant/viewer joins must still pass.

### 4.6 Health precedence and observable policy conflict

Require current presence supplier condition `available` **as well as** exact binding and an unexpired agreed online sample for work. If that supplier is `unavailable` or `unknown`, pass **no current samples** to the normalizer: current presence is unknown even if a matching, unexpired online sample accompanies the failure. It cannot enable work, open/advance an incident or freshly resolve an unresolved incident. Explicitly readmitted original history, including a previously admitted resolution, may remain; an independently acquired Board claim may remain. Pause/removal still depend on current control authority, not this runtime health. An unavailable control-authority supplier cannot be rescued by online presence.

With available acquisition, a coherent, currently readmitted unresolved incident in the current matching-binding group may gain a **projected** resolution from a fresh online sample strictly newer than its last offline confirmation. This neither mutates the supplied history nor persists a resolution admission. AP11 must demonstrate that resolving control before testing failure; each failure variant starts again from the original unresolved input, not the positive projection. An older-publication/history-only group is not a substitute for this control.

Policy conflict is observable only within the supplied evidence. All purported-current desired-policy facts in a call must have current windows and agree on association, revision, name, lifecycle and exact pair set (order is immaterial, duplicates invalid). Two independently supplied facts with the same revision but different content, or disagreeing purported-current revisions, refuse change/work in either order. Presentation does not choose a winner: desired-policy fields and policy-bound current presence are unavailable/unknown; only independently admitted claim/history with an unambiguous assistant association may remain.

With only one supplied policy fact, the evaluator **cannot detect** that another call previously saw different content under the same revision. Currentness and single-revision content integrity remain supplier invariants across calls; no cache, remembered digest or fake local revision fence is added. AP15 supplies the competing facts together to test the check this API can actually perform.

## 5. Pure API behavior

### 5.1 `evaluateAssistantChange(evidence, candidate, now)`

Return only `eligible` or `ineligible` for this evaluation. No accepted/committed/paused/removed acknowledgement, bearer capability, changed policy object or action to execute.

Evaluation order:

1. Validate closed input shapes and finite time; require current actor/config, independent Board/source mapping, assistant association, ownership/delegation and control evidence. Unknown or mismatched authority refuses before returning protected details.
2. Check current installation/team/roster eligibility using existing access policy; reconcile the supplied current policy facts under §4.6 and compare the candidate's expected incarnation/revision. For scope planning, check each requested space's current Desk `read` rights and the independently authorized repository target; no historical-scope read requirement is imposed on containment.
3. Require the operation-specific grant for this exact subject and owner association. An OIDC claim, requested field, admin role, Board read/approve right or presence projection is not this grant.
4. Apply the operation rules below. Runtime health cannot supply missing control authority, and absent runtime scope/credential/presence evidence does not block an otherwise authorized containment request.

| Operation | Local rule | What is not claimed |
| --- | --- | --- |
| `rename` | Current target exists and is not removed; new display name is a well-formed, nonblank string. Preserve exact assistant ID/incarnation, owner/runtime principal, scope and lifecycle; reject additional replacement fields. | No Board actor/profile rename or identity migration. No provider write. |
| `set-scope` | Current non-removed target; each requested pair has independent repository target authority, lies within the current control ceiling and has current space-read admission. A finite set, including empty, is valid; reject duplicate/invalid pairs and unknown repository identities rather than rewriting them. Expansion needs an explicit current ceiling, never a previous broad scope or display label. Paused remains paused. | Does not change effective runtime scope, repo access or credentials; no task-to-repository mapping is implied. Does not activate a saved D-3 selector. |
| `pause` | Current desired state is active and exact pause grant exists. Missing/stale/offline/error runtime observation does **not** prevent the authorized containment request. | Not proof that the runtime stopped claiming or that in-flight work stopped. |
| `remove` | Current desired state is active or paused and exact removal grant exists. Permit unknown runtime health; preserve independently observed task/history facts. | Not credential revocation, process termination, task cancellation, completion, lease release or deletion of history. |

Removed/missing/ambiguous targets refuse all four operations. Repeating a pause against a supplied paused state is not a fabricated new success. There is no implicit resume, replacement assistant or provisioning fallback. Resume/add lifecycle and live control reconciliation require their separately reviewed contracts; they are not deleted from the PRD.

For containment after audience loss, do not require read access to every historical configured space merely to request pause/removal. The exact installation membership and independently authorized assistant control target must still be established. Return no historical scope/title in the result. Unknown assistant control authority still refuses; a future runtime's emergency recovery authority is not invented here.

### 5.2 `evaluateAssistantWork(evidence, work, now)`

Return only `eligible` or `ineligible`, explicitly **conditional new-work policy eligibility**, never permission to call Board. Positive requires all of:

- coherent current assistant/owner/runtime association and agreeing current desired-policy facts with lifecycle active;
- exact work pair in both requested scope and independently observed effective runtime scope, plus the independent repository target grant;
- current viewer/team/space admission and exact admitted Board source/publication, without treating Desk rights as runtime rights;
- the live selected ready root resolved by §4.4 and independent intake authority for its exact namespaced owner/runtime/pair;
- a current credential-boundary assessment for the same complete effective scope and authority observation, without raw broad credential/manage exposure;
- available current presence acquisition, §4.5's independent current publication binding and an agreed fresh online observation from the reused normalizer.

Paused, removed, empty scope, out-of-scope pair, missing applicable authority, offline, stale, unknown, conflicting policy/presence or current presence acquisition failure refuse. An unexpired sample cannot override supplier failure. Changed incarnation/revision/scope association invalidates old current evidence; do not stamp it with a new generation/time. Human control-grant revocation alone does **not** change work eligibility: change the independent intake/runtime/repository/read authority to test the corresponding work veto.

These checks are not an atomic claim fence. No worker consumes their result in this cut. Runtime pause/claim ordering, revocation during dispatch, retries and already-accepted work are I7b/R5 obligations even if every local predicate passes.

### 5.3 `presentAssistantPolicy(evidence, now)`

Apply §4.5 before normalizing any returned fields. Unauthorized or mismatched assistant disclosure returns unavailable, with no assistant name, scope, task IDs or owner information. Independently authorized viewers may receive separate dimensions:

- admitted desired lifecycle and a per-pair filtered requested scope, explicitly partial and not an enforcement claim; conflicting desired facts select neither version;
- current `presence` from `presentLocalAgentPresence`: online, offline, stale or unknown, retaining original timestamps and source semantics; unavailable/unknown current acquisition forces unknown as in §4.6;
- current request reconstructed from its independently admitted Board batch/root and actual claimant, not from the desired policy or a candidate claim object;
- explicitly readmitted incident history, with original-binding historical groups distinct and no synthesized resolution/reset after authority gaps;
- each relevant observation condition available/unavailable/unknown, without secret-bearing errors.

No `healthy`, `ready`, `stopped`, `revoked`, `completed` or scope-converged inference. Fresh online proves only the admitted presence sample. Missing/error presence does not become offline or zero agents; a first message remains historical connection evidence. Requested or filtered disclosed scope never becomes an effective permission list.

Pause, removal and scope narrowing do not rewrite Board records, clear a claim or erase admitted history. An out-of-requested-scope current task can remain visible only through its own current viewer/space/root admission; its runtime handling remains unknown. Losing one space hides that pair and claim, not another still-authorized space. A removed assistant can retain admitted history without becoming a selectable active worker.

## 6. Consumer-level cases and exact evidence selection

These are planned tests, not executed evidence. Use supplied facts with deliberately different actor/owner/profile strings, explicit namespaces/realms and local source objects; no runtime doubles claiming launch/revocation. Start negative predicate cases from a passing composition and isolate one eligibility predicate at a time; keep every other predicate, including dependent evidence joins, satisfied. Restore the positive between variants. Exercise exported consumer outputs and policy differences, not type declarations, imports, source text or helper wiring. Use bounded deterministic tables; no provider or browser.

### `U.agents` — `tests/unit/assistant-policy.test.ts`

Every top-level test carries `[I7a.policy]`, its `APnn` and only the applicable selector tags in this table. The matrix contains **16** cases: 13 `EV16.policy`, 10 `EV18.runtime-policy`, 7 shared.

| Case / selectors | Consumer-visible oracle |
| --- | --- |
| **AP01 — both** — requested scope is not effective scope | A valid requested pair passes `set-scope` under its independent repository authority/control ceiling but work refuses without effective-runtime evidence. With exact admitted ready root, intake, effective-scope-matched credential and online evidence, work becomes conditionally eligible. Broader effective scope allows only the desired/effective intersection and still requires assessment of the whole effective set; no enforcement/convergence assertion. |
| **AP02 — both** — finite pair and repository boundaries | With `(work/a, repo/a)` and `(work/b, repo/b)`, deny crossed pairs, sibling/path-prefix/wildcard/unknown identities, duplicates and out-of-ceiling scope changes. A known/allowlisted repository without the independent target grant refuses; changing only its caller/runtime/pair binding refuses. Empty scope denies all work. Caller selection never claims a task-repository link. |
| **AP03 — EV16.policy** — rename preserves identity | A valid display rename is eligible; replacement owner/runtime/assistant-ID fields or blank name refuse. A separately supplied name-only revision with independently current publication binding preserves work eligibility and the same admitted Board claim; no old sample is relabeled to make this pass. |
| **AP04 — both** — pause versus still-running observation | Authorized pause is eligible despite missing/error health. A separately supplied paused policy denies otherwise eligible work. With a separately valid current presence binding, fresh online stays online, not stopped/offline; the admitted Board claim and original history remain. |
| **AP05 — both** — removal versus revoke/completion | Authorized removal is eligible from active/paused. Supplied removed policy denies new work and further changes; independently admitted claim/history remain. Nothing reports revoked, completed or canceled. |
| **AP06 — both** — narrow scope with existing work | Remove a pair while its claim is observed: new work there refuses but its independently authorized claim remains. Another permitted pair stays eligible with current exact evidence. Old wider-scope publication binding cannot restore eligibility. Broad effective authority is not mislabeled as narrowed. |
| **AP07 — EV18.runtime-policy** — human/owner/runtime separation | Admin-looking claims, profile, task actor/claimant or matching owner text cannot replace independent control ownership/delegation and grants. Positive owner/delegate cases pass; vary subject, owner namespace, assistant incarnation or operation independently and refuse. Removing only the human control grant vetoes the change, not otherwise eligible runtime intake. |
| **AP08 — EV18.runtime-policy** — admitted task and exact owner | Resolve a positive ready root whose thread matches the work admission's independently supplied `expectedRoot`. Change only `record.thread`, keeping candidate root/version, expected binding, source/publication, selection/channel and other authority fixed: work refuses. Missing/foreign expected binding also refuses. Restore the positive before individually varying source object/realm, selected root, channel, root identity, deletion, version or actual state; each refuses. Candidate task/thread/ready/owner fields refuse. Change the root's actual owner while keeping author/profile/claimant fixed: old intake authority refuses; exact new namespaced-owner authority restores eligibility. Wrong owner namespace with equal text still refuses. |
| **AP09 — EV18.runtime-policy** — exact credential assessment | Start from passing scoped work. Individually supply raw-user/raw-project, manage, profile-only, unknown, wrong-principal/source/realm/authority-revision assessments: each refuses. With two allowed pairs, assessment for only the other pair refuses while all other inputs stay valid; exact whole-effective-set assessment passes. Candidate credential fields refuse and are never returned; no actual secrets. |
| **AP10 — EV16.policy** — first message/online/current work independent | A first message alone never enables work; an admitted current claim can coexist with unknown presence. Fresh online can coexist with no current request. Neither dimension supplies the other. |
| **AP11 — EV16.policy** — time and supplier-failure precedence | At sample expiry, presence is stale and work refuses; future/invalid/missing samples never become offline. Use the concrete resolving control below: available acquisition yields online presence, eligible work and a projected resolution of the matching unresolved incident. Restore the original input before changing only current presence supplier condition to unavailable/unknown, retaining the newer unexpired online sample: presence becomes unknown, work refuses and that incident remains unresolved with no resolution. Preserve the independent Board claim and previously admitted resolution; current control authority still permits pause/removal. |
| **AP12 — EV16.policy** — exact viewer/assistant/publication disclosure | Contradictory current samples in either order stay unknown. Independently vary source/revision/generation/actor/`fullScope`, assistant incarnation, desired revision or runtime join. A disclosure otherwise valid for another viewer/assistant is unavailable. Lose only `work/a` audience while B remains authorized: hide A's pair/claim/IDs/counts, retain B. Lose only A's pair disclosure: hide that pair but retain its separately authorized claim. No relabeling or all-or-nothing space filtering. |
| **AP13 — both** — independent current authority vetoes | From positive change/work cases, team/roster loss denies both; space/read loss denies affected scope planning/work and space disclosure. Repository target-grant loss denies affected selection/work, not a separately admitted repository-identity disclosure. Control-grant loss alone denies only its operation; intake revocation alone denies work, not control. Revision drift/requested-scope loss veto applicable work/change. Authorized containment may remain eligible after historical space loss without returning that space. |
| **AP14 — EV16.policy** — history across revisions and authority gaps | Assert original incident onset, last confirmation and admitted resolution/unresolved state. Name/pause/remove/scope changes do not relabel or resolve original-binding history; old scope/publication groups are history-only. Missing/error current acquisition cannot resolve it. No history reappears after an authority gap without explicit current viewer/field readmission. |
| **AP15 — both** — desired versus observed policy and in-call conflict | Eligibility returns no changed snapshot/capability; unchanged supplied policy yields its original decision. A separately supplied changed revision affects the decision only with matching current evidence. Supply two independent current facts in one call: agreeing facts pass, same-revision different content or conflicting current revisions refuse in either order. One snapshot cannot detect different content in another call; test no fictitious cross-call memory. |
| **AP16 — EV16.policy** — same-input Board preservation | Use the concrete shared-batch oracle below, with distinct claimed, waiting/dependency, settled and ready roots. Call the new APIs on that very evidence, then compare their claim/history outputs and the same batch's consumer projections with explicit expectations under active/paused/removed/unavailable-presence variants. No unrelated parallel presenter or no-op mock. |

**AP11 resolving control:** evaluate at `now = 120` with all work/control/disclosure authority current and a coherent history in the **current matching-binding group**, not an old-publication/history-only group. Retain the original exact source/revision/actor/`fullScope` association and admitted generations; the current online sample matches the current publication. Supply:

- An earlier resolved incident with offline onset/last confirmation `{ state: 'offline', observedAt: 70, validUntil: 80 }` and original resolution `{ state: 'online', observedAt: 90, validUntil: 100 }`, admitted at `91`.
- A currently readmitted unresolved incident with offline onset `{ state: 'offline', observedAt: 100, validUntil: 110 }`, last confirmation `{ state: 'offline', observedAt: 112, validUntil: 118 }` and no resolution.
- A current online sample `{ state: 'online', observedAt: 118, validUntil: 128 }`, strictly newer than the unresolved incident's last offline confirmation, plus a separately admitted live Board claim.

First require `available` acquisition to yield online presence, eligible work and the latter incident resolved at `118` with validity through `128`; its onset/last confirmation and the earlier resolution remain unchanged. Then restore the **original unresolved input** for each `unavailable`/`unknown` variant, changing only that supplier condition and keeping `now`, the online sample and every admission fixed. Require unknown presence, ineligible work and the latter incident's original onset/last confirmation, `state === 'unresolved'` and `resolution === null`. The earlier admitted resolution and exact Board claim remain visible; independently authorized pause/removal remain eligible. Never feed the control's projected resolution back as newly admitted history.

**AP16 concrete oracle:** one admitted `work/a` batch has selected roots `101` (version `11`, title `Claimed request`, state `claimed`, owner `task-owner/a`, actor `task-actor/a`, claimant `runtime/a`), `102` (title `Waiting request`, state `waiting`, `needs: ['101']`), `103` (title `Settled request`, state `completed`, settlement text `settled outcome`) and `104` (version `14`, title `Ready request`, state `ready` for the work check). The source independently establishes the Board owner/runtime namespaces. Root `103` has ordinary reply `105` with text `ordinary follow-up`; it has no result-message admission. The trusted work admission independently names the expected root/thread pair for `104`; the claim grant independently names the root/thread pair and version `11` for `101`. Each corresponding batch record carries the matching thread value. A separately readmitted resolved incident has offline onset/last-confirmation `{ state: 'offline', observedAt: 100, validUntil: 110 }` and original resolution `{ state: 'online', observedAt: 112, validUntil: 122 }`, admitted at `113`; evaluate at `now = 120`. Current online presence, when available, is separately observed at `118`, valid until `128`. These fixed historical values are never refreshed by a policy variant.

- Pass this **same batch and incident evidence** to `evaluateAssistantWork`, `evaluateAssistantChange` and `presentAssistantPolicy`; use `104` for work and `101` for current claim. Policy variants have independently matching current authority/publication evidence, not mutated timestamps or a replacement Board fixture.
- Assert the new API returns the exact admitted current-request space/root (`101`) and original incident values. Active work on `104` is eligible; paused, removed and unavailable-current-presence variants refuse. None changes the claim into a completion or the original history into a fresh resolution.
- After those calls, inspect the same batch's records/selection and run `projectBoardSpace` on it: `101` remains `claimed` with owner `task-owner/a`, actor `task-actor/a` and claimant `runtime/a`; `102` remains `waiting` with dependency `{ id: '101', title: 'Claimed request' }`; `103` remains `completed` with `result === 'settled outcome'` and reply `105`/`ordinary follow-up` still an ordinary reply. Compare concrete known values, not only before/after equality. A mutation of the shared map, root facts or entries must fail these assertions.
- `presentRequest` on the completed projection has no pinned result: settlement text is **not** a result-message identity and the reply is not a result entry. Do not invent `currentResultId` to make this test pass. Positive pinned-result presentation remains existing request-view regression coverage; no new policy API returns or reimplements Board state, dependencies or results.

### `K.auth` — focused regression, not a new assistant auth surface

Add exactly two top-level cases with these **exact full titles**, using ordinary in-test assertion tables rather than extra top-level variants:

1. `[I7a.policy] [EV18.runtime-policy] [K.auth] KA01 - authenticated identity composes with independent control and work authority`
2. `[I7a.policy] [EV18.runtime-policy] [K.auth] KA02 - fresh successor passes before independent authority loss`

**Common composition:** use existing `fixture().login()` and real `auth.authenticate()`, including signed misleading team/admin/email claims. Feed only the actual returned installation-scoped identity into the policy composition, never the expected fixture identity or a decoded token. Independently supplied fixture authority records must be looked up/matched against that returned installation and exact `(issuer, subject)`; they separately establish team proof, current roster, Board/environment/source mapping, ownership/delegation, control, repository, intake, effective scope and credential assessment. Neither Board binding nor `teamMember` comes from `authenticate()`. Session/token bytes remain confined to auth APIs, never policy inputs/outputs.

**KA01 positive and isolated negatives:** first assert both an eligible `set-scope` control request and eligible work with the exact admitted ready batch and current presence. Restore that passing composition for each row; retain the same valid authenticated identity and isolate the named predicate. Change only the named independent input except for the excluded-pair row: supply its coherent alternative effective-authority bundle as specified below so that the dependent credential/publication joins still pass.

| Changed input | Required result |
| --- | --- |
| Team proof absent/false | Control and work ineligible; signed team/admin claims do not repair either. |
| Board/environment/source binding absent or foreign | Control and work ineligible; identity supplies no Board binding. |
| Exact control grant absent/revoked or bound to another subject/operation | Control ineligible, otherwise eligible work unchanged. |
| Human-to-assistant-owner control join absent or wrong namespace/owner | Control ineligible, otherwise eligible work unchanged; runtime intake does not acquire authority from this human join. |
| Effective runtime scope absent | Work ineligible, otherwise eligible scope-planning control unchanged. |
| Coherent alternative effective runtime scope excludes the same work pair | Work ineligible, otherwise eligible scope-planning control unchanged; exact-set credential, current publication/presence and all other work predicates remain valid as specified below. |
| Credential assessment absent, raw-user/raw-project, manage, wrong principal or other effective pair/set | Work ineligible with valid identity, effective scope, intake, repository, Board and online evidence intact; otherwise eligible control unchanged. |

**KA01 effective-membership discriminator:** let `A = (work/a, repo/a)` and `B = (work/b, repo/b)`. The passing composition requests work at A with desired scope `{A, B}` and independently observed effective scope `{A, B}`. Keep the same work coordinates, desired-policy revision and A membership, repository target grant, admitted ready root/expected root-thread binding, intake and control request/authority. Supply a coherent alternative effective scope `{B}`, a current credential assessment for exactly `{B}` bound to that alternative's effective-authority observation, and its independently supplied matching current publication binding and original target/disclosure/fresh-online evidence. All source/publication joins must still pass; no old sample is relabeled and no new supplier is implemented. **Only effective-scope membership of A is false**: work must refuse while scope planning stays eligible. This changes one eligibility predicate, not just one record field; leaving the old exact-set credential or presence binding in place would test their mismatch instead. Restore the coherent `{A, B}` positive before every credential-only negative, with all non-credential work prerequisites intact.

This is not an all-missing/all-present test: each independent check must be capable of flipping its intended consumer result. Keep these as assertion-table rows inside the same KA01 top-level test.

**KA02 live successor and fresh denial:** authenticate the original session and assert the same positive control/work composition. Rotate through real `auth.rotateSession()`. Fresh authentication of the original credential returns no subject and both policy evaluations refuse with **all other evidence unchanged**. Fresh authentication of the successor must return identity **and pass both unchanged policy evaluations** before any entitlement is removed.

Using that still-live successor, restore the passing independent evidence before each one-input removal: team, roster, selected-space audience/Desk read, repository target authority, human control grant, and task-owner intake authority. Assert each applicable denial, not a blanket veto: control-grant removal affects control only; intake removal affects work only; audience loss denies scope planning/work but does not invalidate a separately authorized historical-scope-independent pause/removal. Authentication still succeeds in these rows. Finally revoke the successor via real `auth.revokeSession()` and require fresh authentication/no-subject denial with otherwise passing evidence.

Neither case proves assistant mutation acceptance, assistant CSRF, live runtime revocation or acceptance-time fencing. An identity returned before revocation does not disappear by magic; these are fresh-authentication compositions.

Run these existing exact-title regressions as supporting K.auth coverage:

1. `verifies trusted RSA/JWKS and documented ID token claims, returning identity only`
2. `session rotations are single-winner; CSRF is bound to the live session, installation and action`
3. `live sessions compose with independent team proof and current policy, not signed team or role claims`

They remain existing seam evidence, not newly tagged runtime proof. Generic `authenticateMutation` success is not assistant authorization; config/command closed action tables remain unchanged. No fabricated `assistant.*` checked-action observation or reuse of `space.configure`/`task-cancel` is allowed.

## 7. Proposed implementation verification, not run in this task

After the last implementation edit, use the manifest's static gates and only the policy/auth/reused-normalizer tests:

```sh
npm run typecheck
npm run lint
npm run build:core
node --test dist/tests/unit/assistant-policy.test.js
node --test --test-name-pattern='^(?:\[I7a\.policy\] \[EV18\.runtime-policy\] \[K\.auth\] KA01 - authenticated identity composes with independent control and work authority|\[I7a\.policy\] \[EV18\.runtime-policy\] \[K\.auth\] KA02 - fresh successor passes before independent authority loss|verifies trusted RSA/JWKS and documented ID token claims, returning identity only|session rotations are single-winner; CSRF is bound to the live session, installation and action|live sessions compose with independent team proof and current policy, not signed team or role claims)$' dist/tests/contract/auth.test.js
node --test --test-name-pattern='^\[EV18\.agent-local\]' dist/tests/unit/command-policy.test.js
```

The proposed U.agents file must execute all 16 AP cases. The anchored K.auth selector must execute **exactly five matching top-level tests: both full KA titles including `[K.auth]`, plus the three exact support titles**; require five passes, zero skips and zero TODOs among those required cases. Report all five matched names, not just a count or two generic tag matches. A missing/renamed case, zero match, skip or wrong match blocks local evidence. Other auth cases are intentionally outside this focused selection. Existing I3 tests are supporting regression only, not recredited to either I7a selector. No broad unit/contract/e2e suite, provider gate, runtime benchmark or browser is needed for the pure-only implementation.

This plan does **not** run any command above. No runtime is installed to make the checks runnable, no code is added, and no existing tests are edited here. There is no changed visual surface to verify.

## 8. Review exit and remaining gates

A reviewer should decide whether the pure cut's conditional contracts are sufficient without treating fixture types as trust. The four review joins are now explicit:

1. **Work/authority:** admitted selected live ready root, original source/version and namespaced owner; root/thread compared to an independently supplied work-admission binding, including AP08's record-thread-only refusal; independently authorized caller-selected repository; credential assessment of the exact whole effective scope; intersection-only eligibility and control/intake independence (§§4.1–4.4, 5.1–5.2; AP01/02/07–09/13).
2. **Disclosure/health/conflict:** current viewer and per-field/per-pair admissions; exact assistant/publication binding and reconstructed claim; original history kept distinct; AP11's available control demonstrably resolves a matching incident before supplier failure alone suppresses that resolution and unexpired online presence; comparable current policy facts in one call, no cross-call integrity claim (§§4.5–4.6, 5.3; AP04/06/11–15).
3. **Preservation:** concrete claimed, waiting/dependency, settled and ready records in the same batch the new API consumes; exact claim/history and Board consumer expectations, with settlement/result-message distinction (AP16).
4. **Auth:** real returned identity plus independent authority, positive control/work and isolated negative predicates, including KA01's coherent alternative effective scope with valid dependent credential/publication joins; passing successor before separate revocations; exact five-title selection (§§6–7; KA01/KA02).

A future accepted and implemented pure cut could support only its enumerated conditional local cases. The overlay's `EV18.runtime-policy` explicitly says **for selected runtime**: generic owner/scope/credential tests do not close that edge. The supported package, pinned revision/license and actual boundary inspection remain separately open; neither the whole I7a preparation nor runtime compatibility passes merely because pure tests pass. `EV16.runtime`, `EV18.runtime`, `EV19.runtime`, `EV11.assistants`, phase-2 onboarding, sandbox enforcement, actual pause/revoke/claim/work/result, pairing and production ownership/ACL remain outside this document. I3c/accepted scoped identity, X7, Q9 and R5 still gate activation.

**Plan verification:** static cross-check against the three residual rereview findings and the relevant tracked `828b4b1` Board root/batch and presence-incident contracts, with the existing three-path boundary and delivery activation gates retained. No tests, runtime/provider calls, browser, implementation, ledger update, commit or delegation performed. Only this plan was edited in this task and is left uncommitted for independent review; no interrupted `LC.files` work was inspected or used.
