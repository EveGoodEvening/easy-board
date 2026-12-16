# I5al.c — source-bound local configuration proposal

2026-11-28. **Independent design candidate, not implementation authorization or K.setup evidence.** This proposal compares a small, real local Desk configuration store with deferring to the common configuration adapter. It changes neither the [local plan](board-desk-i5a-local-plan.md#3-a3-catalog-and-process-window-recovery-a-5ac) nor its [catalog review hold](board-desk-i5a-local-plan-review.md#catalogrecovery--preconditions-before-implementation).

Controlling evidence: [catalog capabilities](board-desk-i5a-catalog-capability-evidence.md), [channel falsification spike](board-desk-i5a-channel-spike-evidence.md), [ledger D14/Q6/Q7](board-desk.md), [P3 catalog and storage corrections](board-desk-delivery-corrections.md), and the [PRD storage boundary](../../research/fable-5.2-max/board-desk/prd.md#技术方案与依赖). The [I2h.a plan](board-desk-i2ha-plan.md#concrete-configuration-values-and-access) and [rereview](board-desk-i2ha-plan-rereview.md) supply a compatible proposed value shape, **not an approved durable adapter**.

## 1. Recommendation and scope

For focused review, propose a **fixture-lifetime, server-owned configuration component backed by a disposable SQLite file**, with separate writer and read-only connections, paired at trusted construction with one official `local({memory:true})` Board. Use the pinned Node runtime's `node:sqlite` as the implementation candidate; its compatibility and concrete transaction behavior still require implementation review and local verification. No package installation, database creation or runtime experiment is performed here.

The SQLite file would hold actual editable space display/template settings, not fake Board objects or a test's expected-result array. The same component's reader would supply the setup coordinator's configuration observations. A fresh connection must read committed values independently of the writer's return value, submitted payload and retained attempt. Tests must change real settings and observe those changes through that reader; merely seeding and returning a catalog constant does not qualify.

This is deliberately **not** an alternative installation, roster, session or production settings authority. Its limited reuse is the typed configuration value/read contract. Its storage implementation may be retired when an actual approved common adapter exists. Approving this option would add a small config component and fixture support to the ownership proposed in I5al.c; that ownership extension needs explicit review before implementation.

The work remains process-window preparation under R0. Physical fixture files are disposable, privately owned test resources, not a durable service or restart contract. No setup route, production activation, real installation, provider call, grant/permission change, restricted channel, integration, assistant, claim or work observation is included. Q6/Q7 and R1 remain unresolved in their owning cuts.

## 2. Exact catalog: sourced requirements versus proposed values

The [PRD A-5](../../research/fable-5.2-max/board-desk/prd.md) requires a space, default labels and one example request. [A3](../../research/fable-5.2-max/board-desk/design/project/A3.dc.html) supplies exactly the four Chinese names below and the example `work/bugs`, `kind=bug`. It does **not** establish the other paths, label values, scenario IDs or example text. [P3's proposed catalog](board-desk-delivery-corrections.md#proposed-a-5-catalog-t-p3-02) and local plan §3 propose those values. This document recommends retaining that candidate unchanged, not treating it as approved product data.

| Proposed scenario ID | Display name sourced from A3 | Canonical space | Default/user label pair | Exact proposed example/template text |
| --- | --- | --- | --- | --- |
| `bug` | 修 bug | `work/bugs` — A3 example | `kind=bug` — A3 example | `Describe a mobile layout issue in the sample app.` |
| `feature` | 做需求 | `work/features` — proposal | `kind=feature` — proposal | `Describe a color-theme preference for the sample app.` |
| `security` | 修安全漏洞 | `work/security` — proposal | `kind=security` — proposal | `Triage a fictional security report for the sample app.` |
| `question` | 答疑 | `work/questions` — proposal | `kind=question` — proposal | `Explain how to read the sample app's status page.` |

Before implementation, freeze the reviewed catalog revision and every cell, including the scenario IDs, display values, label spelling/case and exact text. Four entries only; unknown selection rejects before any store or Board operation. `security` is a harmless fictional description, not a request to operate on a real vulnerability.

The initial configuration value follows I2h.a's proposed shape: `displayName` and `template = { version: 1, scenario, defaultKind, exampleText }`. Here `version` is the template schema version, not a Board revision or recovery generation. The sole default label key is the literal `kind`; `defaultKind` supplies its value. The example task's requested user labels are exactly that pair; SDK task metadata is separately validated, not mistaken for an additional catalog default. All four examples use `noSync: true`, no dependencies and no assistant assignment. These latter choices are local-plan proposals, not A3 facts.

Creation writes the configuration, reads it independently, and derives the example text/label from that admitted configuration **after checking it against the original frozen catalog payload**. It must not ignore the read and silently use constants instead. A concurrent settings edit before the example dispatch conflicts with that attempt; preserve it and stop, rather than creating under changed intent. After confirmation, display/template edits and task edits are independent: neither is overwritten to keep them equal.

Audience is not a catalog default. No row implies public, private or team-wide access. The exact independently approved fixture audience is a separate input. `noSync` is mirroring behavior, **not privacy or audience enforcement**. The A-5 example is not the A-8 manually submitted first request and cannot unlock the first-claim/Home gate.

## 3. Authority: two separate capabilities, neither self-provisioned

### Source and storage binding

A trusted fixture owner constructs one pair: the exact registered Board source and its configuration resource. Bind the pair to exact tenant, installation and Board identifiers, the live source/authority capability, and the actual store instance. Configuration rows carry ordinary scope identifiers, but equal strings do not establish source identity. Two fixtures with equal tenant/Board/path values remain unrelated; copying a config file or replaying a serialized handle cannot register another Board source.

The fixture owns one `board({backend})` root. Additional private writer/reader handles use the supported `root.as(...)` pattern; the spike observed that constructing a second Board root on the same local backend fails. Independent Board read calls and independent SQLite reads establish observation separation, **not independent hosted principals or ACL enforcement**.

### Independently approved provisioning authority

The current [`AccessConfig`](../../src/server/config.ts) contains roster and approved-space audiences, not a catalog writer or bootstrap authority. Do not make `local-setup` add its own approval to that object. Proposed local admission requires all of:

- A currently authenticated exact `(issuer, subject)` in the bound tenant/installation, with current fixture team eligibility and the independently configured provisioning entitlement. Recommend current Desk admin **plus** an explicit catalog-provisioning capability; admin or ordinary create/read rights alone do not mint that capability.
- A trusted, construction-time provisioner capability issued by the fixture owner under the separately reviewed policy. It binds the actor, source, allowed catalog revision and exact target path, full audience identity set, Board principal/profile/handle, expected owner and permitted effects. Selection input contains none of this authority.
- An independently supplied current Desk policy already approving that exact path and audience, even when the corresponding Board channel does not yet exist. Provisioning Board objects is not provisioning the installation or first admin. If that policy is unavailable, the attempt cannot start.
- Independently approved/evidenced local Board capabilities for the **same target and handle**: read/post for the channel, create/read for the example contract, and label permission for its default pair. Rights for another space, read-only credentials, or a successful create elsewhere are insufficient. A locally permissive backend is not proof of these rights for real principals.

The reviewed fixture must record the literal issuer/subject audience set, approved actor and expected Board owner; this proposal does not invent a real team or claim approval for one. Product/security review must approve this local authority contract before any implementation admission. Hosted provisioning later needs its own verified authority and effective audience from the first effect. No `private: true`, grant creation, public-then-tighten, new permission or assumed Q10 decision is a substitute.

### Configuration authority and currentness

The config writer accepts only the source-bound provisioning context for initial creation, or a separately authorized current admin settings context for a revision-checked edit. The read-only capability returns only that exact authorized scope. Denied, stale, incompatible and unavailable reads are not absence. Template/display rows neither contain audience grants nor authorize Board operations.

Keep policy/source revisions separate from ordinary config-value revisions. Recheck the original actor, provisioning authority, source, audience and rights after waits, before every effect, on reconciliation/revisit, and before returning protected observations. A superseded/revoked context closes the attempt; revoke-and-regrant does not revive it. Local control must order these checks against its participating authority changes. It cannot cancel an already-dispatched external operation: authority loss during a send suppresses subsequent sends/publication and leaves that operation for bounded reconciliation, not an automatic rollback.

## 4. Genuine config store, not recovery storage

### Minimal object and operations

One typed space-configuration object contains only:

- Schema version; exact tenant/installation/Board/space tuple.
- Immutable ordinary `configId` and monotonic config revision for identity and edit concurrency.
- `displayName` and the typed template fields in §2.

Uniqueness is on the exact scoped canonical space; `configId` is also unique within the bound resource. Use exact comparisons, no display-name keys, case folding or normalization aliases. The live source/resource registration remains outside the file. The ordinary object ID is reserved in the live coordinator before initial insertion and retained for read-back; there is no persisted reservation/attempt row. IDs and revisions identify settings, not the Board operation that created a channel or task.

The small component needs these real operations, not a generic key/value or workflow API:

| Operation | Required semantics |
| --- | --- |
| Create absent config | One transaction checks the trusted binding and inserts the complete typed object only if both scoped path and ID are absent. Never upsert, overwrite or return success for equal existing content. A uniqueness conflict means no insertion by this call and an unsatisfied/conflicting setup step. |
| Read current config | A separate read-only connection performs a fresh committed read by exact scope/ID and validates the complete row. No cached writer object, initializer echo or long-lived stale read transaction. Return found/absent separately from denied, incompatible and unavailable. |
| Edit settings | Authorized admin, same immutable identity/scope and expected revision; atomically replace the complete editable value and advance revision. Stale revision changes nothing. Never modify task content, source pairing or policy as a side effect. |
| Close fixture | Close owned connections and Board, destroy in-memory attempts, remove only the owned disposable store. No reopen/resume endpoint or automatic import of leftover files. |

A successful SQL commit acknowledgement identifies a config effect, not completed setup. Still read the row through the independent reader. SQLite's atomic row/uniqueness contract is a local configuration primitive, not a cross-store transaction or proof that no other actor can create a Board channel. Connection mode and constructor ownership are also not a hostile-code security boundary.

### Literal storage boundary

The PRD says Desk saves **only configuration and cache**, including space names/templates and a rebuildable Board read model. The row above is editable desired configuration; `exampleText` is template text, **not a mirrored task body or task history**. Board alone owns the actual example, owner, state, lease, dependencies and result.

Do not persist provisioning actor/creator bindings, submission IDs, attempt generations, frozen write intent, Board root IDs, step-complete flags, receipts, creation attribution, outbox entries, dedup tombstones, channel absence certificates, reconciliation history or replay authority in this file, another table, logs used for recovery, labels or hidden Board messages. A `configId`/revision must never become a disguised durable setup receipt. The presence of a template must not mean “its example was created.”

All original principal/handle, intent, stable task ID, config ID, confirmed observations, uncertain-send state and exclusion context belong only to the existing live process attempt. They can support I3b-style same-window reconciliation, not a protected cross-restart claim. Ordinary config reads after a separately approved future reopen are conceptually distinct from resuming setup; this local component provides no reopen authorization. Q6 is not answered by choosing SQLite or calling a journal “config.”

## 5. Board fixture exclusion: conditional and falsifiable

D14 rejects path/actor matching and a mutex as channel-create attribution. The spike demonstrated both a same-profile observational collision and a successful leaked-handle bypass. Adopt its **conditional fixture-only premise**, not a general SDK guarantee.

The proposed fixture factory must privately own the fresh backend, its sole Board root, every derived handle and every dispatch path. Expose only target-bound coordinator operations and read-only observation wrappers, not the backend, `as`, SDK handles or callbacks receiving them. No watchers, sync, scheduler, external server, untracked promise or background post may act on the target. Direct writes, explicit channel creation, first posts, tasks and test fault hooks are all writer paths. The config resource and its write-capable connections need the analogous ownership inventory.

The interval starts before the complete current authorized absence read and ends only after the original operation is settled and reconciliation finishes. Serialize competing attempts for a target throughout it, not just the method body. Enumerate `channels({after, limit})` through `next === null` under the same current source; a failed page, stale authority, partial prefix search or unreadable channel cannot prove absence. Never carry that absence result into a changed boundary.

This is an assumption about trusted fixture construction and all participating code, supported by inspection and falsification schedules. It is not Board-enforced exclusion against arbitrary same-process code, another process/principal or a leaked handle. A held mutex cannot repair a leaked backend. If the writer inventory, any reference, pending job or read currentness is unaccounted for, no exclusion premise is available and an ambiguous send stays frozen.

Negative controls must not pretend the reconciler can detect an invisible bypass from path/actor evidence. A competitor that is acknowledged via `created:false` yields a concrete conflict. A hidden competitor followed by a lost acknowledgement can be observationally indistinguishable from the sole writer's success; that falsifies the fixture premise/credit, not the SDK. Do not expose a caller-settable `exclusive: true` escape hatch or turn a test's secret knowledge of the actual create result into reconciliation evidence.

## 6. Write/read-back and outcome protocol

### One live attempt, three ordered effects

Freeze the reviewed catalog payload, exact authority/audience/source, original Board handle and task client ID, config identity and all target bindings before dispatch. Same-attempt concurrent submits join/serialize that one state machine. Distinct attempts cannot share a partially provisioned target by matching its name. Before each subsequent effect, require the prior effect's attributable, current independent read-back and current authority.

1. **Channel:** establish exact absence under the complete fixture boundary, then call real `createChannel(path)` once. Independently enumerate the actual channel after acknowledgement/reconciliation. `created:false` is not successful provisioning or permission to adopt an existing path, even if actor/name/content match.
2. **Configuration:** after the channel is confirmed, insert the genuine typed config, then independently read its scope, ID, revision, display, template and default. An existing config at that path is a conflict, not a ready-made receipt. Unknown config outcome prohibits the task send.
3. **Example:** derive the exact frozen example from the verified config. Use the original I3b-style handle/client ID, narrowly internal catalog-label input, `noSync: true` and no dependencies. Reconciliation uses that handle's `posted(id)` plus independent actual `thread()` root detail; validate exact binding, owner, requested label values, text and observed sync behavior. Receipt lookup alone is insufficient. Preserve generic I3b's guards and refusal to reopen sent attempts; do not add a public arbitrary-label API.

No transaction spans Board and SQLite. Partial real effects remain real; never delete a channel/task/config as compensating rollback or restart at step one. A failed later step is not a reason to rewrite a confirmed earlier one.

### Outcomes are not interchangeable

| Observed outcome | Permitted consequence in the original live attempt |
| --- | --- |
| Not dispatched / definite no effect | A trusted boundary proves the effectful primitive was never invoked, or the actual store conclusively rejected/rolled back with no pending effect. After fresh authorization and conflict checks, only that missing step may be attempted with the same frozen identity/payload. Pre-existing-object rejection is still conflict, not permission to retry over it. |
| Acknowledged effect | Retain the returned identity/result, then independently read the real object. Advance only when that read admits the exact binding and current authority. ACK alone is not config/default/task acceptance. |
| ACK lost after a real effect | Mark unknown before reconciliation. Channel confirmation requires the original pre-dispatch absence, continuously valid fixture exclusion and a settled original send plus complete current read. Config needs the analogous boundary, exact identity and full initial payload read. Task needs original-handle client-ID correlation and exact independent root detail. Otherwise remain frozen. The fault injector's hidden successful result is not input to this decision. |
| Exception, timeout, missing lookup or absent read after dispatch | Unknown unless the original operation's no-effect outcome is conclusively established. A momentarily absent object does not prove rollback, exclude a still-pending write or distinguish creation-then-deletion. No new ID, blind same-ID retry, next-step send or success return. |
| Wrong source, changed actor/intent/audience, conflicting or replaced object, incompatible config, deletion | Conflict/closed as appropriate; preserve known identities and existing objects. No automatic adoption, replacement, overwrite or reauthorization of the old attempt. |
| Read unavailable/stale with otherwise current authority | No new effect. Read-only reconciliation may continue under the retained original attempt when a valid observation becomes available; no unavailable-to-absent conversion. |

`unknown` may become confirmed only by the named original-operation evidence in the same live window. That is reconciliation, not revival or a replay. If original settlement cannot be established, keep the step frozen even when a matching object is visible.

### Revisit, edits and no revival

Once an object has been confirmed, retain its identity in memory and read its **current** values on revisit. An authorized display/template or example edit is not evidence that creation failed; do not compare it to the initial payload to decide to recreate. Conversely, an edit before initial confirmation can prevent exact original-payload confirmation; do not overwrite it to make reconciliation pass. Expose current edited/missing/conflicting observations rather than a fabricated pristine completion.

Observed deletion, replaced identity, changed ownership/audience or a terminally closed attempt never reopens creation. Even if a deleted channel path is recreated, an observed deletion invalidates the original binding. Unobserved delete/recreate is another reason the channel ownership premise must exclude all interfering writers; path alone cannot detect it.

Back/skip cause no new effects. A scenario switch can start the separately authorized missing scenario but preserves the prior scenario's objects and retained IDs; switching back reads them. An in-flight or unknown prior attempt is not canceled merely by leaving it. Reload can only re-observe when the server still holds the same valid attempt, not reconstruct it from browser fields.

Loss of that attempt, process restart, copied/restored database, lost source pairing or unknown correlation yields **no local resume** even if Board objects and the config file remain. A newly registered attempt cannot adopt them from matching text/path/IDs. Restore/regrant must not revive an old source capability, send, receipt or authority context. Leave partial objects for separately authorized reconciliation; do not add persisted tombstones to solve this under the config label.

## 7. Observable acceptance matrix — proposed, not run

Use the official local SDK and the actual proposed config component. Tests must observe objects through public SDK reads and the separate config reader; operation counters corroborate missing-step/no-send behavior but never replace those reads. Isolate each negative so it is not already rejected by another mismatch.

| Case | Required independent observation / falsifier |
| --- | --- |
| All four payloads (`U.setup`, `K.setup`) | Literal four IDs/paths/display names/defaults/text; for each authorized selection, one actual channel, one actual typed config and exactly one actual example root with expected owner, user labels, text, `noSync` and no dependencies. Assert audience policy separately; never infer hosted privacy. Unknown/fifth selection makes no operation. |
| Real settings, not echoed fixtures | Create through the component; open a distinct read-only connection; read every configured field. Make a permitted non-default display/template edit with the expected revision and observe it through a fresh reader and coordinator revisit. Failed/stale edits leave the previous complete value. Task body remains independently unchanged. |
| Source and authority isolation | Otherwise identical resources with equal IDs/path/text reject each other's live capabilities. Separately vary tenant, installation, Board source, actor issuer, actor subject, provisioning entitlement, audience and required label right. No unauthorized writes or configuration disclosure; wrong-source data cannot satisfy read-back. |
| Double submit/revisit/switch | Concurrent same-attempt calls produce one set of objects. Revisit and switch away/back retain exact IDs/counts and preserved edits. A fresh unrelated attempt cannot claim existing matching objects. Sibling scenario and foreign objects are unchanged. |
| Definite pre-effect failure at each boundary | Inject before the real channel/config/task primitive; independently inspect absent target step and unchanged earlier/sibling objects. Resume only that missing step with original identity and prove no duplicate or earlier rewrite. |
| Lost ACK after each real committed effect | Discard the actual successful result only after the effect occurred, without exposing it to reconciliation. Independently read channel/config/root and assert later recovery executes only genuinely missing steps. Channel uses the full fixture premise, config uses its actual reader, task uses the retained handle/ID plus root detail. |
| Unknown outcome at each boundary | Make the needed read unavailable, incomplete or uncorrelatable, or keep the original send unsettled. Assert no next send, no new identity and no retry of the uncertain write; inspect actual partial effects and unchanged siblings. Later authoritative read may reconcile only the original live attempt. |
| Channel competitors | Same-profile explicit create, first post and leaked-handle bypass between absence and send; pre-existing path; lost ACK of `created:false` as well as of `created:true`. Acknowledged conflict freezes. Where bypass defeats exclusion and evidence collides, withhold recovery/fixture acceptance; never claim actor/feed or a mutex distinguishes the hidden winner. The existing spike did not run the lost-`created:false` case. |
| Config competitors | Pre-existing equal-content row, competing insertion, foreign source with equal IDs, authorized edit during reconciliation, and a direct-connection bypass of the intended writer. A unique-key rejection cannot count as own creation. Unknown/conflicting read freezes; inability to account for the bypass invalidates the exclusion premise. No config operation grants Board rights. |
| Task correlation | Changed text or label replay under the original client ID, wrong handle/owner/source, missing `posted`, denied/mismatched root and retained edited root. Do not accept SDK deduplication of a changed payload, weaken the generic preparation, or reset a confirmed edited example. |
| Revocation, deletion and no revival | Revoke before dispatch and while paused between steps; revoke/regrant; delete each confirmed object; discard only the attempt while Board/config remain; replace source pairing. Old work cannot send another step, recreate, adopt, or publish under revoked authority. Retained data is not recovery permission. |
| Storage envelope | Inspect the real config schema/rows for configuration-only fields and close/remove owned fixture resources. Test incompatible schema/failed reads as unavailable/incompatible, not empty success. No backup/restart/restore recovery or protected receipts are credited. |

The tests above must distinguish the prior channel-only spike from the new config/task work. If a required root/default/sync/ownership observation is not available through the actual reader, that case is unproved and K.setup remains held; a handler Boolean or fake field is not a replacement.

After separately authorized implementation and independent code review, retain the local plan's focused gates: `npm run typecheck`, `npm run lint`, `npm run build:core`, then `node --test dist/tests/unit/setup.test.js dist/tests/contract/setup.test.js dist/tests/contract/requests.test.js`. Existing generic request contracts remain regression obligations. This document executes none of them and proposes no browser stage or new suite shortcut.

## 8. Tradeoffs and later integration

| Option | Benefit | Cost / decision |
| --- | --- | --- |
| Proposed disposable source-bound SQLite component | Real mutation and independent connection read-back now; ordinary config identity/revision and atomic create-if-absent are explicit. No hosted account or protected evidence store needed. | Extra local-only adapter and cleanup burden; file ownership and fixture exclusion need proof. Does not validate PostgreSQL, production auth or R1. Recommend only for reviewed local K.setup, not an automatic durable upgrade. |
| Wait for the common approved configuration adapter | One implementation/authority composition and less migration work. | K.setup stays held until actual config writes/reads and independent provisioning authority exist. I2h.a's reviewed schema proposal or auth seam alone cannot satisfy that dependency. This is the safe fallback if the additional local adapter is not worth its cost. |
| Constant, test array, echoed draft, example label or Board schema registration | Smaller apparent implementation. | Reject: none establishes independently readable editable Desk template/default configuration. A schema is not a per-space default. |
| Infer channel ownership from path/actor or use an attempt mutex alone | Avoids the fixture ownership work. | Reject under D14: observed collisions/bypass invalidate attribution. No successful local catalog test repairs that provider gap. |
| Store receipts/attempts with config, or silently change grants | Makes recovery/creation appear easier. | Reject: bypasses Q6 or Q7/Q10 and the real authority/permissions gates. |

Keep the local shape compatible with I2h.a's typed space display/template fields, but do not implement a generic multi-store abstraction or copy its roster/session machinery. A future actual approved config adapter must consume its own current authority, resource/epoch binding, expected revisions, schema compatibility and publication guards. Replace the local storage path through an explicit reviewed composition; no dual-write, fallback-to-fixture mode, or equality-based source rebinding.

When that adapter exists, rerun these exact configuration and setup contracts against **its real writes and independent reads**. A field mapping is not an adapter proof. Preserve legitimate stored settings during any authorized migration; never migrate local attempt state, infer missing examples from a template or replay fixture writes. Retire the local-only adapter if it no longer has a distinct fixture purpose. New catalog versions affect reviewed new intent, not automatic resets of already edited spaces.

Durable config adoption additionally owes R1: compatible schema migration/rollback or refusal, backups and restored-state quarantine, independently current authority, old-worker exclusion, reauthorization and deliberate reopening. Restored `ready` flags, a copied database, a fresh timestamp or reused source strings do not establish those facts. Protected cross-restart catalog recovery separately owes the chosen and proved Q6/I3c/R2 branch. A real deployment/provisioner and actor/audience contract require Q7 and authorized provider evidence; local fixture rights authorize no real installation or permission change.

## 9. Decision and evidence ceiling

Recommend reviewing this **local config value/reader plus independent fixture provisioner** boundary before choosing whether to implement it or defer to the common adapter. Required decisions are the four exact payloads, explicit fixture actor/audience/rights and authority lifecycle, the additional local config component's ownership, and a defensible complete fixture writer inventory. None is approved by this document.

A later passing implementation could supply only the catalog `U.setup` cases and bounded process-window `K.setup`. It cannot alone pass whole EV02.local (`U.setup` + `K.setup` + `W.filters` on the integrated tree), EV02.creators, EV02.journey, EV19.templates, EV01/EV19.config, R1/R2, hosted principal isolation, Board-native defaults, effective private creation, durable recovery, real first claim/work, the no-terminal journey, or any milestone. Missing authority, readable config, exact initial effect binding or fixture exclusion keeps the affected case and K.setup open; do not narrow the matrix and call it complete.

**Verification of this artifact:** static source/constraint comparison only. No implementation, tests, browser/provider operations, installation or permission changes, protected evidence persistence, ledger edits, commits or delegation.
