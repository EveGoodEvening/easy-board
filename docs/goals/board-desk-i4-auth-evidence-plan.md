# Board Desk I4 candidate A — local authentication observation plan

**PLAN ONLY; independent review required before implementation.** Baseline: verified LC.create/LC6a commit `8aa4e4302f7df6b90084de4e8b7cab005624e6c9` (`8aa4e43`). This cut supplies a real, server-only observation of the original credential and checked command intent. It is not a command handler, confirmation service, approval action or acceptance authority.

Controlling inputs: [I4 command-surface analysis §4](board-desk-i4-command-surface-plan.md#4-candidate-a--real-local-auth-evidence-no-action-facade), [independent review A and caller gates](board-desk-i4-command-surface-plan-review.md#a--real-auth-evidence-not-confirmation), the three required fixes in the [independent auth-plan review](board-desk-i4-auth-evidence-plan-review.md#required-plan-fixes), [I4a plan §§2–5](board-desk-i4a-plan.md), [converged I4a code review](board-desk-i4a-code-rereview.md), and [ledger iterations 239–250](board-desk.md#iteration-log). The source acceptance clauses and [P3 correction registry](board-desk-delivery-corrections.md) remain controlling; this document changes none.

The ledger records A as the next bounded planning cut, B's separate cancellation-observation investigation as complete, and LC.create/LC6a review convergence followed by the coordinator's static/core, 800 focused compiled and 103 serial gated Chrome passes. Those are **attributed prior results**, not runs or I4 credit from this document. No further B probe is proposed. The landed shared create/reply callers below replace the pre-Home reply-only anchors in the earlier analysis.

## 1. Exact scope and existing seams

| Path / symbol at `8aa4e43` | Consequence for this plan |
| --- | --- |
| `src/server/auth.ts`: `authCore`, `checkMutation`, `readActive`, `createAuth` | `checkMutation` checks the action's CSRF against the supplied credential, then `readActive` reads that credential's realm-scoped key and strictly checks expiry. Public `authenticate` and `authenticateMutation` return identity only. Keep those outputs and the existing login/rotation/revocation behavior unchanged. |
| `src/server/auth.ts`: `AuthLifecycle`, `AuthStoreBinding`, `StoredSessionContext` | Realm is tenant/installation/issuer/audience. Binding additionally names Board/resource/store incarnation. `readSession` is a trusted current read; its returned row has no independent binding or generation field. An opaque context is not a session ID, serialized proof or string to cast into policy. |
| `src/server/space-settings.ts`: `Options.sessions`, `settingsCore`, `stageAdmission` | Existing local composition already pairs the lifecycle with synchronous `inspectCurrentSession(context)`, checks exact binding identity and resolves the current row after asynchronous auth. Reuse this narrow owner/resolver pattern, not its settings rows, used-context sets or mutation authority. |
| `tests/support/auth-lifecycle.ts`: `mapAuthLifecycle`, `inspectCurrentSession` | Existing session fixture resolves only its own exact current row context, including row replacement, epoch and exact-subject generation. It already supplies the resolver needed here; do not change it into a confirmation store or add another session implementation. |
| `src/server/access.ts`: `VerifiedSubject`, `authorizeSpaceAction` | Identity is not current team membership. Team eligibility, roster, audience, approvers and actual Board-space rights remain independent conjuncts. `approve` is required for approve, deny **and answer**; admin is not an implicit approver. |
| `src/server/command-policy.ts`: `CommandPolicyEvidence`, `evaluateCommandPolicy`, `commandBindingDigest` | `mutation.subject` needs `VerifiedSubject`, not `AuthenticatedIdentity`. The evaluator checks supplied windows, steps and bindings; it neither acquires evidence nor accepts, consumes, invalidates or dispatches anything. Leave it unchanged. |

**Proposed implementation footprint, only after adoption:** add the supplier and its declarations in `src/server/auth.ts`; add its actual consumer cases, private owner-fault probes and conditional composition fixture in `tests/contract/auth.test.ts`. No new implementation file or dependency. `AuthLifecycle`, `AuthStoreBinding`, config contexts, policy/access modules, existing test support, routes, renderers/controllers, Board adapters, manifests, schemas and migrations remain unchanged. Existing callers retain their fences and identity-only APIs.

No production consumer is wired. The new direct consumer is the auth contract test, which combines genuine local auth with explicitly conditional non-auth evidence. If implementing the supplier requires changing the lifecycle contract, inventing an inspector over retained identities, or changing a transport/caller contract, stop and replan that boundary rather than widening A silently.

## 2. Proposed server-only API

All names below are proposed additions to **`src/server/auth.ts`**, not existing APIs. `AuthOptions`, `AuthLifecycle`, `AuthStoreBinding`, `StoredSessionContext` and `AuthenticatedIdentity` retain their existing meanings. `CommandSessionSource` and `CheckedCommandStep` can remain module-private; export the factory and observation type only.

```ts
interface CommandSessionSource {
  readonly lifecycle: AuthLifecycle;
  /** Exact expected binding from trusted construction, not request data. */
  readonly binding: AuthStoreBinding;
  inspectCurrentSession(context: StoredSessionContext): {
    readonly binding: AuthStoreBinding;
    readonly identity: SubjectId;
    readonly expiresAt: number;
  } | undefined;
}

type CheckedCommandStep =
  | { readonly step: 'initial';
      readonly checkedAction: `decision-initial:${'approve' | 'deny' | 'answer'}` }
  | { readonly step: 'confirm';
      readonly checkedAction: `decision-confirm:${'approve' | 'deny'}` }
  | { readonly step: 'dismiss';
      readonly checkedAction: `decision-dismiss:${'approve' | 'deny'}` }
  | { readonly step: 'cancel'; readonly checkedAction: 'task-cancel' };

export type CommandMutationObservation = AuthenticatedIdentity & CheckedCommandStep & {
  readonly sessionRef: string;
  readonly observedAt: number;
  readonly validUntil: number;
};

export function createCommandAuthenticator(
  options: AuthOptions,
  source: CommandSessionSource,
): {
  authenticateCommandMutation(
    token: string | undefined,
    action: string,
    csrf: string | undefined,
  ): Promise<CommandMutationObservation | undefined>;
};
```

`source` is the independently selected session owner at server construction. Its lifecycle must be the **same object** as `options.lifecycle`; its expected binding must be the **same object** as that lifecycle's binding. Its inspector is the actual owner resolver, not a callback that merely returns the row just read. Ordinary local cases use the existing `mapAuthLifecycle` lifecycle and inspector directly, with `binding: store.lifecycle.binding`. A4's labeled existing-owner fault wrapper and A7's delegating inspector probe are private test instruments; neither resolves contexts independently. A future adapter without this current exact-context resolution cannot use the seam by supplying an identity echo.

The method accepts a string because runtime admission must reject unsupported labels, as the existing config authenticator does. The trusted server call site, including the conditional consumer fixture, selects it from its actual operation/step independently of candidate step/actor assertions, never from a browser assertion of what was checked. The method derives both returned fields from this closed table:

| Accepted action | Returned step | Semantic limit |
| --- | --- | --- |
| `decision-initial:approve`, `decision-initial:deny`, `decision-initial:answer` | `initial` | Policy independently checks request kind, entitlement and protection. |
| `decision-confirm:approve`, `decision-confirm:deny` | `confirm` | Authentication alone says nothing about a challenge or its availability. |
| `decision-dismiss:approve`, `decision-dismiss:deny` | `dismiss` | Valid authentication; policy returns ineligible, not cancellation. |
| `task-cancel` | `cancel` | Distinct intent; only a conditional cancellation predicate is evaluated here. |

Reject empty/unknown/case- or whitespace-altered labels, `create`, `reply`, config actions, and confirm/dismiss for `answer`, even if generic `csrfToken` can mint a token for the string. Do not add an independent caller-supplied step or actor parameter. No supplier method accepts an `AuthenticatedIdentity`, a prior observation, a policy result, a raw stored context or an asserted session reference in lieu of the credential.

## 3. Acquisition, source ownership and observation time

### 3.1 Construction and current-source checks

Construction pins the exact lifecycle object, expected binding object, inspector, clock and trusted realm scalars. Keep three checks distinct:

- Compare binding tenant/installation/issuer/audience against `options`, one field at a time.
- Require `source.lifecycle === options.lifecycle` and `source.binding === source.lifecycle.binding`; a distinct equal-scalar binding still fails identity.
- Validate nonempty Board/resource and a positive bounded bigint incarnation using the existing signed-64-bit convention. `AuthOptions` has no independent Board/resource/incarnation values to compare. A correctly paired registration with different valid values is a valid different registration, not a constructor mismatch.

Snapshot all seven binding scalars without freezing or modifying the caller's objects. A construction mismatch throws a generic configuration error without credential or binding details.

For this local seam, the inspector and clock are synchronous, non-reentrant, side-effect-free owner reads, as required by the existing settings admission pattern. The trusted clock must not rewind. Inspection returns owned plain values, not callbacks/getters into mutable rows; it may not invoke work that changes the lifecycle during admission. These are source requirements, not properties the TypeScript signature proves. An async or remotely current inspector needs a separate contract, not an immediate-return wrapper over a cached row.

On each acquisition, before auth work and again after its await, compare the captured registration object's `lifecycle`, `binding` and `inspectCurrentSession` slots to their pinned identities; require the captured lifecycle's exposed `binding` still to be the pinned binding; compare all seven fields of that **same binding object** against their captured scalar values. A slot replacement or same-object scalar drift returns no observation. These checks concern the supplied objects, not an unrelated caller variable reassigned to another registration. No fallback to a new store, changed realm or replacement authenticator within the call. Do not confuse this with a config-policy revision check.

The exact source is also checked through the returned row's context, not merely by constructor equality. After `checkMutation` returns a row, resolve **that exact `record.context`** through the captured owner inspector. Require:

- a current result whose binding is the pinned binding object, with unchanged captured binding fields;
- exact issuer/subject agreement with the checked row, including the configured issuer;
- the same finite expiry as the checked row; no refreshed deadline or replacement identity;
- a well-formed subject and a finite trusted time strictly before expiry.

The inspector owns context-to-row/source resolution, exact row incarnation, epoch and subject-generation currentness. The supplier owns expected-source/binding comparison, returned identity/deadline agreement, checked action and final time validation. Neither the type nor a bigint alone proves any of these. A retained foreign or replaced row context must not resolve even if another live row has identical identity and expiry.

This adds **no second lifecycle**: no session rows, generation counter, token lookup cache, consumed-context set, or revocation state is maintained by the supplier. The existing session owner is authoritative. `AuthLifecycle` and its methods do not change.

### 3.2 One credential and a bounded observation

1. Admit the closed server-selected intent and pinned source.
2. Call the existing `authCore.checkMutation` with the **original incoming credential**, the admitted action and its submitted CSRF. Do not call read-only `authenticate` and wrap its identity. Do not capture a successor credential after rotation or read a mutable cookie source again.
3. After `checkMutation`'s existing post-read clock check succeeds, synchronously resolve the returned row context as above. Then sample the captured `options.now` clock **again** for this observation; require finite Unix seconds and `time < expiresAt`. Do not reuse `readActive`'s earlier sample. There is no await or external callback between the final synchronous validation/time sample and producing the observation.
4. Return owned, frozen plain data: installation, copied exact identity, derived step/checked action, non-bearer reference, `observedAt: time`, `validUntil: current.expiresAt`. The interval is `observedAt <= evaluationTime < validUntil`. No new TTL, skew allowance or sliding expiry; the ceiling is the stored session deadline, not a fresh ID-token or login deadline.

The final resolver matters: `mapAuthLifecycle.readSession` can extract a row before its `after('read')` barrier settles. Rotation, revocation or same-key row replacement while that read is held must make the extracted context fail resolution. Do not fix this by taking a second identity-only read or silently adopting the replacement row.

`undefined` means no auth observation. Preserve `AuthStorageError('unavailable')` and `AuthStorageError('unknown')` as errors, and propagate unexpected source failures; do not convert uncertainty into absence, success or replacement login. The supplier performs reads/inspection only, never `saveLogin`, `takeLogin`, `issueSession` or `revokeSession`.

This proves local observation currentness only. The existing synchronous inspector is not a distributed transaction or a production revocation fence. A previously returned object does not become revoked in place; no caller may cache it as a permit, restamp it with a later time, or substitute it for a new acquisition at a later boundary.

### 3.3 Non-bearer reference and incarnations

Use one ephemeral random namespace per **command authenticator instance**, created as `randomBytes(32).toString('base64url')` with the already available primitive, held only in its closure. It identifies this supplier/source registration incarnation, not a user or command. There is no per-session registry or persisted ID. Reuse the same factory instance for observations that are meant to share an immutable decision binding.

Pin the encoding rather than reusing a storage key or config context:

```text
scopeTuple = [
  "desk-command-session:v1", supplierNamespace,
  tenantId, installationId, issuer, audience,
  boardId, resource, incarnation.toString(10)
]
sessionRef = "desk-command-session:v1:" +
  HMAC-SHA256(key = base64urlDecode(checkedOriginalCredential),
              message = UTF8(JSON.stringify(scopeTuple))).hex
```

Only derive it after successful acquisition. Do not include action, step, time, challenge ID, decision text or submission ID: those would break same-session immutable decision equality across initial and confirm. Do not derive it from subject, email, profile, the realm-scoped storage digest or `String(context)`.

- Same live credential under the same supplier retains its reference across reads and all admitted intents.
- Independently signed-in live sessions for the same subject differ. Actual rotation yields a different reference; the original credential fails subsequent acquisition.
- Distinct supplier/source registrations differ even when textual store coordinates coincide. Binding mismatch must still **refuse**; a different reference alone is not a rejection oracle.
- A new supplier instance, restart or store-incarnation replacement does not inherit old decision bindings. Reacquire/review under the new owner; no cross-worker or restart continuity claim. The random namespace is not a new login lifecycle, confirmation identity, restore fence or durable secret.
- Exact row incarnation is checked by the inspector. The reference names the credential within the pinned supplier/store incarnation, not an exposed storage-row ID. A held old row cannot be upgraded to a replacement; any later acquisition must independently check the then-current row.

The namespace, credential, CSRF, lookup key, `StoredSessionContext`, inspector and source object never appear in returned evidence, errors, logs, URLs, HTML or wire fields. The prefixed reference is not even shaped like the current 43-character bearer credential; no API accepts it as authentication. It remains server-only correlation data, not a signature proving observation provenance. Plain-object copying or a TypeScript cast grants no trust.

## 4. Exact join into unchanged I4a

Auth must **not** return `CommandPolicyEvidence['mutation']` directly: that requires current team proof. No `teamMember: true`, role, approver, Board grant, channel, issuance, cutoff or link default is supplied by this factory.

In **`tests/contract/auth.test.ts` only**, add a private conditional team observation shape and a nested consumer helper; no exported production join or identity-to-attestation adapter:

```ts
type ConditionalTeamObservation = AuthenticatedIdentity & {
  readonly teamMember: boolean;
  readonly observedAt: number;
  readonly validUntil: number;
};

// Nested in the fixture; captures its pinned command authenticator,
// explicit conditional team observer, expected scope and trusted clock.
async function conditionalMutation(
  token: string | undefined, action: string, csrf: string | undefined,
): Promise<{
  readonly mutation: NonNullable<CommandPolicyEvidence['mutation']>;
  readonly evaluationTime: number;
} | undefined>;
```

The helper acquires a new real `CommandMutationObservation` itself, then reads the separately supplied current team snapshot. **Only after both acquisitions**, sample one evaluation time and require it to be finite. Require exact tenant/installation/issuer/subject equality and individually finite, live auth/team windows at that time. The helper accepts neither an auth observation nor an identity from the test candidate. Missing auth or missing/mismatched/stale/future team proof yields no composed mutation. Preserve a current explicit `teamMember: false` in a composed mutation so the policy refuses it; do not coerce truthiness or use signed token claims.

The resulting mutation is exactly:

- `subject`: the authenticated installation/identity joined with that independent `teamMember`;
- `state: 'live'`: only after successful current acquisition and live-window checks;
- `sessionRef`, `step`, `checkedAction`: from the acquired observation, never the candidate;
- `observedAt = max(auth.observedAt, team.observedAt)`;
- `validUntil = min(auth.validUntil, team.validUntil)`.

Require `observedAt <= evaluationTime < validUntil`; either input expiring exactly at evaluation time refuses composition. Do not stamp either input with evaluation time. Return the mutation together with that single finite time, and pass the **exact same `evaluationTime`** to `evaluateCommandPolicy(evidence, candidate, evaluationTime)`; do not sample again at policy evaluation or refresh any other snapshot's timestamps. Resolve this helper under the registered factory, not by accepting observations from another supplier. At this trusted composition point also require policy/config and candidate target installation/Board to match the pinned expected scope. `AuthStoreBinding.boardId` does **not** prove a Board deployment or writer principal: the independent `rights.deployment`, scoped grant and target still have to match through I4a.

Keep all other evidence separate, with its own unchanged observation window and revision: current roster/audience/approvers and classifier, independently scoped Board rights, direct-Desk link non-applicability, issued/current request and exact role/hold/claimant association, recovery/cutoff/winner, and cancellation creator/task authority. The auth test supplies these as **explicit conditional snapshots**, modeled on the existing I4a fixtures. Do not import the unit test as a fixture library, move its helpers, or implement fake suppliers/stores for missing authorities. No observation of login or an empty Map establishes `not-applicable`, `clear`, `absent` or `available` for these inputs.

For protected approve and deny, the initial and confirm acquisitions have different checked actions but the same credential reference, subject, frozen request/decision text and submission ID. Build one conditional `DecisionBinding` and preserve its digest. A hypothetical confirmation record is fixed test data naming that binding and an explicit submitted challenge ID; its expiry must fit every applicable window. Actual step, checked action and challenge ID remain outside the immutable decision digest. `requires-desk-confirmation` issues nothing. Evaluating the same independently supplied `available` record twice may return `eligible` twice; neither call consumes it.

## 5. Required local evidence after separate implementation approval

Use proposed literal prefix **`[I4.auth]`** for the new auth cases. It is a plan-local test label, **not** a P3 selector. All auth positives use the existing signed fixture login and real `createAuth`/new supplier over `mapAuthLifecycle`. No browser, hosted identity, Board backend or provider call is needed by these new cases. Each refusal starts from its relevant successful live control; distinguish refusal at acquisition, composition and policy.

### Authentication/source cases

| Proposed case | Positive and decisive negative |
| --- | --- |
| **A1 — exact observed credential and time** | Signed login; repeated initial/confirm observations under one supplier retain the same reference and exact identity, while reporting the actually checked intent/step. Advance the trusted clock and require the new observation time without extending the stored expiry. Verify returned correlation cannot authenticate or mint CSRF; serialized output contains none of the original credential/CSRF/storage/context data. |
| **A2 — two live same-subject sessions** | Two independent `login()` calls, neither replacing the other. Each acquires its own observation with its own genuine CSRF and distinct reference. Cross-session CSRF rejects at auth. With each session still live, session B's successfully authenticated confirm cannot satisfy A's unchanged conditional frozen decision/confirmation; B has its own eligible conditional positive. A ref inequality alone is insufficient. |
| **A3 — actual rotation and original-session loss** | Use real `rotateSession`, not a changed fixture `sessionRef`. The predecessor and its CSRF cannot acquire evidence; the successor with its own genuine CSRF can and has a new reference. Its observation cannot confirm the old frozen decision; its own initial binding remains usable. Also revoke a live credential and require the next acquisition to refuse while an unrelated live session still succeeds. |
| **A4 — source, realm and store incarnation** | Two nonempty stores, each with a genuine login and successful correctly wired supplier. At construction, mismatch each realm scalar against options separately; reject a foreign lifecycle or expected binding by identity, including a distinct equal-scalar binding. Correctly paired different valid Board/resource/incarnation registrations succeed. Separately exercise registration-slot replacements and same-object scalar drift before/after auth's await using the isolation protocol below. The original live row and genuine CSRF remain available to the no-drift control. |
| **A5 — exact context, not lookup absence** | Isolate ownership from emptiness: use the existing lifecycle's public save/take/issue fixture support to place a live row at the exact lookup key in both stores, as the existing auth source/realm controls do. A wrong inspector cannot resolve the checked source's context, even with identical subject/expiry and a nonempty same-key row. Correct inspectors remain positive. Also hold the actual auth read after row extraction, then independently rotate, revoke, advance epoch/generation, or replace the same-key row with the same fields; release the barrier and require no observation from the old context. Use fresh valid controls; no provider exploitation or token injection into a real store. |
| **A6 — checked intent and wrong step** | Cover all eight admitted labels with genuine matching CSRF. Mint genuine CSRF for each nonempty unsupported label itself, including create/reply/config, altered case/whitespace and answer confirm/dismiss, wherever the generic minter permits; require allowlist refusal despite that matching token. Empty labels and missing CSRF refuse separately. For initial/confirm and approve/deny swaps, mint both sides' genuine tokens, prove each succeeds for its own admitted action, then require both cross-directions to refuse. Genuine ordinary create/reply/config tokens also cannot authenticate an admitted command action. A valid dismiss acquisition yields `step: 'dismiss'`; it does not return a decision result. |
| **A7 — deadline and failure boundary** | Keep end-to-end controls: strictly before expiry succeeds; equality at expiry, nonfinite clocks/deadlines and a read held across expiry refuse. Separately isolate the new final sample with the real owner and independently scripted clocks as below; those negatives must fail if the final sample is omitted or the first auth sample is reused. Real `AuthStorageError` unavailable/unknown failures propagate with no evidence, replacement session or retry. Existing unaffected live sessions remain usable after the injected fault clears. |
| **A8 — supplier incarnation** | Two factories, including two registrations over the same lifecycle, each authenticate the original live credential, but have distinct references. Within each, repeated observations remain stable. A new factory cannot match the old conditional frozen decision. Source/binding mismatch still rejects rather than merely selecting another namespace. No claim of persistent or cross-worker identity. |

A5 seeding is deliberately confined to session-fixture setup, through its existing lifecycle contract. It removes the empty-store explanation for a rejection; it is not an implementation shortcut or proof that production credentials may be duplicated. For held-read cases use existing before/after hooks and deterministic promises, not sleeps. Current epoch/generation checks are the existing store's responsibility; the auth supplier does not invent counters or expose them.

**A4 isolation protocol:**

1. Keep constructor realm comparisons, object-identity failures and valid alternate registrations as distinct controls. Replacing a binding object is not evidence of same-object scalar pinning; distinct supplier namespaces are not a source-rejection oracle.
2. In `tests/contract/auth.test.ts` only, wrap an existing `mapAuthLifecycle` owner with a labeled mutable fault registration. Forward its lifecycle operations, realms, keys and results unchanged to that owner; retain the backing owner's frozen binding. Expose one mutable copy as the wrapper lifecycle's binding and `source.binding`. The wrapper inspector first delegates the exact context to the actual owner and verifies the backing binding, then returns the owner's unchanged identity/deadline with the **same registered wrapper binding**. It cannot resolve a context the owner rejects. This test-only fault surface owns no rows, tokens, contexts, epochs or generations and supplies no new authorization authority.
3. The wrapper without drift must successfully acquire using the original live credential and genuine action CSRF. Independently replace each registered `lifecycle`, `binding` or inspector slot, and the wrapper lifecycle's exposed binding, at the preflight or held-read post-await boundary. These are identity-check cases; merely reassigning an external variable is not one.
4. For scalar cases, keep every object/function identity fixed. After the real owner extracts the live row and while its read is held, change **one** field of the same registered binding: tenant, installation, issuer, audience, Board, resource or incarnation, using another valid value. Keep options, the captured auth realm/lookup key, original credential, genuine CSRF, backing store clock and owner row unchanged. On release, the real read and first auth-time check remain valid; the actual owner still resolves that exact context. Witness that resolution even if the supplier's post-await guard refuses before invoking its inspector. The registered inspector must resolve to the pinned wrapper binding, not the backing owner's different binding, so neither a binding-object swap nor inspector-binding inequality explains these refusals. Pair every drift with the otherwise identical live no-drift control; preflight scalar drift must also refuse.

A5's foreign-context and held same-key replacement cases remain separate: their actual owner resolution fails. A4's scalar cases instead leave that resolution valid and isolate the supplier's pinned-field comparison.

**A7 final-clock isolation:**

1. Use a genuine signed login and matching CSRF minted **before** arming the clock sequence. Keep the existing store on an independently supplied live clock; script the supplier's auth clock separately. Use fresh trials rather than rewinding a live trial.
2. For unchanged stored deadline `E`, the real `readSession` and `readActive`'s first auth sample see the live original row at `t0 < E - 1`. A labeled inspector probe delegates the exact returned context to `store.inspectCurrentSession`, witnesses successful resolution with the original binding/identity/deadline, and returns that real result unchanged. It does not fabricate a row or mutate the lifecycle.
3. Only the subsequent final auth-clock sample differs: `E - 1` is the positive, with exact `observedAt === E - 1` and `validUntil === E`; `E` refuses; separately `NaN`, positive infinity and negative infinity refuse. Witness the ordering of live read, first auth sample, successful owner resolution and final sample. The positive must not report `t0`, and every final negative must fail if the final sample is omitted or the first sample is reused.
4. No sleeps or edited observations. Starting with a nonfinite clock, replacing a stored deadline with a nonfinite value, or advancing the shared clock while `after('read')` is held may refuse in the store or `readActive`; retain these end-to-end negatives without counting them as proof of the new final-time boundary.

### Auth-to-policy consumer cases

| Proposed case | Required result with genuine newly acquired auth |
| --- | --- |
| **A9 — protected approve and deny** | For each command, real initial CSRF gives `requires-desk-confirmation`; real confirm CSRF over the same frozen submission and a separately supplied hypothetical matching record gives `eligible`. The immutable decision digest is unchanged. A second evaluation of the same available snapshot is also eligible. For dismiss, acquire genuine matching dismiss auth and use a **matching dismiss candidate**, preserving that same otherwise eligible frozen protected submission, submitted challenge ID and independently available confirmation that passed with confirm. Require policy-ineligible despite matching candidate/observation steps, not because the record is missing or a step mismatch intervened. Dismiss never becomes task-cancel; the distinct cancel-boundary control is in A13. Bind only inert artifact coordinates; execute no protected operation. |
| **A10 — ordinary decisions and informational answer** | Ordinary non-executing plan approve/deny and the bound full question/context answer can be eligible without a confirmation. An answer containing “approved” is still an answer. A reply-only grant and an admin who is not an approver remain policy-ineligible even though auth succeeds. |
| **A11 — live eligibility is separate** | Every case first succeeds at real auth acquisition. Missing/stale/future team evidence or a tenant-only, installation-only, issuer-only or subject-only mismatch yields **no composed mutation**. Current explicit `teamMember: false` yields a composed mutation preserving `false`, then policy refusal. Assert the exact auth/team window intersection in both directions: auth later than team and team later than auth for `observedAt`; auth earlier than team and team earlier than auth for `validUntil`. Sample the single finite evaluation time after both acquisitions, pass it unchanged to I4a, and refuse composition at equality with either expiry, even when auth was live at acquisition. Separately withdraw roster membership, space audience, approver membership or exact Board `approve` rights against an eligible ordinary initial non-executing decision with no confirmation. Auth and team composition remain successful; all other admission inputs, including policy/request/current revision and digest agreement, remain admissible. Each withdrawal is paired with its live eligible control, not an unrelated stale binding. No restamped snapshot or stale login claim repairs withdrawn rights. |
| **A12 — wrong immutable binding after successful auth** | With correct action CSRF and current session, change only frozen decision text, submission ID, submitted challenge ID or actor; require policy refusal against unchanged independent evidence. For the **combined wrong-step/wrong-intent refusal**, start from successful **confirm** acquisition and an eligible confirm candidate; change only the candidate's step kind to dismiss, retaining the confirm observation, submission ID, submitted challenge ID and independent available confirmation unchanged. Unlike A9's matching dismiss pair, this mismatches both step and checked intent; it does not independently prove the step-equality guard, since the confirm action also fails the dismiss-action check and policy does not admit dismiss. Independent guard proof remains the already-gated [`[EV08.policy]` step-only negative, “auth owner attested initial step”](../../tests/unit/command-policy.test.ts#L450): it preserves the eligible confirm candidate, confirm checked action and independent available record, changing only `mutation.step` in the policy fixture. Without the equality guard, that fixture takes the eligible confirm path. Do not forge a supplier observation or duplicate that unit oracle. Separately, genuine matching initial auth and an initial candidate with an otherwise matching confirmation record attached refuse. Keep A2/A3's separate live new-session controls. Wrong-step CSRF belongs to A6, not this row. |
| **A13 — separate cancel intent, conditional policy only** | Genuine `task-cancel` auth composes with a current admin and, separately, an exact `authenticated-desk` creator. Cover authoritatively no issuance/no winner and an existing winner without requiring an approval. Retain current read access and exact-task owner/channel-manage authority. From an eligible cancel baseline, leave the cancel candidate and independent cancellation facts unchanged and replace only the mutation with a newly acquired/composed dismiss observation of the same subject/session and live window; require refusal. Blank reason, missing task authority, lost current access, and absent/mismatched non-admin creator proof refuse after auth succeeds. Wrong CSRF refuses before composition. No external-origin creator support is inferred, no cutoff is changed, and no SDK cancel is invoked. |

For every negative, name the intended boundary and assert its prerequisites: successful real auth before a composition/policy refusal; no composed mutation for invalid team proof; a composed explicit-false mutation before withdrawn-team policy refusal; successful composition with every unrelated input admissible for other policy refusals. Missing auth, stale revision agreement, a missing confirmation or a mismatched step must not make a different claimed boundary pass vacuously. Conditional team/policy/Board/issuance/confirmation/cancellation inputs are labeled as assumptions in the fixture and assertions. Do not create an `issue`, `accept`, `consume`, `cancel` or `release` helper, even inside an auth test, to disguise the absent boundary.

## 6. Rebased caller protection and exact future gate

The selected design is additive: it reuses `checkMutation` without changing its return type, read timing or existing consumers. The final synchronous inspection supplies the new observation timestamp without changing `readActive`. Nonetheless the shared-module regression gate must retain the actual post-Home callers, not only policy tests:

| Existing caller and exact location at the baseline | Evidence file / preserved contract |
| --- | --- |
| `LocalRequestPreparation.#authentication` (`src/server/board/local-requests.ts:645–647`), `#current`/`#run` | `tests/contract/requests.test.ts`: original credential, current team/publication/rights, create and reply entry/final gates; D20 and LC.create reservation/current-candidate controls remain intact. |
| `DeskLocalBoard[bindCommandHandler]` (`src/server/desk-routes.ts:162–185`) and `createDeskReadHandler`'s shared `command` (`:804–937`, final auth `:920`) | `tests/contract/request-routes.test.ts`: real shared create/reply HTTP boundary, captured original cookie, final success/failure denial and owner/publication fences. No new command discriminant or dormant I4 route. |
| `createDeskReadHandler` detail reply grant (`:1249–1269`) and Home create grant (`:1283–1321`) | The same route file covers reply mint/final check and landed LC4b/c/d create races, including session rotation and final mutation checks. Do not reuse the obsolete pre-Home line numbers or reply-only coverage claim. |
| `tests/support/desk-loopback.ts:139–173,717–748` | Signed-token fixture constructs real `createAuth` instances, wraps lookup observations and supplies identity-only read/mutation methods to both callers. Its browser helpers are not invoked by the compiled contract gate. |
| `settingsCore` (`src/server/space-settings.ts:187–242`), through `createConfigAuthenticator` | `tests/contract/space-settings.test.ts`, including exact opaque source/action, post-auth rotation and final admission, plus config-auth cases already in `auth.test.ts`. `config.test.ts` is not a substitute for this caller. |
| `authorizeSpaceAction`; unchanged I4a evaluator | `tests/contract/access.test.ts` and the existing literal `[EV08.policy]`/`[EV18.policy]` cases in `tests/unit/command-policy.test.ts`. The unrelated agent-display cases in the latter file are not this gate. |

After independent plan adoption, implementation and review, and **only after the last implementation edit**, use the manifest's pinned Node `24.22.3` / npm `12.2.2` environment:

```sh
npm run typecheck && npm run lint && npm run build:core &&
node --test --test-concurrency=1 \
  dist/tests/contract/auth.test.js \
  dist/tests/contract/access.test.js \
  dist/tests/contract/requests.test.js \
  dist/tests/contract/request-routes.test.js \
  dist/tests/contract/space-settings.test.js &&
node --test --test-name-pattern='\[EV08\.policy\]|\[EV18\.policy\]' \
  dist/tests/unit/command-policy.test.js
```

This is a **future gate, not executed evidence**. Retain actual nonzero executed `[I4.auth]` results covering every group above and nonzero results for **each** existing policy tag, with no selected failures/skips/cancellations. Preserve both A12's genuine-auth combined step/intent refusal in `auth.test.ts` and the existing `[EV08.policy]` step-only negative in `command-policy.test.ts` in this executable gate; neither substitutes for the other. Account separately for unselected policy-file cases; do not claim the whole file, reuse pre-Home counts, or treat an empty name-pattern match as a pass. All five named contract files run, including existing auth/config cases; no whole-suite command.

Existing requests/routes regressions use disposable local SDK fixtures and real loopback HTTP. Those existing effects are caller regression evidence, not effects of the new supplier, candidate B work or I4 provider evidence. No browser, hosted account, external workspace, CLI exploit or cancellation-observation rerun belongs to this gate. Any future command expected to exceed 2 GiB must use the shared `~/.omp/bin/heavy-gate`; finite gated calls use `async: true`, `timeout: 0`, with no timeout wrapper. No browser launch is authorized by this plan. Changes to transport, cookies, rendered controls or command semantics would require a separately reviewed actual-surface gate rather than claiming this auth-only gate covers them.

## 7. Remaining gates and handback

This plan claims only a reviewable local supplier contract and conditional composition into the already reviewed I4a predicates. It grants no implementation permission, selector credit, AC completion or production assurance. In particular:

- **No Q6 storage:** no challenge/creation/issuance/decision/winner/invalidation/dedup/recovery record, journal, outbox, process acceptance Map or config-schema expansion. Session fixtures and a supplier namespace do not authorize those records.
- **No confirmation lifecycle:** no challenge issuance, returned challenge, reservation, consumption, accepted result or one-use claim. Q6 choice, independently established actionable-request association and the real atomic acceptance boundary still precede I4c.
- **No Board/provider mutation or cancellation/release:** auth acquisition cannot call SDKs. Conditional cancellation eligibility is not a cutoff, operation attribution, recovery or send permit. Actual creator/owner and external-origin contracts remain open. Q5 still gates safe release; no unconditional first, delayed, manual or recovery `unblock`.
- **No production identity claim:** current hosted team/roster freshness, deployment/writer/owner authority, durable source incarnation/restore fencing and acceptance-time revocation order remain separately unproved. The synchronous Map inspector is local evidence only. Q7/Q9 and applicable provider/identity gates remain open.
- **No surface substitution:** direct desktop inbox approve/deny/answer, actual phase-1 phone approval, full question/context/answer handoff, structured approve/deny/cancel actor/time/target or reason observations, and safe retry/recovery retain their original obligations. Ordinary reply/create, a non-bearer reference or an eligible predicate cannot fulfill them.

Rollback for an unwired implementation is removal of the new factory/declarations and its focused consumer cases, with existing auth/callers unchanged. There is no data migration, record replay or lifecycle rollback. If another consumer has been introduced, this isolated plan no longer describes the complete cut; review that integration rather than retaining a permissive shim.

**Static revision self-review performed; independent re-review still required:** mapped all three auth-plan review findings to the existing auth clocks, real owner inspection and unchanged access/policy contracts; distinguished constructor/registration identity from same-object scalar drift, and acquisition from composition and policy refusal. Addressed the sole [re-review finding](board-desk-i4-auth-evidence-plan-rereview.md#remaining-finding--a12-proves-combined-refusal-not-the-step-equality-guard) by labeling genuine-auth A12 as combined step/intent refusal with unchanged submitted ID and available record, and citing the existing gated step-only policy negative for independent guard proof. Both cases remain required; the exact §6 caller paths/gate commands and §7 authority/AC limits remain unchanged. Only this document is revised, uncommitted for independent re-review. No implementation, runtime/static check command, browser/provider operation, exploit work, ledger edit, commit or delegation was performed by this design task.
