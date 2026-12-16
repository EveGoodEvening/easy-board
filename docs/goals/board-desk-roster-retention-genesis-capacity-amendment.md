# D37 localized amendment — genesis currentness and reduction capacity

**Status: tentative PLAN DIFF for independent review; not implementation or acceptance.** Applies to the `492bfd0` delivery lineage. The [ledger](board-desk.md), [delivery evidence](board-desk-delivery-evidence.md), [corrections](board-desk-delivery-corrections.md), [retention plan](board-desk-roster-retention-plan.md) and [application review](board-desk-roster-config-app-plan-review.md) control. Evidence is the [storage review F1/F2](board-desk-roster-retention-storage-review.md#fix-findings), not a new execution or an inspection of the implementation checkout. Preserve the candidate code/tests for localized correction after review.

## 1. Exact plan diff

Adopt only these changes if independently approved; leave the original plan intact apart from its pointer here.

| Existing location / assumption | Replacement |
| --- | --- |
| Plan §5.2: “Reductions cannot grow those bounds”; any canonical C up to 1 MiB is admissible | Counts cannot grow, but `admin` → `member` adds one canonical byte. Keep v1 bytes/schema; admit persistent C only with the reservation in §2, at provision, ordinary attach and successor staging. |
| Plan §§3.2–3.3 and application review §1: current genesis G/A and designated eligible admin | Require three separately trusted, source-issued exact observations with explicit current windows and one final common-time pre-create decision (§3). Repeated references/Booleans do not establish it. |
| Plan §5.2: initial/current input bound | Separate structurally bounded ordinary A from capacity-admitted persistent C. Genesis A is the exact initial C and must pass both; an ordinary A need not itself be a future disk ceiling (§2). |
| Plan §11 RR4/RR7/RR8 and storage fixture API | Add the discriminating capacity/currentness cases in §4 through the existing private fixture seams. All integrated RR1–RR8, four signed effects, host closure and caller gates remain. |

No change to the four reductions: remove another member with nesting cleanup; demote another admin while preserving audience; remove audience plus that space's designation; remove designation alone. No widening, fallback admin, automatic restore, second store, new route or separately landed storage feature. RT1/RT2 remain internal work order, not separate releases.

## 2. Keep canonical v1; reserve every remaining demotion byte

For a validated persistent ceiling C, define:

```text
M = 1_048_576
B(C) = byte length of the exact existing canonical v1 UTF-8 encoding
H(C) = number of exact roster tuples whose current role is 'admin'
admissible(C) iff all existing validation passes and B(C) + H(C) <= M
```

Count **all** current admins, not `admins - 1` or “admins other than today's actor.” Acting/last-usable-admin checks remain independent live controls; they cannot establish which tuple might be a future demotion target. Keep positional arrays, role strings, sorting, identity preservation, schema/application IDs, hashes and all on-disk fields unchanged. H is calculated from validated C, not stored or supplied as an assertion.

Closure under the existing exact deltas:

- Demote one admin: B increases by exactly one; H decreases by one; B + H is unchanged.
- Remove a member: its tuple and any nested references disappear; B decreases and H cannot increase.
- Remove audience/designation: only references disappear; B cannot increase and H is unchanged.

Thus every valid successive reduction stays representable. This proves capacity, not actor authorization or storage success. Keep all existing identity, target, non-self, eligible acting-admin, nesting, revision and original-session checks.

### Admission boundaries

1. **Provision:** validate/copy bounded input, form exact initial canonical bytes/hash and check B + H before any directory/file creation. Independently approved initial A must equal this C exactly; capacity refusal cannot trim, demote or silently omit anything.
2. **Ordinary attach:** preserve pre-open path/journal veto and exclusive acquisition. Under that acquisition, inspect scalar SQLite type/length metadata **before fetching variable BLOB values**: ceiling is 1–M bytes, binding at most 16 KiB, and resource/hash have their fixed lengths. Reject an oversized BLOB without materializing it. Only then fetch bounded bytes, decode/validate canonical shape/counts, calculate H and require B + H <= M **before** clean→running, returning an attachment or any application publication. H cannot be known from the unchanged row's length alone; the bounded decode is intentional. No new admin-count column or unbounded fetch-and-check.
3. **Stage:** validate the private delta against the exact current head, prepare successor bytes/hash and recheck B + H before the canonical local switch. Keep the full-head CAS, one-use stage, integer guards and post-switch uncertainty handling. Check capacity of C itself, not just effective E. Neither a stale A nor a narrower incidental E can repair an inadmissible disk C.

A legacy v1 row with B <= M but B + H > M is now refused, not grandfathered or rewritten. This explicitly narrows the supported resource envelope to make every promised reduction possible. Such refusal grants no recovery/import/migration authority; the existing closed-maintenance holds remain.

### Ordinary A is not a proposed disk ceiling

Retain the existing plain-data, exact identity, nesting, per-field and cardinality validation before copying ordinary supplied A: at most 1,024 roster tuples, 256 spaces and 16,384 combined references. Keep existing ingress/input safeguards. Separate this validation from persistent-C capacity; do not serialize A merely to impose B(A) + H(A) <= M. The selected tradeoff is a structurally bounded transient approval input, potentially larger than a one-MiB stored ceiling, rather than an unnecessary disk-capacity restriction on independently supplied approvals. No unbounded input or product-wide limit change is authorized.

`E = A ∩ C` takes exact tuples/space sets and minimum roles. Relative to admitted C it can only delete entries/references or demote admins, so E's encoding fits by the same closure argument. The incidental narrower E still is **not** checkpointed into C. Ordinary structural/intersection helpers must not require every input or arbitrary transient result to be an independently provisionable C; the reservation belongs at the three persistent-C boundaries above. Genesis differs: its exact approved initial A becomes C and therefore needs the reservation.

## 3. Genesis: one source-bound decision before the first filesystem effect

### Minimal supplied-fact/fixture API delta

Keep `provisionRosterResource`, its closed operator-only purpose, exact selection, distinct authenticated operator duties, source owners/stable authority IDs and operation nonce. Keep ordinary `attachRosterResource` a storage primitive: its host still supplies current G/A and the witnessed handoff; no new ordinary G/A bypass in the storage helper.

At the genesis seam only:

- Add a required trusted synchronous clock supplier (`now: () => number`, proposed parameter name), not a caller-provided numeric time or implicit request/disk timestamp. The clock and issued windows share one explicit time domain/unit. Record an entry sample and any later samples; the final sample must be finite and no earlier than any already accepted sample in this clock's lifetime. Equal successive samples are allowed. A fixture clock is trusted test construction, not production time evidence.
- Extend G/A genesis observations with finite `validFrom` and `validUntil`, with `validFrom < validUntil`, using the existing positive exact source revision/issued-identity discipline. Windows come from the authenticated issuer; the consumer cannot invent `now + TTL` or re-date an old approval.
- Replace the genesis bare team predicate with a distinct trusted `eligibilityAuthority.current()` observation or unavailable. It identifies its source owner/stable ID/revision, exact installation/team and named `(issuer, subject)`, affirmative eligibility and explicit validity window. Join that exact subject to the designated admin in both initial A and C. Do not globally replace ordinary session/team APIs or treat the observation as a login, credential or admin grant.

Trusted construction authenticates **three distinct issuers/duties**: G controls closed provisioning/resource history, A independently approves the exact initial Desk policy, and the eligibility source establishes the named person's current team eligibility. Source owner objects and stable IDs must be distinct and bound to those duties; self-reported owner strings are not authentication. Preserve the existing operation nonce and its exact selection/approval binding; it is neither a replacement for an issuer nor proof of never-provisioned custody. The fixture controller may host these separate synthetic issuers, but must not infer A or eligibility from G, SQLite or a first login.

All observations are source-issued, immutable owned exact data. The same source revision/issued identity must denote the same complete content, selection and validity interval; reject regression or changed content at the same revision. Capture originals, then re-inspect each source's current observation: unavailable, withdrawn, superseded or differently bound means refusal, even if retained old bytes/references look valid. A replacement with equal policy but a new issued identity is not silently substituted into the original permit. Reference identity can corroborate ownership; it cannot establish issuance, currentness or temporal overlap.

### Close ordinary versus genesis metadata

| Boundary | Required meaning; cross-mode refusal |
| --- | --- |
| Genesis G | Explicit genesis operation under the authenticated provisioning duty; exact canonical path, binding, resource ID, generation, protocol and operation nonce; **closed / never-provisioned** custody with old work excluded. Missing file is not this evidence. Ordinary `open / same-intact-resource` launch metadata cannot authorize genesis. |
| Genesis A | Separate authenticated initial-policy approval bound to that exact genesis operation/selection/nonce, complete initial C and named admin. An ordinary approval snapshot or a re-signed C is not a genesis approval. |
| Ordinary G/A | Keep plan §3.2's `ordinary-start`, current independent policy, exact source/binding/resource/generation and strict windows. G requires `open / same-intact-resource` plus the actual prior healthy handoff. Genesis classifications/nonce cannot stand in for that handoff or mint an ordinary permit. |
| Stored v1 head | Genesis still writes revision 1, attach sequence 0, active/clean; ordinary attach still advances revision/sequence and writes running. Store **no** G/A/team window, operator nonce/duty, eligibility result or observation as authority. The existing immutable launch/approval authority IDs remain unchanged. |

Use closed operation-specific input shapes: reject absent, unknown, contradictory and cross-mode metadata rather than ignoring extra flags or falling back. Preserve candidate field names where possible; no new persistent schema or general authority framework is needed.

### Exact order and trust conditions

1. Enter the non-reentry latch before calling suppliers. Validate the selected descriptor and original source-issued observations; perform read-only path/custody preflight and all fallible in-memory staging, including exact bytes/hash, capacity, IDs, integers and owned copies. No mkdir, create/open-for-write, chmod, schema operation or mutation of an old resource occurs here.
2. After staging, re-inspect the original G, A and named-subject eligibility sources. These and the clock are trusted synchronous, observational, non-reentrant and non-interfering: they cannot mutate each other's evidence, an old owner/policy/resource, or the staged input during the predicate. An attempted reentry invalidates the attempt, even if a callback catches its error. Independent G/A do not clean an old resource, revise each other or manufacture approval as a side effect of checking. Updates belong outside this synchronous decision, with the fixture's existing acknowledged private barrier.
3. **After the last evidence callback and all staging**, take the final trusted clock sample t. With callback-free comparisons on owned values, require all original source identities/revisions/nonces/selections still exact, no invalidation, and `validFrom <= t < validUntil` for **G, A and eligibility together**. Reject nonfinite/rewinding time. No supplier, getter, diagnostic hook, I/O or yield intervenes between that sample/comparison and initiating exclusive creation of the new private directory, the first filesystem mutation.
4. A failed predicate leaves even that directory absent: no file, schema, descriptor or live resource is published. A successful predicate permits only the existing closed creation/flush/validation/close sequence; return the closed descriptor only on its known success. Preserve existing partial-create refusal and no automatic cleanup/reseed after an uncertain effect.

This is a synchronous **pre-create decision fence**, not proof that the human or any observation is still eligible at native SQLite `COMMIT`. No timestamp predicate, margin, repeated check or receipt upgrades it to I2had durable-grant authority.

## 4. Required acceptance additions, not results

Add these to the existing focused storage/fixture tests and their RR4/RR7/RR8 integration, without replacing existing positives or the four signed application journeys.

| Finding / oracle | Required discriminator |
| --- | --- |
| F2 exact boundary, successive demotions | Build canonical C with three distinct admins A, B, Z and a padding member, no spaces; adjust an admitted identity's ASCII length so B(C) = M − 3 and H = 3. Provision/attach successfully. Demote A, then B as two distinct exact reductions while Z remains the eligible acting admin: lengths become M − 2 and M − 1; H becomes 2 then 1; B + H stays exactly M. Verify retained roles/identities and unchanged nesting, not merely successful staging. Keep ordinary last-admin/non-self safeguards. |
| F2 one byte over | Same three-admin shape with one extra padding byte: B + H = M + 1 although B <= M. Refuse genesis before directory creation. A separately prepared compatible existing row must fail attach before clean→running, attachment return or policy publication; never trim it or grandfather it. Include an actually oversized DB ceiling and prove metadata refusal precedes BLOB materialization. |
| F2 ordinary A control | Supply structurally valid broader A whose own B(A) + H(A) exceeds M, with an admissible narrower C and usable surviving admin. Ordinary intersection succeeds without storing A or widening C. Separately use narrower independent A to deny an otherwise C-authorized tuple while C bytes stay unchanged; genesis with that oversized initial A/C still refuses. |
| F1 common deadline | Keep the same original issued observations returned on both inspections, with all windows ending at t = end. Let staging/the last evidence inspection finish before end and the final clock return exactly end: refusal with **no directory**. A paired strictly-before-end case creates only a closed valid resource. Also isolate G, A and eligibility expiry individually while the other two stay current; earlier successful inspection is not the oracle. |
| F1 named eligibility | Fresh G/A cannot rescue wrong subject, equal subject under a different issuer, wrong installation/team, expired eligibility, absent designated tuple or designated non-admin. Each refuses before mkdir. A currently eligible different admin is not a substitute. |
| F1 retained observations / metadata | Capture valid originals, then withdraw or supersede one source before final inspection; retaining its old observation or returning the same Boolean must not authorize. Reject changed content at the same revision, wrong source owner/ID/duty/nonce/selection and ordinary↔genesis metadata swaps. Observe refusal before any creation, not merely no final descriptor. |
| F1 clock oracle | Use the required private trusted clock, no sleeps: valid entry/earlier samples followed by final NaN, either infinity or a smaller sample refuse before mkdir. A finite final sample crossing a proof deadline after the last supplier must refuse even when every observation/reference is unchanged. A finite equal sample within all windows is a positive control; an entry-only sample cannot pass this matrix. |

Keep the [crash-oracle split](board-desk-roster-retention-crash-oracles.md) unchanged: native code-5 contention while the real owner/drain holds the resource; independent ordinary contender refusal; untouched crash-journal refusal **before** any forensic open; separate journal-free dirty-head refusal; positive witnessed healthy close **and** expected OS exit before ordinary G; clean-looking-but-unwitnessed refusal. No extra crash/recovery mechanism or black-box claim is introduced.

## 5. Alternatives and owned files

| Decision | Rejected alternative / reason |
| --- | --- |
| Keep v1 plus B + H reservation | Shorter/fixed-width role encoding or raising the byte cap would change the pinned format/envelope unnecessarily. Merely rejecting a full-ceiling demotion preserves denial safety but breaks a promised reduction. Revisit the format only under a separately reviewed format requirement. |
| Structural ordinary A; capacity-bound C | Applying the reservation to every A/intersection helper rejects otherwise useful independent approvals whose selected E fits. The chosen input is still structurally/per-field bounded, not necessarily one-MiB encoded; a stricter aggregate A limit would be a separate supported-input tradeoff, not required by F2. |
| Explicit source-issued windows and final trusted sample | Reference equality, two `true` answers, consumer-generated windows or an earlier clock cannot prove simultaneous validity. Non-expiring reservations would require independently established held-reservation semantics from all three issuers; none is supplied by the current fixture, and adding that protocol is unnecessary here. |

**This document task owns only** `docs/goals/board-desk-roster-retention-genesis-capacity-amendment.md` and one pointer line in the original plan §5.2. No ledger, app, tests, manifests or other documents are changed here.

After independent review, localized implementation ownership remains `src/server/roster-config-sqlite.ts`, the existing `roster-config-maintenance.ts` export seam if its types require it, `tests/contract/roster-config-sqlite.test.ts`, and directly affected existing genesis fixture callers such as `tests/support/roster-config-process.ts`. Migrate those callers together; keep unrelated storage/lifecycle code and existing tests. The already-owned host/canonical-owner/forms/README and RR application work still land as **one integrated D37 cut**, with the original focused checks and serial gated browser acceptance; no new backend, dependency or delivery slice.

D25's identity + independent team eligibility + approved roster + exact space/action under Board rights is unchanged. D22/D23, J.store PostgreSQL 17.12 / `pg@8.23.1` and its **case 6c same-invocation waiter witness** are untouched; these SQLite capacity/currentness checks are not substitutes. Q5 still forbids unconditional release on first send and retry. D24/N3/LC.files remain outside scope. I2had, real operator/host custody, off-domain restore and hosted evidence remain held. This amendment records no runtime result, approval of the code, durable human grant or production activation.
