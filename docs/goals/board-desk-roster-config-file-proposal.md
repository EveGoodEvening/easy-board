# Desk roster persistence: private file and exclusive-owner proposal

**Status: independent static design, not implementation approval.** Inspected the delivery checkout whose product baseline is `492bfd0`, with later ledger/documentation changes. No application, storage experiment, browser, provider integration or deployment was run. This document changes no ledger decision or acceptance credit.

## 1. Recommendation and exact limit

A private, versioned, whole-policy snapshot with atomic replacement and an OS-enforced exclusive application owner can preserve **acknowledged removals across an ordinary same-resource process restart**. No database server or second task store is intrinsically required for that property. A file alone does not establish deadline-conditioned authorization, current team eligibility, exclusion of an old publisher, or detection of a restored older file.

**Recommend reviewing a bounded, opt-in reductions checkpoint first, not shipping a general durable roster writer.** Keep the existing signed-session mutation routes and canonical publication owner. After their authorized synchronous in-process reduction, durably checkpoint a monotonically narrower policy before acknowledging it. In this profile, runtime policy may remove a member, demote an administrator, remove an audience member, or remove an approver; it cannot add/re-admit/promote anyone. Restart loads the checkpoint, never merges the boot roster back into it. Auth sessions remain explicitly process-local and are recreated through real login.

This is a useful candidate for the reported removal-loss problem, **not completion of I2h.a**. It needs a new bounded plan/review decision: the accepted I2h writer contract includes actual irreversible-commit deadlines and stronger credential-generation/invitation semantics. A denial-only checkpoint has different failure semantics and cannot be silently substituted for that contract. If the required deliverable is durable success for **all** existing membership mutations under unchanged I2h semantics, this file design is presently unproved; do not implement additions behind it and label them safe.

The remaining alternatives are concrete:

- Full mutable snapshot: simple crash-consistent storage, but the deadline gap in §3 blocks its use as the accepted expiring-proof writer.
- Trusted operator-maintained policy: viable explicit closed administrative configuration/recovery, but manual edits alone do not preserve browser mutations through the same API. It is not the self-service solution.
- Embedded transaction database: improves multi-record transactions and independent-client concurrency; does not itself solve the same deadline, authority, restore or publication problems. Compare it against this narrower envelope, not against a fictitious JSON database.

Scope boundaries remain unchanged:

- [D25](board-desk.md#d25): identity, independently current exact-team eligibility, approved Desk membership, exact space audience and applicable Board rights are separate conjuncts. Login never enrolls or bootstraps an administrator. Board writes retain project attribution; this snapshot supplies no human attribution evidence.
- [D22/D23 and Q5](board-desk.md): the journal remains a separately reviewed attribution/decision/recovery design. This file is genuine configuration, not that journal. No decision, release, cancellation cutoff, receipt/outbox, task, lease, dependency, result or Board credential goes into it. Zero new release sends.
- D24: no LC.files, N3 or narrow-read work. No production topology change: the single-host profile is an explicit local installation envelope, not a claim that a Vercel Function filesystem is persistent or that D25's production prerequisites are met.
- [Delivery inventory](board-desk-delivery-evidence.md) and [corrections](board-desk-delivery-corrections.md): G-1, D-3, G-3, R1, all phase/milestone obligations remain. Ordinary preferences/configuration may be persisted in separately authorized cuts; that permission is not authorization for delivery evidence or session storage.

## 2. Actual composition and the change point

These are existing paths/symbols, not proposed parallel handlers.

| Existing source | Observed behavior and design consequence |
| --- | --- |
| [`config.ts`](../../src/server/config.ts) | `AccessConfig` is tenant/installation/Board + exact `(issuer, subject)` roster + canonical space audience/approvers. It explicitly requires a current authoritative snapshot. Storage metadata belongs in an envelope, not JWTs or this identity type. |
| [`desk-routes.ts`](../../src/server/desk-routes.ts), `DeskLocalBoard` | `#published`, private policy/config epoch maps, `#rosterLineage`, `#membersHandler` and `#retired` govern one process. `registerPolicy`/`publish` reject stale roster policy only while that owner remembers its lineage. A newly constructed owner can accept the old provisioning config. Persisting a numeric revision without changing that startup path does not fix re-admission. |
| Same file, `bindMembersHandler` → `replace` | Member removal/set-role and `change(expected, next)` converge on one canonical switch. It stages a successor with the same `boardRevision`, advances `rosterEpoch`/publication revision and rotates download generation; it updates the existing command publication, then assigns `#published` without callbacks or yield after its owner comparison. Removal prunes the target from every space's audience and approvers. Surviving settings and sibling command attempts are retained. This is the insertion point, not an HTTP middleware that saves later. |
| Same file, `memberAccess.post` | `/members/remove` and `/members/set-role` verify literal ingress, action-specific CSRF, a session-bound form MAC/revision and the **original** `StoredSessionContext`. `admit` re-inspects the exact lifecycle/context, expiry, identity, team eligibility and current admin role. After the switch, another read checks that same session and exact committed publication; a superseded receipt is `unknown`, and lost authority withholds the response. The catch currently assumes staging failed before the switch; disk errors after an effect cannot use that assumption. |
| [`membership-pages.ts`](../../src/server/membership-pages.ts) | The invitation and `/members/space-access/:id` forms share `owner.admit`, `owner.mutation`, `owner.change` and original-session receipt checking. The last awaited action check precedes synchronous `ctx.change`. Space editing additionally retains real Board-read/settings witnesses. An independent store added only to `/members/remove` would leave other writers capable of replacing the canonical policy. |
| [`member-invitations.ts`](../../src/server/member-invitations.ts) | Pending offers are handler-local Maps. Issue/revoke mutate those Maps; accept calls `ctx.change` to add the exact recipient and removes any latent audience/approver entries for that recipient. `pruneAdmins` invalidates offers after inviter role loss. Handler rebinding clears offers. Persisting acceptance without atomically accounting for offer consumption/revocation/generation would invent an incomplete durable invitation contract. |
| [`space-membership.ts`](../../src/server/space-membership.ts) | `editSpaceMembership` distinguishes add/remove audience and add/remove approver. Audience removal also removes approver membership; additions require target eligibility. A Desk designation is not a Board grant or an accepted approval. Its present process-local disclosure would need mode-specific wording. |
| [`desk-routes.ts`](../../src/server/desk-routes.ts), `createDeskSettings` / `joinRosterSettings` | Joined settings must bind **before** member registration. It requires the exact source, auth binding, session supplier, clock and initial policy object. Later it resolves the canonical roster lineage without replacing the independently supplied settings proof. Do not deserialize fake proof objects, refresh their timestamps, or rebuild the whole Board owner on each save. |
| [`space-settings.ts`](../../src/server/space-settings.ts) | Ordinary display/template rows have their own process-local Map, opaque observations, proof windows and mutation boundary. An `AccessConfig` snapshot does not persist those rows. Do not claim a space rename or notification preference is durable merely because audience changes are checkpointed. |
| [`local-auth.ts`](../../src/server/local-auth.ts), [`auth.ts`](../../src/server/auth.ts) | `createLocalAuthLifecycle` has real process-local session/attempt rows and exact opaque contexts; `close` destroys them. `AuthLifecycle.issueSession` explicitly requires a finite trusted sample at atomic commit. `createConfigAuthenticator` says its evidence is an observation, **not a commit fence**. No file adapter to this lifecycle is proposed. |
| [`local-start.ts`](../../src/server/local-start.ts), [`local-entrypoint.ts`](../../src/server/local-entrypoint.ts) | `--config` imports operator-trusted executable composition. `startLocalDesk` reserves a loopback HTTPS listener, returns unavailable before installing the handler, calls `compose(origin)`, checks exact active publication, then installs `createDeskReadHandler`. Shutdown withdraws the handler, retires downloads/commands and joins requests before application cleanup. Durable attachment must be acquired before composition/any protected publication and retained through cleanup. No fallback module or public bind is introduced. |

Existing evidence is intentionally narrower than a restart pass. [`members.test.ts`](../../tests/contract/members.test.ts) RM1 proves the actual removal route changes one installation's canonical policy without changing team membership, sessions or Board state; RM6 and the role cases exercise response loss, stale handlers and superseded receipts **in that process**. [`member-invitations.test.ts`](../../tests/contract/member-invitations.test.ts) exercises exact recipient, role loss, expiry and handler rebind. [`space-membership.test.ts`](../../tests/contract/space-membership.test.ts) verifies real audience/approver changes, the original actor at edit/receipt, retained Board revision and no Board writes. None kills the application and recovers the changed roster from disk.

The construction order is visible in [`desk-loopback.ts`](../../tests/support/desk-loopback.ts): construct `DeskLocalBoard`; register/publish policy; join settings to that owner; register members with the same lifecycle/clock; construct the route handler. The durable profile must preserve those identities and order. It must replace the **source of the initial canonical config**, not add another settings authority alongside it.

## 3. Accepted I2h cross-check: a real unresolved boundary

The controlling comparison is [I2h.a §5](board-desk-i2ha-plan.md#5-exact-transaction-and-auth-predicates), [its rereview](board-desk-i2ha-plan-rereview.md) and [the standalone seam review](board-desk-i2ha-seam-plan-review.md).

1. I2h requires finite store-owned time at the atomic commit, strict live deadlines and applicable lower bounds. Its §5 expressly applies the temporal obligation to **non-session mutations with expiring proofs**. Actor, inviter/recipient, survivor, eligibility, bootstrap and recovery evidence are not timeless permits.
2. A clock check followed by `renameSync` is still a check **before** a system call that can block or be descheduled. File `fsync`, directory `fsync` and error handling follow it. No inspected Node API accepts an authorization deadline or conditionally aborts the irreversible replacement if that deadline passed.
3. Checking again after rename/fsync can withhold a response or close admission, but cannot turn an already durable grant into a rejected transaction. Rewriting the previous file is another operation, not rollback; a crash can occur before it. A timeout, larger expiry margin, synchronous JS, advisory lock or supervisor does not close this gap.
4. The accepted Map seam deliberately permits no external read, fault hook or await between its final sample and its in-memory mutation. Moving that sample earlier and calling disk flush an acknowledgement is **not** proof of I2h's durable transition. A synchronous SQLite `COMMIT` has the same distinction.
5. I2h additionally requires target credential generations/login fences, remove/re-add protection, invitation invalidation, fresh login after enrollment, independently current survivor eligibility, G/A separation and controlled old-worker exclusion. Today's process-local role changes intentionally keep identity sessions; existing tests assert that fact. A file added to `replace` does not silently implement the stronger plan.

**Full-authority writer verdict:** unproved on these primitives. Preserve I2h/I2had as blocked at its actual gate. The missing primitive is a proved deadline-conditioned irreversible transition, not merely an external database or network service. No evidence here establishes that changing storage engines supplies it.

**Bounded reduction distinction:** persisting a ceiling after an already authorized synchronous in-process reduction can only retain or remove permissions. It supplies no new privilege or durable credential. Its local effect can retain the existing no-I/O check/switch boundary; the later file write is a conservative restart checkpoint. It may retain a restriction even when the requester never receives success. This is **not equivalent** to I2h's atomic configuration operation/error contract. It is reviewable only with that distinction and explicit accounting; if strict durable deadline semantics are demanded even for this denial checkpoint, do not ship it under this proposal either.

Do not generalize this reasoning to promotion, invitation acceptance, adding audience/approvers, or clearing a restriction. Those produce new authority and cannot use “safer to retain” as an excuse for late durable authorization. Nor does merely persisting ordinary configuration select a human-attribution or decision journal.

## 4. Alternatives on the actual criteria

| Criterion | Whole snapshot + exclusive owner | Trusted operator policy | Embedded transaction database |
| --- | --- | --- | --- |
| Same existing signed mutation API | Can checkpoint its canonical result; every policy-changing path must participate. | Manual file editing does not satisfy this. An automatic saver needs the same canonical hook and failure protocol as the snapshot. | Can back the same owner; route composition still needs deliberate migration. |
| Atomic complete configuration | One bounded file replacement contains roster, roles, audience and approvers together. | Same replacement mechanics if edited safely; ad hoc overwrite/truncation is not enough. | Native transaction over all affected rows; useful once invitations, generations and multiple config families really belong in one transaction. |
| One writer / stale readers | Kernel lock + exclusive lifetime owner + no independently publishing process. File rename is not CAS. | Closed application and exclusive maintenance owner. | Engine locking serializes database writers, not stale `DeskLocalBoard` publications or external directories. |
| Commit-time deadlines | Not established by rename/fsync. Reduction checkpoint is a separate bounded contract. | A continuously held OS administrative capability is a different authorization mode, not a browser proof with its expiry waived. Hosted recovery proof still needs its accepted rules. | Not established merely by `DatabaseSync`, `BEGIN IMMEDIATE`, a SQL predicate or busy timeout. |
| Normal restart | Small explicit real-disk contract; no boot merge. | Reloads what the operator actually saved, not unsaved browser changes. | Real on-disk reopen is straightforward under the engine/filesystem contract. |
| Restore / rollback detection | Same-file version, checksum, hash chain and retired flag cannot detect an entire matching rewind. | A separately controlled current policy can be recovery authority only if it actually survives outside the restore and is independently approved. | Restored epoch rows/WAL are not an independent current authority either. |
| Operational surface | No npm dependency or external DB process; Linux supervisor, private disk, lock and crash/error protocol are mandatory. | Lowest runtime write surface; operator burden, downtime and no routine self-service persistence without additional code. | No external server needed with Node's embedded module; schema/migrations, transaction/backup settings and storage failures still need ownership. |
| Growth | O(snapshot bytes) per edit; appropriate only for small, infrequent administrative edits. | Manual work grows with changes. | Better fit for many rows, query needs or frequent concurrent changes; do not hand-build a journal/index system to avoid SQL. |

Pinned evidence, not executed results:

- [`package.json`](../../package.json) pins Node **24.22.3** and Board **0.57.0**. [Node 24.22.3 filesystem docs](https://nodejs.org/download/release/v24.22.3/docs/api/fs.html) document synchronous APIs, `openSync`, `writeFileSync({flush:true})`, `fsyncSync` and `renameSync`; async filesystem calls are not synchronized automatically.
- [Pinned `lib/fs.js`](https://github.com/nodejs/node/blob/v24.22.3/lib/fs.js) implements `renameSync` via `binding.rename` and `fsyncSync` via `binding.fsync`, without a deadline argument. It also rejects `fsyncSync` with the Node permission model enabled. The selected launch profile must actually support these operations; do not quietly suppress that error or bypass host policy.
- [Linux `rename(2)`](https://man7.org/linux/man-pages/man2/rename.2.html) establishes atomic pathname replacement on the supported same-filesystem path, not power-loss durability or compare-and-swap. [Linux `fsync(2)`](https://man7.org/linux/man-pages/man2/fsync.2.html) requires a separate directory fsync for the directory entry; device/filesystem behavior remains a deployment assumption to verify.
- [Node 24.22.3 `node:sqlite`](https://nodejs.org/download/release/v24.22.3/docs/api/sqlite.html) is **Stability 1.2, release candidate**, not “missing”, and `DatabaseSync` is synchronous with a configurable busy timeout. [The pinned bundled header](https://github.com/nodejs/node/blob/v24.22.3/deps/sqlite/sqlite3.h) identifies SQLite **3.54.1**. That is source evidence, not a runtime `sqlite_version()` measurement.
- [SQLite's atomic commit description](https://www.sqlite.org/atomiccommit.html) separates writing/flushing data from the eventual commit marker and states its OS/device assumptions. Transactions are a material engineering benefit, not an expiry-conditioned storage primitive. An eventual engine comparison must verify its actual compiled version, flags, journaling/synchronization, error and independent-client behavior.

D23 rejected SQLite for a particular J.store deterministic lock-wait witness. That does not prohibit SQLite for configuration, and it does not select PostgreSQL for this different cut. Conversely, choosing a file or embedded engine here neither reopens D23 nor passes its journal cases.

## 5. Smallest private snapshot profile

The following names and interfaces are **proposed**, not existing APIs.

### Data and ownership

One installation has one private persistent state directory and one canonical `policy.json`; each save writes one unique sibling temporary file. No task/cache database, append-only activity log, credential lookup file, or human action history is added.

Envelope:

- schema family/version and required reader/guard protocol;
- exact tenant, installation, Board, trusted issuer and audience;
- operator-selected configuration resource ID and administrative generation;
- digest of the explicitly approved initial policy/binding; it is a comparison key, not proof of approval;
- positive revision serialized as a canonical decimal bigint string, rejecting overflow rather than resetting;
- `active` or `retired` resource state;
- the complete constrained `AccessConfig`, plus a checksum of the canonical envelope content.

Store only ordinary authorization configuration. Do not serialize `DeskLocalBoard` tokens, WeakMaps, session contexts, process source/principal objects, Board rights/eligibility observations, command attempts, pending invitations or display-row observations. Recreate those from their actual current owners at attachment.

Use a canonical encoding over a closed, strictly validated schema. Preserve exact JS identity strings without trimming, Unicode normalization, case folding or delimiter joins; JSON escapes can preserve NUL/lone-surrogate code units. Reject malformed UTF-8, unknown/duplicate fields, invalid roles, duplicate identities/spaces, inconsistent scope, malformed revisions and invalid audience/approver relationships. One approach is strict shape validation followed by an exact comparison with the canonical re-encoding, so a duplicate-key input cannot be silently adopted by `JSON.parse`. Specify and test a finite administrative snapshot-size limit before adoption; a limit is an operational constraint, not a product roster-capacity claim.

The initialized full policy is the maximum approved local policy for this generation. Runtime transitions must preserve binding and space identity and satisfy `next ≤ current`:

- member identities can only disappear;
- an existing role may remain equal or change `admin → member`, never the reverse;
- audience and approver identity sets can only shrink;
- removing a member removes all its audience/approver entries; removing audience removes its approver entry;
- no other field changes as a side effect.

Keep the existing no-self-edit rule. The original acting administrator must still be a current eligible administrator at the local switch; in this no-self profile that actor supplies a distinct usable surviving administrator. A general last-admin writer must implement I2h's fuller survivor-evidence rule rather than trusting `access.ts`'s structural admin count alone.

Do not reload the initial maximum as the current roster. The current checkpoint is the complete canonical policy; the maximum only rejects accidental widening or a mismatched binding. An independently supplied newer restriction is applied by intersection/explicit closed transition, never by union. Changed baseline identity, digest or generation requires closed administrative reconciliation, not automatic import.

### Filesystem trust boundary

Use a dedicated non-root service identity, state directory `0700`, snapshot/temp files `0600`, and a private parent whose ancestry is not writable by unrelated users. The root/operator-owned launch module, supervisor control record and **stable lock inode** must not be replaceable by the service identity. Readers of configuration are the canonical owner, not browser-selected paths.

Open existing files without creation; reject symlinks/nonregular files, unexpected owner/mode, multiple hard links and wrong resource paths. Use `O_NOFOLLOW` where supported and inspect the opened descriptor. It protects the final path component, not hostile writable ancestors; the protected ancestry is part of the contract. A mount/path/inode mismatch is closure, not permission to recreate the directory. No hot external edits/file-watcher adoption. The host operator and application code are trusted; `flock` does not defend against root or arbitrary malicious code running with the writer's credentials.

Support only a proved local persistent filesystem with same-directory rename and file/directory fsync. No tmpfs, ephemeral container layer, Vercel scratch path, object-store mount, NFS/SMB, cross-device replacement or unproved durability flag. Flush on every acknowledged mutation, not on shutdown.

## 6. Initialization, attachment and current publication

**Initialization is a separate closed administrative operation. Normal startup has no create-if-missing branch.** The operator supplies the exact independently approved initial roster/space policy and immutable installation binding; no first visitor, email lookup, boot environment variable or Board profile supplies the initial admin. Local operator provisioning is not hosted deployer verification.

Initialization reserves the resource under the same exclusive attachment guard, validates never-provisioned status from the operator's control authority, writes/fsyncs the initial complete snapshot and its directory, and marks that resource provisioned while still closed. A crash between the file and control update leaves it closed for exact administrative reconciliation; an existing snapshot is not adopted merely because it matches a requested filename. The control authority remembers prior provisioning/retirement independently of the snapshot's existence.

| Startup observation | Required behavior before handler installation |
| --- | --- |
| Opt-in absent | Existing explicitly process-local composition remains that mode; never describe it as durable. It cannot be selected as a fallback after durable open fails. |
| Opt-in present, exact valid existing active resource, exclusive attach obtained | Decode the stored policy, verify binding/baseline/protocol and supervised attachment, then construct the canonical owner from that policy only. |
| Expected file/root absent, including a missing mount | Unavailable/closed. No empty roster, default members, fresh initial admin or new resource ID. |
| Corrupt, truncated, unsupported/future schema, invalid identity graph/checksum/permissions | Quarantine the installation. Do not select an older `.bak`, temporary file or boot roster as a convenient replacement. |
| Snapshot or independent resource control says retired; disagreement between them | Closed. Process stop is not resource retirement, and process restart cannot unretire an installation. |
| Lock contended, old worker unsettled, source/binding mismatched, current authority unavailable | No attachment and no protected response. Waiting/elapsed time is not proof that the other owner stopped. |
| Restore, copied data, uncertain provenance or unknown prior checkpoint outcome | Closed reconciliation under §9, not ordinary startup. |

Attachment order:

1. Acquire the supervised exclusive resource before importing a composition that could publish protected state. Resolve actual existing private disk and resource control, not a flag asserting that a lock was obtained.
2. Load/validate the checkpoint once while no competing writer can operate. In the stated same-disk/no-restore envelope this is the **current local configuration authority**, not a cache. A fresh timestamp on a backup cannot establish that envelope.
3. Create a fresh `createLocalAuthLifecycle` and process incarnation; old cookies, login attempts, form MACs and opaque contexts are not restored. Independently establish current exact-team eligibility and current registered Board source/principal/rights. A valid roster file alone does not make any person currently eligible.
4. Construct one `DeskLocalBoard`; use its actual `revise` capability for the supplied Board observations, `registerPolicy` with the loaded policy and `publish`. If ordinary settings are enabled, join them to this exact policy/source/auth/session/clock before `registerMembers`; do not reconstruct stale settings proofs from disk.
5. Register the original mutation routes with the one checkpoint owner; install `createDeskReadHandler` only after all identities and authority checks pass. Continue its rechecks after each await and at publication, including zero-acquisition Home, files and command paths. Retain shared reconciler ordering; do not key a new reconciler per deserialized/session wrapper.
6. After restart, fresh login for a removed subject still yields identity only and no protected access; fresh login for an eligible retained subject positively serves the permitted space. Unknown eligibility denies both independently of the checkpoint.

This proves only current local configured membership within the controlled attachment boundary. It does not invent a real production directory, refresh previously observed Board rights or close X2/X3. If a real current supplier is unavailable, protected admission remains unavailable even when disk persistence works.

## 7. Ordered reduction checkpoint through the same API

A persistence callback after a 200/303, saving only during shutdown, or calling the public `publish` again after a mutation is not acceptable.

For the reductions profile, extend the existing canonical `replace` operation with a typed internal checkpoint result and a latched fatal/unavailable state. Do not expose a generic browser-controlled “save config” endpoint.

1. **Authenticate normally.** Retain original session handle, action-specific CSRF, target/role/mode, expected form revision, exact active handler/publication, lifecycle/source bindings and current team checks. Decode the full resulting policy and verify the monotone relation. Additions are rejected explicitly before any effect; never silently fall back to process-local success.
2. **Prepare before the final local transition.** Stage immutable successor structures and canonical snapshot bytes for expected revision `r → r+1`. Create a unique sibling with `O_CREAT|O_EXCL`, private mode and no symlink following; write all bytes and fsync that file, checking every error and closing its descriptor. The temporary name is never attachable authority. Do not truncate `policy.json`.
3. **Recheck after staging.** Disk I/O can cross deadlines. Re-resolve the original stored session, active handler/config/publication and independently current eligibility; verify action, target, expected revision and relevant settings/read witnesses again. An expired, rotated, revoked, different-session, wrong-team or superseded actor cannot commit because an earlier check passed. Staging rejection leaves the canonical policy unchanged.
4. **Retain the existing synchronous local commit.** After the final trusted time/currentness sample, perform the no-callback/no-await in-memory switch and dependent pruning without inserting filesystem calls into that check/switch interval. Keep the existing Board revision, settings lineage, sibling command owner and download-generation invalidation. This is the existing local authorized reduction, **not a claim of irreversible durable commit**.
5. **Checkpoint before returning control.** In the same synchronous call stack, rename the fully flushed sibling over `policy.json`, then fsync the directory. Only now record the checkpoint as acknowledged and allow route continuations to use the new publication. No JS callback, observer, hook, protected response, separate worker or next mutation may run between the local switch and this completion. The process-wide read/write owner is closed on any uncertain result. Slow disk stalls the whole small application; that is an explicit cost.
6. **Use the existing receipt discipline.** After checkpoint success, perform the ordinary awaited receipt read and original-context/current-publication check. Return `removed`, `role-changed`, or the existing native 303 only if both checkpoint and receipt qualify. Post-effect revocation/expiry/supersession can still withhold success. Never relabel that completed local change as known no-effect, mint a new intent automatically, or replay a stale form after restart.

The monotone-checkpoint argument is limited: late persistence retains a restriction selected at the valid local transition; it cannot install a new member/admin/audience/approver or issue a credential. An unacknowledged restriction can survive. This is precisely why it is **not** a replacement for the accepted full durable writer. Merely putting full mutable policy through the same sequence would move a privilege grant's durable authorization past its deadline without proof.

Failure cases must be represented by phase, not swallowed by the current `/* Staging failed before the switch. */` catch:

| Failure point | Local result and restart interpretation |
| --- | --- |
| Before local switch: validation, staging write/fsync, final session/team/revision failure | No canonical effect; remove only the known owned temp when safe. Old complete checkpoint remains. A storage-integrity failure can still require closure. No success. |
| Local switch happened, replacement not proved | Do not resume serving the old or new policy as if persistence succeeded. Retire the owner, close protected ingress, preserve uncertainty. No inverse write. After process loss the old checkpoint may remain: this operation was not acknowledged as durable. |
| Rename may have occurred, directory fsync failed or response to the owner is lost | Unknown; current file can be old or new under the supported crash model. No success, no auto-initialization, no automatic replacement using boot state. Reconcile while closed; unreadable/inconsistent state stays closed. |
| File and directory flush completed; actor receipt failed or network response lost | Reduction is checkpointed but requester has no success proof. Re-read after fresh authority/session; do not retry the old context. |
| Success response completed; process later restarts on the same intact resource | Revision and reduced policy must survive. New sessions, form contexts and source capabilities are required; removed people are still absent. |
| Device loses acknowledged data, filesystem violates flush contract, operator restores/copies an older file, or entire host image rewinds | Outside normal-restart durability; use §9. A counter/checksum cannot turn this into a detected, recovered case by itself. |

No guarantee that a request which died before a durable acknowledgement survives a process/power loss. If a client timeout could have hidden success, it must read current state after recovery. No promise that already delivered protected bytes, already sent Board writes or other external effects can be recalled by a roster checkpoint.

### Which mutations this profile can honestly expose

| Existing operation | Reductions profile |
| --- | --- |
| `/members/remove` | Candidate durable checkpoint for exact non-self removal and all its audience/approver pruning. |
| `/members/set-role` | Candidate checkpoint for `admin → member` only; `member → admin` explicitly unavailable in this profile. |
| `/members/space-access/:id` | Candidate checkpoint for `remove-audience` and `remove-approver`; additions explicitly unavailable. Preserve real space/Board access witnesses. |
| Invitation issue/accept/reissue | Not offered as durable enrollment. Disable issue/accept in this profile; do not issue an apparently useful offer that cannot be accepted. No pending offers survive attachment. Existing process-local mode retains its own contract. |
| Invitation revocation | No persistent pending-offer store is claimed. Offers from an earlier handler are unusable, not reconstructed. A future durable offer lifecycle needs atomic consume/revoke and exact deadlines/generations. |
| Display rename, templates, notification preferences | Remain truthfully process-local unless separately integrated and reviewed. Do not silently persist every Map. An own-preference value is ordinary config, not proof of scheduling, delivery or authorization at a durable commit. |
| Administrative re-add/promotion/recovery | Separate closed, explicit, independently authorized operation; never automatic boot merge or a hidden “reset” UI. Full signed mutation support remains in scope for the later writer. |

This capability restriction must appear in local configuration, the real member/space surfaces and direct HTTP behavior. It is a proposed bounded option, not permission to remove any product AC or quietly reduce the requested general persistence work.

## 8. Exclusive owner and restart fence

The storage and HTTP owner is one Node process/event loop. No clustered workers, independent publishers, write-capable worker threads, same-volume second service or rolling overlap in this profile.

Use an operator-owned supervisor/launcher and a permanent, separately located lock inode. [Linux `flock(2)`](https://man7.org/linux/man-pages/man2/flock.2.html) supplies real exclusive nonblocking lock contention; it is advisory, associated with an open file description and released when all its references close. [util-linux `flock(1)`](https://man7.org/linux/man-pages/man1/flock.1.html) documents `-n` and `--no-fork`: an exec'd application can retain the lock. A Node Map mutex, stale PID file or `open('wx')` lock with stale-file deletion is not equivalent.

Required deployment behavior:

- Acquire the stable guard before resource load; fail a contender before protected listener/handler activation. Never lock the replaceable snapshot inode itself.
- The service user cannot unlink/replace the guard or its parent. The supervisor enforces one approved executable/configuration and does not grant an alternate service a bypass. A Boolean environment variable such as `LOCK_HELD=1` is not evidence.
- Keep the lock held by the actual application lifetime, not only a parent that can die while a child remains. Never release it while descendants may publish/write. Reusing one inherited locked descriptor across multiple active workers is not mutual exclusion between those workers.
- Close begins by withdrawing protected admission and retiring capabilities. Stop accepting new requests, destroy/re-authorize affected streams/files, join admitted route and body work, close the auth lifecycle and owned Board resources, then release the guard after verified process/descendant termination. The existing `close()` join is useful in-process evidence, not proof about an escaped child.
- A paused old worker that still owns the guard prevents attachment. A supervisor may terminate its own full process group/cgroup and wait for actual exits. A kill request, lease expiry or deadline alone is not an exclusion witness. An uninterruptible/still-live process means availability loss, not permission to start another writer.
- Failure of the supervisor must not orphan an unguarded publisher. Prove this with the actual launch/exec/descriptor and cleanup arrangement. Root/operator access is trusted, not defended by an advisory lock.

There is no atomic transaction between a file and the network. The fence is: no success before flush; no new protected work while checkpoint status is unknown; no replacement owner before old use is excluded; then reconstruct from the canonical stored result with fresh request authority. This orders Desk-local publication. It does not fence an independent Board CLI writer, establish Q5, or stop a provider call already handed off.

## 9. Normal restart, backup restore and explicit recovery

### What is locally verifiable

A normal restart means the supervised application stops/exits and another instance attaches the **same unchanged persistent resource**, without restore/copy/reseed and with all prior owners excluded. Successful file and directory flush plus valid current resource/binding make the stored reduced policy usable as local configuration. Live session/team/Board admission still has to pass before any protected response. A host reboot on intact storage can preserve the bytes under the same durability assumptions; autonomous reattachment additionally needs the supervisor's current binding/admission authority to survive or be re-established.

Do not call a backup restore a restart. If the operational system cannot distinguish an ordinary attachment from a restore, mark attachment uncertain and keep it closed until administrative reconciliation. The application cannot establish “no restore occurred” by examining the same file it is asked to trust.

### What a file cannot prove

A checksum proves consistency of the presented bytes. A signed snapshot proves who signed those bytes. A sequence number or hash chain retained with that snapshot proves only its internal history. None proves that a newer removal did not exist. Replacing `policy.json` and its adjacent marker with an older mutually matching copy defeats same-resource comparisons. Restoring an old `active` bit can also erase retirement. A fresh random process ID or current wall clock supplies no missing revocation fact.

Automatic anti-rollback for a supported restore boundary needs independently retained **G**: exact resource/generation, ever-provisioned/retired status, current admitted revision/digest and protocol. It must be owned outside that restore set with separately enforced write/restore permissions. Merely adding `guard.json` in the same backup, another table or an environment variable is circular.

A single host can supply such a resource under an explicitly verified split—for example a supervisor control volume excluded from the application's backup/restore with an independent maintenance owner. That is a concrete extra operational primitive, not a mandatory external service. It still cannot detect a malicious/accidental rewind of **both** volumes or an entire host image; an independent off-host/hardware/operator-held anchor is needed for that stronger threat model. This proposal has not provisioned or verified any such anchor.

If G tracks checkpoint digests, advancing it is a second durable operation. Acknowledge only after both snapshot and G match the original expected transition; mismatches or lost acknowledgement stay closed and are reconciled by the exact stored revision/digest. Never repair G automatically by accepting whatever snapshot startup finds. This stronger profile costs more I/O and recovery complexity and does not repair the I2h deadline gap. Without it, claim normal same-resource restart only and prohibit automatic restore reopening.

### Fail-closed administrative restore/recovery

Follow [R1](board-desk-delivery-corrections.md#5-fail-closed-migration-and-rollback-profiles-replace-p1-8-assumptions) and [I2h §7](board-desk-i2ha-plan.md#7-bootstrap-last-admin-recovery-and-controlled-restore-authority):

1. **Close outside the resource being restored.** Reject protected pages/APIs/config mutations, command preparation/send, file URLs and any implemented stream delivery. If scope is uncertain, close the entire installation. Do not leave read-only access using restored membership.
2. **Exclude old owners.** Stop/drain or terminate all old publishers/writers and await their exits. Retain the guard through this operation. If any worker might still use the target, do not attach a restored resource.
3. **Restore into a new closed resource/generation**, never overwrite the attached file. A snapshot with missing, empty or `unprovisioned` state cannot erase the independent ever-provisioned fact. No rerun of first-admin bootstrap.
4. **Obtain current A independently:** a separately authorized recovery operator approves the exact complete current Desk roster/roles/space sets, bound to installation, target resource, original recovery operation and expected generation. Current team eligibility alone does not reconstruct the narrower Desk roster. A copied backup plus a new timestamp, a local UID, or the old administrator's cookie is not this authority. If removals cannot be reconstructed, deny the uncertain identities; do not retain old grants “to avoid lockout.” Missing supported recovery authority means remain closed.
5. **Reconcile while closed.** Validate/migrate the snapshot, replace policy only with that freshly approved set, invalidate all old sessions/attempts/invitations/form contexts and stale projections, and leave external mappings/effects inactive. No Board task restoration, credential reconstruction, old decision revival or automatic retry of Board writes.
6. **Advance/rebind the independent authority** to the exact new resource/generation under the original recovery operation. Unknown acknowledgement is resolved by that original operation/result, not a fresh epoch or inferred success. If G is unavailable/lost, an independently authorized explicit recovery establishes a new binding; runtime cannot manufacture it from restored data.
7. **Rebuild actual source/rights/eligibility, allow fresh login, then deliberately open.** Prove old valid cookie/callback/context/file URL rejection and positive fresh retained-member access. Every affected protected path participates. Keep unresolved external effects and deadline-dependent grant writers disabled.

The recovery authorizer itself must obey its accepted authorization mode. Expiring hosted bootstrap/recovery proof cannot be turned into an indefinitely held operator permit to evade I2h §5. A local OS-owner provisioning mode is a separate explicit trust envelope, not hosted G-1.d acceptance. A lost recovery owner or unavailable current policy costs availability; that is the fail-closed result, not a reason for first-login administration.

## 10. Code disposition, migration and rollout

Prospective implementation inventory; none is changed by this document:

| Path | Exact responsibility |
| --- | --- |
| New `src/server/roster-checkpoint-file.ts` | Strict envelope/codec, open-existing/stage/replace/flush/close and monotone checks. One scoped resource/owner; typed pre-effect versus unknown errors. No auth lifecycle, Board API or generic storage framework. |
| `src/server/desk-routes.ts` | Bind the checkpoint owner at construction, load initial policy before publication, stage/recheck at the existing canonical `replace`, retain lineage and all callers, latch unknown storage outcomes closed. Ensure public policy-registration paths cannot bypass the loaded owner or widen a reductions-only generation. Preserve ordinary disclosure-only `republish`. |
| `src/server/membership-pages.ts`, `member-invitations.ts`, `space-membership.ts` | Route the same actions through that owner; enforce the profile on direct POSTs as well as controls; distinguish checkpoint failure from stale form; do not revive cleared invites or grant via an uncheckpointed path. Update the real persistence/capability disclosures, not test-only copy. |
| `src/server/local-start.ts`, `local-entrypoint.ts` and trusted composition | Explicit profile selection, guard acquired before composition, existing-resource-only open, no protected handler before readiness, retained guard through actual shutdown. Keep loopback TLS and explicit issuer/team suppliers. |
| `src/server/auth.ts`, `local-auth.ts`, `access.ts`, `space-settings.ts`, `board/local-requests.ts` | Preserve accepted seams and local behavior. No durable session adapter, stronger generation claim, second settings store or durable Board attempt added incidentally. The checkpoint's ordinary callers must compile/test against these unchanged contracts. |
| New `tests/support/roster-file-worker.ts`, `tests/contract/roster-config-file.test.ts` | Actual subprocess owner/contender/restart fixture over one owned real-disk root; production codec/write path and signed route mutations. Test-only clock/barriers are construction controls, not shipped HTTP endpoints. |
| New `tests/contract/roster-config-recovery.test.ts` | Declared restore/closed migration/old-owner exclusion and independently changed recovery policy; distinguish synthetic authority from actual supervisor proof. |

No migration should seed from the old boot module after a process-local removal has occurred. For a running installation, freeze mutation ingress, capture the **current canonical policy** under its actual owner, obtain the required administrative approval, initialize the private resource while closed and verify exact readback before the new attachment. The present product has no trusted cross-restart mutation history; changes already lost cannot be reconstructed from the boot roster. Unknown state requires explicit fresh policy reconciliation, not invented removals or broad admission.

There is no deployed prior file schema to migrate. First schema is explicitly new; any old-format test is labeled synthetic and must contain actual different encoded structure, not a version-one document with its version number changed. One reviewed adjacent migration runs while closed and under the exclusive guard, preserves exact ordinary values/restrictions, and cannot synthesize current authority. Missing/newer/partial formats and incompatible old executables refuse before protected publication. Rollback is code-only only when its reader/guard supports the current file and restrictions; otherwise refusal, not down-migration or restoration of a broader old roster. Keep D24 and unrelated work untouched.

Rollout requires independent plan acceptance of the restricted profile and its failure semantics, then real focused implementation evidence. It is opt-in, non-public and single-host. An installation that needs runtime promotion, invitation acceptance, audience additions, durable sessions or multiple active publishers does not qualify. It must retain honest process-local operation until a separately reviewed full writer is available, or use explicitly closed operator administration; never downgrade automatically after an error. Live pilot/deployment permission and production identity/current-team evidence remain separate gates.

## 11. Required evidence: synthetic models are not restart tests

No tests below have been run for this proposal. These are prospective gates, not existing green evidence.

### Preserve current caller contracts

Use the repository's pinned toolchain and its defined `typecheck`, `lint` and `build:core` checks after the authorized final edit. Run focused own/caller files, not unrelated suites: `members.test.ts`, `member-invitations.test.ts`, `space-membership.test.ts`, `space-settings.test.ts`, `auth.test.ts`, `local-entrypoint.test.ts`, `request-routes.test.ts`, `requests.test.ts`, `first-entry.test.ts`, `my-space-access.test.ts` and `notifications.test.ts` where the shared composition/disclosures are affected, plus the two new file/recovery contracts. Existing process-local cases remain valid; add explicit durable-profile cases instead of rewriting old process-local assertions into fake persistence proof. If UI copy/controls or read composition changes, verify the actual affected browser surfaces separately; no browser is part of this design task.

### File/profile oracles

| Gate | Distinguishing observation |
| --- | --- |
| Same API, real independent restart | Process A serves the real signed-cookie `/members/remove`; acknowledge the exact target removal, including both audience/approver sets. Terminate A and verify exit. Process B opens the same disk resource while supplied boot config still contains that target. A fresh signed login for that exact subject is denied protected Home/space/detail/command/file access; a fresh retained eligible subject succeeds. Read exact policy from B, not a parent Map or constructor seed. Repeat for demotion, remove-audience and remove-approver. |
| No disguised task persistence | Use official pinned local Board observations, not task rows in the snapshot. Keep the independent Board fixture alive where same-root continuity is asserted. The existing [`cli-interop.test.ts`](../../tests/contract/cli-interop.test.ts) demonstrates a private loopback bridge to the real SDK; reusing that transport needs source-bound reader validation, not a claim of hosted lossless reads. Verify actual task/root/history unchanged with an independent handle. A recreated Board fixture proves no task continuity. |
| Exact independent lifetime | Separate Node PIDs and separate file opens; close/reopen one object or constructing two adapters over one Map does not count. Restart old auth owners as well; fresh login denial for removed subjects is essential—old-cookie rejection alone merely proves sessions were lost. |
| Original session/team before effect | Pause after scoped auth and after temp staging; rotate/revoke/expire the **original** session, replace handler/source/binding, lose actor eligibility or change the expected revision. No canonical local switch; staging bytes cannot become authority. Also exercise post-effect receipt loss without undoing the actual reduction. |
| No widening | Direct POST for promotion/invite acceptance/audience or approver addition fails explicitly in the profile with unchanged checkpoint. Re-add via boot merge, `registerPolicy` or handler replacement fails. Same subject under another issuer and another installation remain independent. |
| Contended attach | A real OS process holds the actual stable lock; independently opened B fails before protected serving or writes. Pause A after its last online guard; B still cannot attach. After actual A/descendant exit, B succeeds. Include supervisor exit, application exit, inherited descriptor and permanent-lock-inode protection. A test-only mutex is not this gate. |
| Crash/ACK matrix | Deterministic test-only stops around temp flush, local switch, rename, directory flush and network acknowledgement; kill the owned process, restart independently and inspect the exact surviving policy. A completed success never re-admits the target; an unacknowledged uncertain restriction is not called a confirmed mutation. Record instrumented crash points separately from uninstrumented write-path smoke. |
| Actual storage failures | Permission/read-only, no-space or quota failure on an owned disposable resource, partial/truncated input, fsync/rename failures and unreadable parent. No true-success receipt, boot fallback or serving on uncertainty. A thrown mock fsync can test branch handling, not prove real filesystem durability. |
| Actual deadlines versus ACK delay | For any proposed full writer, pause after its last time predicate but before irreversible storage completion and cross each applicable deadline. Inspect committed state after process restart, not just withheld cookies/HTTP. Failure to obtain a real witness is unproved; delayed ACK after an already completed effect is a different test. Reductions-only tests must not be presented as a passing full-writer gate. |
| Schema and identity | Missing/retired/wrong resource, both retired/control disagreement orders, future/partial schema, duplicate keys, invalid graph, exact NUL/case/space/Unicode identities and bigint revisions above `2^53`. Reject rather than normalize, reseed or select an old backup. |
| Current restart authority | Stored policy alone never enables access. Wrong/missing/expired/unknown exact-team evidence or wrong Board/source/rights denies before protected output; current correct evidence plus retained membership gives a positive route. Do not serialize test eligibility as a permanent grant. |
| Controlled restore and fresh authority | Back up before removal; commit removal; close/drain; restore old bytes into a new closed resource. Independently current A must differ from the backup by that removal. Old cookie, form, invite and file URL remain denied. Missing/contradictory A/G or unresolved old worker prevents reopen; fresh approved authority/login permits the retained subject. |
| Anti-rollback honesty | Deliberately present an internally valid old snapshot with matching metadata. Without independently retained G, the bytes cannot identify the rollback; the test must record that limitation, not assert detection. With an actual separate guard, require mismatch denial and prove that the restore did not restore G. Whole-host rewind remains outside that demonstration. |
| Migration/rollback | Actual synthetic prior format migrates only closed, preserves restrictions and exact values, and does not revive auth. Incompatible executable refuses before serving. A new schema carrying an old label is not migration evidence. |

Use a private explicit real-disk test root, one owned resource per test, deterministic IPC/barrier handshakes and cleanup registered before allocation. No ambient DB, public listener, production credential or implicit fallback. Tests involving real power interruption/device flush claims require a separately authorized disposable environment; `SIGKILL` tests process death, not a power cut. File/process tests prove their observed envelope, not hardware failure survival.

The implementation must fail setup rather than skip a missing private disk, supervisor or lock capability. Check resource availability before fan-out. Any later browser/Electron/emulator launch or command expected above 2 GiB must use `~/.omp/bin/heavy-gate -n 1 -m 6G -- <cmd>`; finite gated calls are asynchronous with timeout disabled, no wrapper timeout. Browser verification is serial/prefer one, machine-wide at most two slots, with contexts and owned browsers closed in `finally`. This proposal launches none.

## 12. Costs, loss cases and what not to ship

**Costs:** whole-policy serialization and two flushes per edit, temporary additional snapshot space, event-loop stalls during disk work, one active application owner, no zero-downtime overlapping rollout, private-disk backup/restore operations and explicit closed recovery. No latency/throughput number is asserted without measurement. If this grows into incremental records, replay logs, many transactional families or multiple writers, prefer reviewing an embedded database rather than building those facilities manually.

**Deliberate loss/availability cases:** old sessions/attempts/invitations and command preparation remain process-local; a pre-ack operation can be lost or uncertain; an unacknowledged reduction can persist; failed/corrupt/retired/uncertain authority closes the installation; lost independent recovery authority cannot be repaired from its own backup. Disk/device loss and whole-authority rollback need independent recovery, not optimistic startup. Restoring configuration never undoes a Board write or external disclosure.

Do not ship:

- “save JSON on exit,” truncate-in-place writes, rename without required flushes, or success before checkpoint completion;
- `exists ? load : seed`, empty-roster bootstrap, merging boot members into loaded state, or falling back to Maps after open/permission/schema failure;
- a lockfile/PID timeout presented as old-worker exclusion, locking the replaced snapshot inode, or multiple workers sharing one inherited lock;
- full grant additions under a pre-I/O clock check, postcommit response suppression advertised as deadline rejection, or a synchronous SQLite transaction advertised as solving that gap;
- file counters/checksums/signatures advertised as independent anti-rollback evidence;
- persisted team Booleans, Board rights, credential contexts, human attribution, decisions, task truth or journal records smuggled into ordinary configuration;
- only seed/read tests, parent-held synthetic Maps as cross-process persistence, only old-cookie denial, or an always-denied recovered application as success;
- a restricted profile without visible/server-enforced limitations, or a local file result credited as full I2h, hosted entry, R1 restore, Q5 release or pilot acceptance.

**Static verification:** compared this design with the named delivery constraints, current canonical handlers and contract assertions, the accepted I2h plan/rereview/seam boundary, and the pinned Node/OS storage documentation. The design intentionally retains the unresolved durable deadline and independent-restore-authority gates. No runtime result is claimed; only this supporting proposal is authored.
