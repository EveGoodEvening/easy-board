# I5al.c — common-configuration alternative

**Independent design proposal; static only.** This document neither authorizes implementation nor awards `K.setup` or selector credit. It compares a consumer of the reviewed common configuration contract with a fixture-only reference model, a supported Board-native alternative, and a new catalog-specific local configuration store. No code, tests, provider/browser operations, ledger changes, commits or delegation were performed.

## 1. Recommendation and evidence

**Keep genuine display/template settings in one common configuration authority. Do not create a second catalog-owned configuration authority to make `K.setup` pass.** Wait for a separately reviewed, real writer/read path and its applicable admission guarantees before claiming configuration provisioning. The dependency is that concrete contract, not a blanket demand to finish all hosted onboarding, Q6, or every I2h.a feature first.

The [I2h.a schema](board-desk-i2ha-plan.md#4-minimal-versioned-schema) already proposes scoped display names and typed templates, expected revisions and authorized projections. Its [rereview](board-desk-i2ha-plan-rereview.md) accepts specifications while explicitly withholding adapter activation: commit-time authorization and independent current authority/exclusion remain separate gaps. Even a configuration-only implementation needs its own authorization/proof-deadline review. The [I2has seam review](board-desk-i2ha-seam-plan-review.md#4-separate-configuration-action-evidence-from-the-legacy-identity-seam) supplies only action-bound authentication evidence; it is not a configuration writer, provisioning authority or commit permit. “Reviewed common authority” must not be shortened to “implemented and usable.”

While that dependency is absent, a bounded **Board provisioning/reference experiment** can clarify channel/example mechanics after separate authorization. It cannot supply a missing real configuration object. A fixture preloaded with catalog constants, a mutable test Map, or a task whose label is called a default would not turn that experiment into `K.setup`.

Controlling evidence:

| Source | Established boundary |
| --- | --- |
| [I5a local plan §3](board-desk-i5a-local-plan.md#3-a3-catalog-and-process-window-recovery-a-5ac) and [catalog review](board-desk-i5a-local-plan-review.md#catalogrecovery--preconditions-before-implementation) | Actual channel, separate genuine config/defaults and one example; original-process reconciliation; independently approved provisioning authority; no adoption by path; preserve edits and stop unknown effects. The catalog cut remains held. |
| [Catalog capability evidence](board-desk-i5a-catalog-capability-evidence.md) | Board 0.57.0 has explicit channel creation and labeled tasks, but no established per-space configuration/default writer/read contract. Channel creation has no submission ID. Existing `AccessConfig` is not a display/template store. Label permission is separate from read/post. |
| [Channel spike](board-desk-i5a-channel-spike-evidence.md) | Six controlled local cases, no configuration or task prototype. Same-profile rival creation produces the same path/actor evidence; a leaked handle bypasses the provisioner. Lost-ACK advancement depends on a fixture exclusion premise, not Board attribution. The spike did not test loss of a rival-induced `created:false` acknowledgement. |
| [I2h.a scope and settings](board-desk-i2ha-plan.md#1-decision-and-scope) | Genuine configuration is in scope; Board attempts, trusted creation bindings, recovery receipts and outboxes are not. Settings do not create a Board channel or grant rights. |
| [Delivery catalog and registry](board-desk-delivery-corrections.md#proposed-a-5-catalog-t-p3-02) | Four scenarios, one example each, explicit approved creation audience. Whole `EV02.local` still needs `U.setup`, `K.setup` and `W.filters`; process-window work is not `EV19.templates`. |

## 2. Alternatives: risk, reversibility and reuse

| Alternative | What it can honestly establish | Main risk / prerequisite | Reversibility and reuse | Disposition |
| --- | --- | --- | --- | --- |
| **Wait for the common configuration authority; make setup its client** | Real versioned display/template/default settings, plus separately attributed Board effects. No duplication of policy or settings truth. | The authority is reviewed in design, not activated. Its schema does not yet establish new-space provisioning or exact ambiguous-write attribution. Shared admission and applicable timing guarantees must be proved, not borrowed from the auth seam. | One settings schema/read policy reused by later space settings and onboarding. Setup can be disabled without migrating settings into another store. Partial Board effects still require a stop, not rollback by assumption. | **Preferred architecture.** Request a narrow common-configuration/provisioning review rather than quietly activating the blocked adapter. |
| **Fixture-only provisioning/reference model** | In an explicitly controlled fresh fixture, independently observe real common-config values and exact Board objects under retained references. Before a real config implementation exists: Board capability evidence only. | Ownership of a backend does not enforce exclusion. A fixture-supplied reference proves nothing unless its origin, source and continuity are verified. Pre-provisioning does not exercise installation or recovery. | Disposable Board resources and process references; no deployed migration or persistent attempt state. Reuse the literal catalog, read oracles and failure classifications, not the fixture's trust premise as production authority. | Acceptable **bounded research/partial contract candidate**, not a fallback config store or completed setup. |
| **Supported Board-native settings and operation contract** | Potentially one provider's genuine settings/read/default contract with native revisions and effect lookup. | No such complete contract is established by the pinned evidence. Channel actor/path and schema registration are insufficient. Settings storage alone does not fix ambiguous channel creation. | Avoids a second Desk settings backend if supported, but ties behavior to a documented provider contract and its compatibility lifecycle. No claim of portability or durability without evidence. | Capability-gated alternative, not an available implementation plan. |
| **New separate local config seam for the catalog** | Could establish real process-local configuration only if it is an actual reviewed writer/reader used by the setup consumer, not a test double. | Duplicates scope, access, revisions, lifetime and recovery semantics; still leaves channel attribution and bootstrap unresolved. A passing Map test is not an authority proof. Later migration risks two conflicting sources of settings truth. | Easy to delete only while purely disposable. Once a caller relies on it, replacement requires explicit migration and retirement; it cannot silently become the common store. | **Reject as the default next step.** A separately justified alternative would need the same real-state and authority evidence, plus a removal/migration boundary. |

Waiting does not block the independent pure observation/filter cut or authorize changing its behavior. It also does not require resolving Q6 merely to store genuine settings. Conversely, avoiding Q6 does not justify storing a setup journal in configuration.

## 3. Smallest trustworthy slice and its evidence ceiling

There are three different deliverables; do not rename the smaller one as the larger one.

1. **Available evidence today:** the recorded channel experiment. A later channel/example-only experiment can improve capability evidence, but still has no real config/default oracle. No `K.setup` completion.
2. **Smallest useful `K.setup` subcase, after a real common-config writer exists:** one fresh `bug` selection, one genuine scoped config/template, one explicitly created channel and one labeled example. Retain the acknowledged original references and independently read all three. Include a wrong-source/reference control and an unknown-effect control that forbids the next send. This is a proposed named observation/reference subcase, not the full registered key or an implicitly authorized scope reduction.
3. **Smallest candidate for the full registered `K.setup`:** that same narrow non-UI consumer across all four frozen catalog selections, plus the process-window failure/revisit/conflict matrix in §7. No route, generic settings UI, durable setup recovery, worker, integration or private-space grant system. A single scenario, acknowledged-only happy path or pre-provisioned reference model does not replace the full matrix.

A **reference-mode** fixture provisions through real approved writers, retains their exact acknowledged references in memory, then invokes a separate setup reader. Its output is “these referenced objects were observed,” not “this setup invocation created them.” It never searches for objects by actor, title or label. It can exercise reference validation and edit preservation but cannot earn creation/failure-recovery cases that its reader never performs.

A **provisioning-mode** consumer must itself exercise the real channel/config/example boundaries. This requires the additional new-space authority and correlation review below. No configuration implementation is established by this proposal; until one is available, even the configuration-bearing reference subcase stays pending.

## 4. Configuration and independent read-back contract

### One settings schema, not a setup journal

Reuse the [reviewed common value shape](board-desk-i2ha-plan.md#concrete-configuration-values-and-access):

- Exact installation/realm/Board and configuration source/resource/incarnation binding; canonical `spaceId`; authoritative revision.
- Display `{spaceId, displayName}`.
- Template `{version: 1, scenario, defaultKind, exampleText}`, or explicit `null`. The default label pair is the fixed key `kind` and that template's `defaultKind`; it is not inferred from a task label.
- Scope/audience policy is independently authorized configuration. Board rights remain separately current, source/principal-bound evidence, not a timeless grant cached in the template.

These are genuine editable settings. They must not gain `setupCompleted`, `lastAttempt`, example-root IDs, creator provenance, pending sends, effect receipts or retry counters. The common installation bootstrap/recovery reference is specific to that installation lifecycle; it is not a spare field for catalog operation recovery. Original setup attempts, task submission IDs and established object references remain process-local as in I3b.

The following payloads reproduce the I5a candidate rather than introduce another catalog. The non-bug paths/values and all sample copy still require catalog approval; this document does not assign an approved catalog version.

| Scenario | Canonical space | Initial display | Template/default | Initial example text |
| --- | --- | --- | --- | --- |
| `bug` | `work/bugs` | 修 bug | `scenario=bug`, `kind=bug` | `Describe a mobile layout issue in the sample app.` |
| `feature` | `work/features` | 做需求 | `scenario=feature`, `kind=feature` | `Describe a color-theme preference for the sample app.` |
| `security` | `work/security` | 修安全漏洞 | `scenario=security`, `kind=security` | `Triage a fictional security report for the sample app.` |
| `question` | `work/questions` | 答疑 | `scenario=question`, `kind=question` | `Explain how to read the sample app's status page.` |

The frozen attempt includes the reviewed catalog version, exact values, target, original actor/principal/profile/handle, configuration binding/revision, approved audience and source-bound rights. It cannot silently substitute a newly selected scenario or updated template after any effect.

### Read each actual authority, not the provisioner's result

| Object | Required independent read and assertion | Insufficient substitute |
| --- | --- | --- |
| **Real config/defaults** | A separate authorized common-store read path, using an independent client/connection where the implementation supports clients. Query the exact binding and canonical space; read actual display, template version/scenario/defaultKind/exampleText, current revision and separately authorized policy. Compare literal expected values and the retained source/identity. The read must not receive the intended template as its result or fallback. | Catalog constants, a submitted draft, the writer's returned payload, a seeded test-only array/Map, an auth-action context, or reading the example's labels. |
| **Channel** | Use the original acknowledged `created:true` operation, or a separately proved attribution contract, then independently enumerate `channels()` through its documented terminal page with current read authority. Bind the exact source/path. For initial absence, a prefix hit/miss or first page is not enough. Channel counts corroborate state, not ownership. | A matching path or `channel.created.by`, a mutex, `created:false`, or a post that implicitly makes the path. |
| **Example** | Use the original handle-scoped submission ID with `posted(id)` to reconcile its root; independently read that exact root via `thread()`. Check the actual canonical channel/root, task kind, owner/actor facts exposed by the SDK, text, exact labels, `noSync:true` and no dependencies. Read task enumeration independently to prove one example rather than trust a returned count. Preserve existing I3b lookup/detail guards. | Receipt alone, matching text/title/label, a lookup on another handle, task ownership as human identity, or a newly generated ID after uncertainty. |
| **Audience/authority** | Read the exact current fixture-approved audience/policy and separately evidenced source/principal rights before effects. State explicitly that this is a bounded local authority model. Any claimed effective provider audience needs its own actual provider oracle. | `noSync`, local profile separation, default public visibility, or “admin” as a Board manager/grant permission. |

The catalog consumer derives the example's frozen label/text from the confirmed real template version, then independently checks the created root. This establishes the catalog example contract, not automatic defaults for every generic I3b request. Do not add a public generic-label argument or alter unrelated request semantics.

To distinguish real settings from seed echoes, use the real configuration writer to change display and template `exampleText` to non-default values under an expected revision, then read from a fresh reader. After completion, edit the example independently and prove config/defaults remain distinct and unchanged. An absent or `null` template stays absent/unconfigured; it must not trigger catalog fallback. Wrong scope/version/default or failed reads cannot become a successful setup observation.

A confirmed revisit reads **current** values under retained exact identities; it does not require original content equality or reset legitimate edits. Before initial confirmation, a changed payload is unresolved/conflicting and cannot be blessed as an edit by guesswork. If configuration changes between confirmation and an unsent example, stop that frozen intent instead of silently using stale or substituted defaults. Once completed, later config edits do not recreate or synchronize the example.

The current common proposal has canonical space IDs and revisions, not a demonstrated immutable per-space incarnation or operation-result lookup. Canonical IDs alone cannot prove continuity after deletion/replacement. Require a supported identity/continuity contract or a stated, verified fixture interval excluding replacement; otherwise freeze. Reading matching values later is not permission to adopt a recreated object.

## 5. Provisioning authority, bootstrap and fixture exclusion

### Separate the authorities

1. **Installation authority:** the common design's independently approved initial bootstrap, existing current administration, last-admin recovery and restore are distinct operations. Setup is none of them. No first visitor, ordinary OIDC identity, environment-named admin, restored row or Board profile can bootstrap an installation.
2. **New-space authority:** approve an exact not-yet-created path, installation/Board/source, scenario and audience before the first effect. Name the trusted server/fixture provisioner and the exact allowed change. Existing `space.configure` targets canonical existing identifiers; its action context does not itself authorize creating a new approved-space entry. Adding a new-space transaction to the common writer requires focused review, not an implicit overload of configuration update.
3. **Board authority:** require the exact already-approved read/post rights for explicit channel creation and the separate label right for the example. No request-supplied approval, sibling-space rights, owner/manage/grant escalation, extra wildcard scope or private-channel protocol to make the case work. If the narrow rights are absent or unproved, that write stays blocked.

For the bounded fixture, the trusted constructor may supply independently approved local authority facts and create an already-configured installation through the real common authority. Those facts are test inputs to a declared local model, not hosted authorization evidence. Genuine template/default state must still be created and read through the real settings implementation. Pre-provisioned installation/space policy must be labeled as such; it is not the clean-team journey.

Only an explicitly approved **nonrestricted fixture audience** is a candidate for this small cut. “Nonrestricted” does not mean silently public. Record the exact audience and evidence limit. Do not use `private:true`, grant calls or create-then-tighten; restricted-at-first-write behavior remains with I5c/Q10.

Recheck authority before every actual dispatch and on resume, with the common writer enforcing its own current credential/role/revision/admission checks at the approved transition. An earlier read or config-action context is not a transferable permit. For the local model, define the no-gap check/use interval explicitly; a future shared implementation needs an enforceable counterpart. Changed actor, binding, audience or rights stops the attempt rather than rebinding it.

### Fixture exclusion is an explicit premise, not an SDK feature

The channel spike falsified the claim that a closure or mutex constrains other SDK handles. Any fixture-only lost-channel-ACK recovery needs all of the following over the entire authorized absence-read → dispatch → independent reconciliation interval:

- A fresh official `local({memory:true})` backend with the owner retaining every reference. The spike found that a second `board({backend})` is rejected, but `root.as(...)` creates competing write-capable handles; that distinction does not grant exclusivity.
- An inventory of every handle, profile, implicit-post path, direct backend access, fault hook and asynchronous job. No unaccounted scheduler, watcher, sync process, concurrent request or externally shared store.
- A target-bound dispatcher that admits one frozen attempt; fixture controls may create competitors only in explicitly nonexclusive negative schedules. Reader handles are trusted references, not assumed technically read-only merely because called readers.
- A complete current authorized absence read and complete current reconciliation. Loss of authority, source identity, observation coverage or writer exclusion invalidates attribution.
- An explicit trusted-code envelope: the outer fixture can deliberately bypass the dispatcher. The experiment proves behavior under enumerated schedules, not leak absence or resistance to arbitrary same-process code.

Apply the same scrutiny to configuration writers if exclusion is used instead of native config operation attribution. A common-store expected-revision CAS can reject stale writers, but equal resulting values alone do not prove which writer won. No inferred exclusive writer for either store. No “private fixture” assertion without the actual inventory and adversarial controls.

## 6. Process-window state and unknown-effect stop

The consumer needs a small in-memory per-selection attempt, not a persisted workflow: frozen intent; current authority binding; known channel/config/example references; and each step's unsent, acknowledged/independently confirmed, uncertain or conflicted status. Serializing a duplicate call to this same attempt is useful but confers neither cross-writer uniqueness nor durable recovery.

A candidate order is **admit → establish current absence → explicit channel create/read → real common config create/read → example create/read**. Earlier fixture installation policy approval is a separate prerequisite, not a grant inserted mid-attempt. Changing that order does not create a cross-store transaction; it must still obey audience-before-first-write and stop after unknown effects.

| Boundary | Allowed continuation | Mandatory stop |
| --- | --- | --- |
| Known pre-dispatch failure | After fresh authority/absence checks, send only the still-unsent original step with its frozen identity/payload. | Do not classify a thrown error after SDK/store dispatch as “no effect” merely because there is no receipt. |
| Channel acknowledged `created:true` | Confirm the exact source/path independently before config. | Missing/conflicting/unreadable result; `created:false` even for the same profile; any unproved identity continuity. |
| Channel acknowledgement lost | Advance only with separately established native attribution, or the fully stated fixture exclusion premise plus pre-dispatch absence and independent current presence. | Otherwise freeze: no config, task, second channel call or new attempt ID. A same-actor event is not an alternative proof. |
| Common config acknowledged | Independently read the actual exact settings/version and bind them before the example. | Wrong scope/default/revision, incomplete object, authority loss or conflicting result. |
| Common config acknowledgement lost | Reconcile only through a supported exact operation/identity contract or a proved controlled writer interval. Read through the independent store path. | Same values at a canonical key are insufficient with competing writers. No marker in config, blind create/update or automatic rollback to infer success. If the common contract cannot classify the effect, stop the example. |
| Example acknowledgement lost | Reconcile the original handle/ID and exact independent root under existing I3b rules. | Lookup failure, absent/unavailable/inconsistent detail or payload mismatch cannot reopen a sent attempt. No new ID or duplicate example. |
| Complete, revisited in the same retained attempt | Read current confirmed objects and preserve legitimate edits. Scenario switching uses that scenario's separately retained references; previous objects remain untouched. | Observed deletion/replacement, changed binding/audience, or lost attempt cannot trigger reconstruction, replacement or adoption by matching bytes. |

Ambiguity is an outcome, not success and not confirmed rollback. It stops every later effect in that attempt. A page or reader failure is not evidence of absence. The reference-mode reader never upgrades matching observations into proof that it performed creation.

Do not persist the attempt, submission-to-root association or a durable “setup done” record. Process/attempt loss with Board/config objects retained makes automatic continuation unavailable. Configuration durability, if separately proved, does not preserve creation attribution. Restart/restore recovery of that attribution remains outside this cut and outside any configuration-only exception to Q6.

## 7. Prospective tests and rollback evidence

**Nothing in this section has been run.** The existing spike is channel-only evidence. Review the concrete writer and authority design before authorizing these cases. Independent object reads are the oracle; send counts are supporting assertions.

| Case | Required actual-state evidence |
| --- | --- |
| Four catalog selections | For each approved literal payload, independently read one canonical channel, genuine config/defaults with source/revision, and one exact example root/owner/text/labels/`noSync`/dependencies. Separate authority/audience observations from privacy claims. A missing real config implementation leaves this case unimplemented, not skipped-as-passing. |
| Config is not a constant or task projection | Real writer changes non-default display/template text; fresh reader observes the new revision/values. Example editing does not alter configuration. Missing/null/foreign config never fills itself from catalog or example labels. Preserve the common store's own independent-client/persistence oracles; do not claim them from setup. |
| Same-attempt double submit; revisit; scenario switch | Concurrent duplicate submission yields one confirmed object set. Revisit retains exact references and current edits; changing selection creates only the other authorized scenario. Independent counts and reads prove previous/sibling/foreign objects unchanged. |
| Before-effect failure at each supported step | Real prior steps remain; failed step is genuinely unsent. Fresh authorization allows only that missing step with original frozen intent, not restart-from-zero. |
| Lost acknowledgement after each real effect | Inject only after the actual writer applies the effect, discard its result from reconciliation, then read independently. Demonstrate the qualifying attribution/exclusion proof and continuation to only the next missing step. Where proof is absent, require frozen state and zero later writes; that negative is not a passing positive recovery case. |
| Competing channel creation | Pre-existing target; another-profile and same-profile explicit creation after absence; competing first post; leaked handle; loss of the resulting `created:false` response. Each must freeze without config/example writes or adoption. The last schedule extends rather than misstates the recorded spike. |
| Competing configuration effects | Same exact key and same payload from a rival writer, stale revision, replacement/deletion and unavailable read. Either the real store supplies exact attribution or the attempt freezes. CAS/value equality alone must not pass attribution. |
| Isolated authority/intent negatives | Change exactly one otherwise-valid actor, source, installation/Board, audience, right, catalog value or authority revision. Pause before each effect, revoke the applicable authority, then resume and assert no next effect. Fixture authority inputs are not real-principal/hosted ACL proof. |
| Unknown/missing example outcome | Original `posted`/detail unavailable, foreign root or changed unconfirmed payload; no resend/new ID. A later exact confirmed read may reconcile only the original attempt under current authority. |
| Deletion and attempt loss | Observe deletion with original references retained; separately drop only the process attempt while retaining actual Board/config objects. Matching path/actor/content must not recreate or resume. Test unproved replacement continuity as conflict, not an edited success. |
| Rollback/disable boundary | After channel-only and channel+config partial effects, disable further provisioning. Independent reads show actual surviving objects and preserved edits, with no compensating deletes or config resets. Known-no-write failures change no target/sibling object. Incompatible common config schema refuses use rather than seeds fallback data. |

**Rollback means stopping safely, not undoing a distributed transaction.** A failed later step does not authorize deleting an acknowledged channel, overwriting edited settings or canceling a real example. This design needs no automatic compensating-write path. Keep partial effects explicit and require separately authorized reconciliation rather than pretend the installation returned to empty.

Owned disposable fixtures may close and discard their entire backend/config test resource after collecting evidence. That cleanup is not product rollback and must never delete an externally supplied or retained shared store. Feature rollback can remove the setup writer while leaving genuine common settings intact; unknown attempts must not resume under old code. Common schema migration/rollback remains the common authority's responsibility, including explicit incompatible-version refusal. No restart/restore acceptance is inferred from disposing an in-memory fixture.

When implementation is separately approved, the focused setup gate remains the plan's actual `tests/unit/setup.test.ts`, `tests/contract/setup.test.ts` and any affected `tests/contract/requests.test.ts`, plus the common writer's own relevant contract checks if it changes. Preserve existing I3b caller guards. This proposal runs none of those gates and introduces no fake file, placeholder test or narrower acceptance selector.

## 8. Board-native alternative: evidence needed before selection

A supported native alternative must identify the pinned **public** write and independent read operations for real per-space display/template/default settings, exact source/scope/object identity and revisions, create-vs-existing behavior, edit preservation, absence/currentness and permission semantics. Show how the setup consumer actually uses those settings. Merely storing JSON in a task/message or registering an immutable JSON schema does not establish a supported settings/default authority.

Separately establish channel/config/example effect attribution under acknowledgement loss, including the same-profile competing-writer controls. If the native channel API still cannot attribute an ambiguous create, its use remains freeze-only outside the explicit fixture exclusion premise. Do not invent an operation parameter or event field absent from the supported contract; private backend/log inspection is not an independent public read-back seam.

The contract must fit the already approved narrow rights and audience; no manager/grant escalation, hidden ACL mutation, local-profile privacy claim or public-then-tighten creation. A genuine native setting is still not a protected setup receipt. Do not introduce Board-stored creator bindings, attempt journals or recovery markers under a “configuration” label, and do not decide Q6's protected Board-native branch here.

No complete native contract meeting these conditions is established by the inspected evidence. New documentation/capability proof could change that disposition; a candidate API name or matching actor/path cannot.

## 9. Handback

**Preferred next design review:** the smallest real common-configuration writer/read contract usable by I5a, with explicit new-space authority, settings identity/continuity and ambiguous-write treatment. Keep the catalog consumer separate from policy/bootstrap machinery; reuse one settings schema and the existing request-attempt safeguards.

**Optional parallel design direction, not implementation authorization:** the explicitly bounded fixture reference/provisioning model above. It is useful only while its real-state prerequisites and evidence ceiling remain visible. With no genuine config writer, report Board capability work and keep configuration-bearing `K.setup` pending; do not create a substitute store solely to get a green test.

No `K.setup`, whole `EV02.local`, `EV01.config`, `EV02.creators`, `EV02.journey`, `EV19.templates`, private-space, hosted authority, durable recovery or milestone acceptance is awarded. The A-5 example is not the A-8 first manually submitted request and cannot supply first-claim/work or normal-Home evidence. Q6/Q7/Q10 and their owning cuts remain unchanged.
