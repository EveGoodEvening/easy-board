# Desk roster configuration: embedded SQLite proposal

**Static design; not implementation, adapter acceptance, or rollout authorization.** Inspected only the delivery checkout `/root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f`, anchored to the requested product baseline `492bfd0`. Source observations are the snapshots inspected during this task, not a clean-tree or final-integration audit; concurrent fixture edits appeared during the last static check and are not owned here. No application, test, database, browser, provider, deployment, credential operation, or git mutation was run. No other configuration proposal was read. Proposed paths and tests below do not exist merely because this document names them.

## 1. Recommendation and the two different contracts

`node:sqlite` is a credible small, private, single-host configuration persistence mechanism. It does not require PostgreSQL or an external database service. It supplies synchronous conditional transactions and native file locking; it does **not** supply the accepted deadline-conditioned irreversible commit or evidence that its own file was not rolled back.

Separate these deliverables before choosing a cut:

1. **Complete durable configuration writer:** persist membership, roles, invitations and space policy through the existing APIs, including additions. A conventional SQLite transaction followed by publication is **not approvable under the accepted I2h deadline contract**. This remains a candidate, with the exact missing timing and startup-authority proofs below. It must not acquire production authority by being called “configuration only.”
2. **Bounded reduction-retention profile:** retain already-authorized, synchronously applied local permission reductions; acknowledge them only after a synchronous conditional disk checkpoint. Never increase a saved permission ceiling. Require a durable running/clean restart fence and independently current approval before publishing after restart. This is a useful, separately reviewable configuration-support cut, **not an I2h adapter or a substitute for the complete writer**. Its deliberate costs are no online promotion/enrollment/access additions, fresh login after restart, and quarantine after unclean/ambiguous shutdown. It changes neither the accepted session deadline nor the definition of a full durable authorized transition.

Recommend reviewing profile 2 as the smallest useful next cut, with SQLite as its implementation candidate. If the required product is automatic crash recovery plus online additions under I2h's atomic deadline, do not implement profile 2 and advertise that requirement as solved. The complete writer remains gated. No runtime work is authorized by this proposal.

The critical distinction: a disk checkpoint of an already completed **permission reduction** can be a system-owned retention operation. It is not a new grant made on an expired administrator's behalf. That distinction requires explicit plan review; it is not already granted by I2h. A requirement that the SQL persistence itself be the expiring human-authorized atomic transition keeps even that writer blocked. The proposal makes this choice visible rather than silently substituting statement-time authorization.

## 2. Controlling decisions and checked evidence

The [goal ledger](board-desk.md), [delivery evidence](board-desk-delivery-evidence.md), and [delivery corrections](board-desk-delivery-corrections.md) control. Relevant scope: A-1.b, A-2.b, G-1.a–d, D-3.b, `INV.read-model`, `INV.privacy`, EV01.config/EV19.config and R1. Supporting local evidence does not complete those rows.

| Source checked | Consequence |
| --- | --- |
| [I2h plan §§5–9](board-desk-i2ha-plan.md) | Applicable session, invitation, eligibility, bootstrap and recovery deadlines are live at the authorized atomic transition, not merely before I/O. Missing schema never bootstraps. Restore needs current authority outside restored data and old-worker exclusion. |
| [I2h plan rereview](board-desk-i2ha-plan-rereview.md) | Explicitly blocks non-session transitions depending on expiring proofs as well as session issuance. A narrower configuration-only proposal needs its own review. Independent timing and current-authority gates cannot discharge each other. |
| [I2h seam plan review](board-desk-i2ha-seam-plan-review.md) and [current auth contract](../../src/server/auth.ts) | `StoredSessionContext` identifies the original record/source, not just a subject. `createConfigAuthenticator` supplies action/revision evidence, expressly not a commit fence. `AuthLifecycle.issueSession` retains atomic-commit deadline requirements. |
| [Current local lifecycle](../../src/server/local-auth.ts) | Real process-local sessions/attempts with synchronous final clock checks. Restart loses them. Do not replace this with a SQLite credential store as part of configuration work. |
| [Roster plan](board-desk-roster-management-plan.md), [member contracts](../../tests/contract/members.test.ts) | Current removal is a synchronous canonical publication transition, followed by independently reauthorized readback. RM1 deliberately leaves session rows and team membership unchanged. RM6 distinguishes pre-effect failure from lost/superseded receipt. |
| [Invitation contracts](../../tests/contract/member-invitations.test.ts), [space membership contracts](../../tests/contract/space-membership.test.ts) | Accepted enrollment strips dormant audience/approver entries. Audience changes require additional real Board/settings evidence. Existing tests are in-process contracts, not disk-restart evidence. |
| [Manifest](../../package.json) | Node `24.22.3`, npm `12.2.2`, Board `0.57.0`, `@types/node` `24.19.4`. No additional npm database dependency is required for this candidate. |

### D22/D23 are not a configuration veto or a configuration approval

- **D25 remains unchanged:** verified exact `(issuer, subject)`, independently current exact-team eligibility, Desk-approved roster, exact space audience, applicable action rules and current Board rights all remain necessary. Login is not enrollment. Board shows the Desk project; this file must not supply human attribution.
- **D22 remains unchanged:** the separately authorized journal design covers creation attribution, decisions and recovery evidence, not a task mirror. Ordinary configuration is independently permitted, but this is not permission to implement that journal, delivery receipts, or an arbitrary event archive.
- **D23 remains unchanged:** PostgreSQL is the concrete J.store design choice because of its required same-invocation waiter/blocker witness. This profile refuses a contended attachment instead of claiming that witness. It neither satisfies J.store case 6c nor reselects that journal's engine.
- **Q5 remains unchanged:** no automatic unconditional release, including first send and recovery. Approver designation is not decision acceptance, exact-hold authority, or permission to unblock.
- **D24 remains unchanged:** no N3 rerun or narrow-read repair. LC.files and unrelated work are not part of this proposal.

Some older I2h review conclusions still describe Q6/Q7 as open and an older PostgreSQL pin. D22/D25 and the current ledger supersede those historical decision-status statements, **not** their accepted timing, source-binding or recovery conditions. The inspected product also now has file/download and command paths: R1 must cover them, not the older plan's three-GET inventory alone.

## 3. Actual composition: where persistence must join

### 3.1 One canonical publication, not the constructor's seed

In [desk-routes.ts](../../src/server/desk-routes.ts):

- `DeskLocalBoard.registerPolicy` copies `AccessConfig`; `publish` registers the source-bound policy and owned integration/agent disclosures.
- `#published` is the canonical pointer. `activePolicy`, `activePublication` and `currentReadAuthority` use it. With members/settings registered, callers cannot select an unrelated external policy pointer.
- `bindMembersHandler` creates `replace(original, nextConfig)`. It stages a successor policy, command publication, config lineage, roster epoch, publication revision and delivery generation, compares the active handler/token, then switches `#published` synchronously. Removal also removes the target from every space audience and approver list; role change does not grant either.
- The command owner and its in-flight attempts are retained by the membership-specific path. Ordinary `publish` retires that owner and clears invitations. Replacing the transition with `publish(registerPolicy(...))` would break same-attempt recovery and lose disclosure/default arguments.
- `registerPolicy`'s epoch/lineage protections and `#ownsMembershipLists` protect the running instance. A new process has fresh WeakMaps and counters. They are not a restart fence.

Persisting only the original `config` variable, or writing a second roster Map that routes do not consume, cannot fix the reported restart loss.

### 3.2 Original session and current authority are checked at effect and receipt

`memberAccess.post` authenticates action-specific CSRF and the original `StoredSessionContext`, validates the MAC over action/session/revision/target/role, resolves that same stored session with `inspectCurrentSession`, checks current team/admin authority, rejects self-edit, and compares the revision before `activate`. The post-effect original-cookie lookup can withhold the receipt; it cannot undo an applied change.

[Membership pages](../../src/server/membership-pages.ts) use the same original session for the native forms. `ctx.change` checks `current()`, any secondary-person predicate, response liveness and active token before invoking the canonical writer. `membershipSpaces` in `desk-routes.ts` supplies exact-source Board read witnesses and, when configured, settings proofs. Preserve those checks; a disk revision is not a substitute.

[Member invitations](../../src/server/member-invitations.ts) currently keep pending offers in a handler-local Map. Issue/revoke change that Map; acceptance changes canonical roster/space configuration and consumes/prunes the offer. [Notification preferences](../../src/server/notification-preferences.ts) are another handler-local Map. Neither becomes persistent by saving `AccessConfig`.

### 3.3 Settings are a separate value store joined to the same policy

`createDeskSettings` must join the exact Board/source/auth lifecycle before `registerMembers`. Its wrapped authority follows the roster-only lineage through `joinRosterSettings`; it does not refresh the independent eligibility or Board-rights windows. [space-settings.ts](../../src/server/space-settings.ts) owns display/template rows in a separate process-local Map. It is **not** the roster/space-audience store.

A durable roster extension must preserve the identical current `policy.config` used by settings, unchanged source/principal capabilities, unaffected display/template rows, proofs, and both disclosure families. It must not “restore” settings by reinserting them using a current administrator's credentials, fabricate fresh proof windows, or claim persistent display names/preferences unless their own writers have been migrated.

### 3.4 Real entrypoint seam

[startLocalDesk](../../src/server/local-entrypoint.ts) creates a loopback TLS listener with no usable handler, awaits trusted `compose(origin)`, validates the paired auth/sign-in and active Board publication, then installs `createDeskReadHandler`. During composition it emits only generic unavailable/bad-host responses. Shutdown clears the handler, retires Board delivery/commands, joins pending route work, then calls application cleanup.

[local-start.ts](../../src/server/local-start.ts) loads an explicitly selected trusted module. The [README composition](../../README.md#start-a-configured-local-desk) currently republishes `approvedRoster`/`approvedSpaces` from that module. Its `operator-authority.mjs` is a required external integration, **not supplied code or proof of current approval**. Persistence must be explicitly constructed there before the first publish; no directory discovery, environment-selected fallback roster, or HTTP initialization endpoint.

## 4. Engine comparison and the timing rejection

### 4.1 Exact Node evidence

Primary sources inspected:

- [Node 24.22.3 SQLite API](https://nodejs.org/download/release/v24.22.3/docs/api/sqlite.html): `DatabaseSync` APIs execute synchronously; the module is stability **1.2, release candidate**, not stable. Constructor busy `timeout` defaults to zero. Prepared statements support bound values, BigInt and changed-row counts. Extensions are disabled by default; defensive mode is enabled by default in this pin.
- [Pinned Node implementation](https://github.com/nodejs/node/blob/v24.22.3/src/node_sqlite.cc): `DatabaseSync::Open` uses SQLite read/write/create flags for an ordinary writable path and sets `sqlite3_busy_timeout`. It also enables `sqlite.db.query` diagnostics tracing when subscribed. Its trace callback publishes expanded SQL and the connection object into JavaScript. “Sync” therefore does not mean “cannot call JavaScript.”
- [Pinned SQLite header](https://github.com/nodejs/node/blob/v24.22.3/deps/sqlite/sqlite3.h): bundled source identifies SQLite **3.54.1**. This is source evidence; record `sqlite_version()`/`sqlite_source_id()` and actual binary provenance in a later fixture rather than assuming every separately built Node binary uses it.
- [SQLite atomic commit](https://www.sqlite.org/atomiccommit.html), particularly §§3.7–3.11: journal/database flushing and journal invalidation follow statement execution. Those steps can take time or fail.
- [SQLite locking mode](https://www.sqlite.org/pragma.html#pragma_locking_mode), [synchronous](https://www.sqlite.org/pragma.html#pragma_synchronous), and [journal mode](https://www.sqlite.org/pragma.html#pragma_journal_mode): EXCLUSIVE connections retain acquired locks; rollback mode with `synchronous=EXTRA` adds the DELETE-journal directory synchronization. Filesystem/OS/device guarantees remain assumptions, not application proofs.

### 4.2 Comparison

| Candidate | Useful property | Cost / limit | Disposition |
| --- | --- | --- | --- |
| Private `node:sqlite` file, one connection, conditional update | Native transactional crash handling and actual interprocess file-lock contention; no new package or database server | Sync disk I/O blocks this Node event loop; built-in module is release-candidate; file/backup custody still required | Preferred for separately reviewed reduction retention |
| Synchronous JSON snapshot, temp write + file sync + atomic rename + parent-directory sync | Very small visible format; no SQL/schema engine dependency | Rename is not CAS. Needs a stable independent OS lock held across file replacement, exact initialization/dirty-state protocol, codec/corruption rules and recovery. PID/stale lock files are not exclusion proof. Rewrites the whole snapshot | Simpler alternative when an already verified single-process supervisor owns an OS lock; otherwise custom mechanics outweigh savings |
| Full SQLite configuration writer | Same local deployment footprint; can atomically update roster/invites/policies in one transaction | Cannot establish the accepted deadline-conditioned irreversible commit merely by using synchronous calls | Do not activate on present evidence |
| External PostgreSQL service for this bounded need | Useful for independently publishing writers and the separate journal requirements | Provisioning, identities, backup/restore and connection lifecycle costs; does not itself solve the accepted timing or independent rollback anchor | Not required to retain local reductions; no preparation requested |

The JSON alternative has the **same** deadline and rollback limitations. It is not recommended as a way around the I2h review.

### 4.3 Why the tempting full-writer transaction is insufficient

The obvious algorithm is: stage immutable successor; `BEGIN IMMEDIATE`; read exact binding/revision; recheck the original session and fresh authority; conditional `UPDATE ... WHERE revision = ?`; verify one changed row; `COMMIT`; synchronously publish; then reauthorize the HTTP receipt.

This orders competing revisions and can make an acknowledged removal survive process restart. It does **not** make the original session/offer/proof live at SQLite's irreversible commit. A scheduling or fsync delay remains after the last clock predicate. `timeout: 0`, `BEGIN EXCLUSIVE`, a SQL time function, a commit hook before journal finalization, a generous margin, or withholding the later response cannot close that interval. No supported Node 24.22.3 operation inspected here makes an expiry decision indivisible from durable commit.

This is a source-based rejection of that proof, not a runtime-observed failure. Keep full promotion, invitation issue/acceptance, audience/approver addition, bootstrap/recovery grants and durable `AuthLifecycle` activation blocked. Local denial-retention below has a deliberately different contract; it must not be cited as passing these predicates.

## 5. Bounded profile: one retained permission ceiling

### 5.1 Authority algebra

Retain a complete **upper bound**, `C`, on Desk permissions, not an independent grant source. Before any live publication combine it with independently current approved Desk policy `A`:

`effective Desk policy = intersection(A, C)`

For exact identity tuples, the role order is `absent < member < admin`. Intersect roles by the smaller value. Intersect canonical space IDs, audiences and approvers; an approver must also survive the audience and roster intersections. Never union seed configuration into the file. Absence is denial, not “load the default.” A persisted empty ceiling is valid deny-all configuration, not first-installation evidence.

`A` is **not** team-directory membership. It is the independently approved Desk grants for this installation; D25's current team predicate and actual Board action rights remain additional checks on every use. `C` alone cannot approve a person, authorize the app after a restore, or supply fresh Board rights. Keeping only the current ceiling avoids a historical people/activity journal; no task/thread/result records are stored.

Each runtime update must satisfy `C_next <= C_current` and `effective_next <= effective_current`. Compare exact sets/roles, not counts. Do not copy the whole request's config and assume it is a reduction. A stored removed identity cannot return through an unchanged boot roster, ordinary `registerPolicy`, handler replacement, role promotion, invitation acceptance or a new process.

Derive `C_next` by applying only the exact requested reduction to `C_current`, including that operation's required audience/approver cleanup. Do not checkpoint the entire effective intersection back as the ceiling: a temporary absence in `A`, an expired team observation or lost Board right is not an administrator's permanent removal. Preserve all unrelated ceiling entries. Independently current evidence may deny their use without rewriting their saved configuration.

### 5.2 Honest operation matrix

| Existing API / state | Reduction-retention profile | Full configuration obligation retained |
| --- | --- | --- |
| `POST /members/remove` | Same JSON/CSRF/form contract. Remove roster entry plus all audience/approver entries; checkpoint the resulting ceiling | Full I2h credential-generation/login-fence transaction remains unimplemented |
| `POST /members/set-role` | Existing admin → member only; never self-edit. A successful checkpoint cannot later restore admin from the boot roster | Member → admin needs the full deadline/current-authority writer |
| Native space-access POST | `remove-audience` also removes approver; `remove-approver` retains audience. Same actor/session/Board/settings fences | `add-audience` and `add-approver` remain gated |
| Invitation issue/accept | Unavailable in this profile, enforced server-side and explained before action; no memory-only enrollment hidden behind a “persistent” label | Exact recipient, inviter generation, expiry, one-use consumption and fresh-login enrollment remain required |
| Invitation revoke | No old offers survive initial closed conversion or restart. Do not return fake success for an absent offer | Durable issue/revoke/accept races need their own real writer; revocation alone does not implement them |
| Display names/templates | Existing ordinary settings remain separately owned and explicitly process-local unless their writer is independently migrated | Their non-default values and revisions require real restart evidence, not roster-file credit |
| Notification preferences | Ordinary preference persistence is within configuration scope but not implicitly supplied by this file | Persisted opt-out is distinct from scheduler, provider subscription and delivery/dedup receipts |
| Sessions, decisions, Board tasks, credentials, human attribution | Not serialized or reconstructed here | Existing local auth; I2had, J.store, hosted entry and Q5 retain their gates |

This matrix is a proposed bounded cut requiring an explicit ledger/plan disposition by its owner. It is **not** permission for an implementer to remove the original APIs or call the complete product done. Leave the current explicitly process-local profile available only by deliberate configuration. Never fall back to it because persistent attachment failed.

### 5.3 Relation to current session behavior

Current removal denies every protected use through the roster but intentionally leaves identity-only sessions intact (RM1). The bounded profile preserves that distinction. It permits no same-incarnation re-add or promotion, so those old cookies cannot regain removed privileges through these APIs. Normal restart creates a fresh `createLocalAuthLifecycle`, key material and form owner; every old session/attempt/context is unusable.

That is not I2h's stronger generation-based all-session revocation. If a future mode allows remove/re-add, acceptance or promotion without retiring the old auth owner, it must implement the accepted generation/login-fence rules, not reuse this explanation. Administrative recovery that increases the ceiling requires stopping the old app and fresh authentication; it is not a running-mode switch.

## 6. File, binding and lifecycle schema

Proposed new module: `src/server/roster-config-sqlite.ts`. Expose an opaque owner with explicit `openExisting`, conditional reduction checkpoint and close/retire capabilities. Do not expose its raw `DatabaseSync`, arbitrary SQL, caller-selected paths or a generic `save(config)` to routes. Proposed maintenance entry: `src/server/roster-config-maintenance.ts`, invoked only under explicit trusted local administration, never from a public route or normal startup.

Use one small versioned `STRICT` head table for this family, for example `desk_roster_ceiling/1`. Required logical fields:

| Field | Purpose |
| --- | --- |
| Exact schema family/version/protocol and known schema fingerprint | Refuse wrong, partial, future or downgraded formats before publication; verify actual schema, not only `user_version` |
| Immutable binding | Exact tenant, Desk installation, Board, trusted issuer/audience, local deployment identity and authority identity; canonical byte encoding, no normalization |
| Random durable resource ID / recovery generation | Distinguish intentionally provisioned resources; compare with independently selected attachment binding, not a self-asserted path |
| Positive revision, attach sequence | Conditional updates and running-owner accounting; bind/read as BigInt, reject signed-64-bit exhaustion rather than wrap |
| `active / quarantined / retired` | Permanent lifecycle disposition, separate from closing one process |
| `clean / running` | Unclean-restart fence. `running` is durably installed **before any protected admission**, cleared only after verified drain/checkpoint |
| Complete canonical ceiling payload and digest | Retain the exact permission maximum. Digest detects mismatch, not authenticity, recency or rollback |

The payload may be a bounded UTF-8 JSON BLOB produced by one canonical codec. Require exact fields, unique opaque identity pairs, canonical space IDs, known roles, consistent audience/approver nesting and finite supported sizes. JSON string escaping must preserve NUL, whitespace, case, Unicode and lone-surrogate distinctions accepted by the source model; verify round trips before choosing byte limits. No SQL delimiter-concatenated subject keys, trimming, lowercasing, JSON duplicate-key acceptance, silent row omission or lossy numeric revisions. Freeze decoded owned values before staging publication.

A complete ceiling is intentionally not an unlimited tombstone log. Runtime can shrink it only. Replacing its resource/generation or raising any ceiling is closed administrative reprovision/recovery with current authority, not garbage collection or a “reset” button.

### Private storage profile

- Dedicated application-owned real-disk directory, outside the checkout, build output, web root, Board task directory and temporary directories. Directory mode `0700`, files/journals `0600`, restrictive umask. Choose explicit local path; no ambient user home discovery.
- The application's service identity may access it; Board-only credentials, task-executing agents and untrusted local users must not share that OS identity/access. SQLite has no PostgreSQL-style runtime/maintenance roles: this is an OS/application trust boundary, not hostile-code protection inside the app.
- One canonical pathname; reject symlinks/nonregular files, unsafe parents and unexpected identity changes. No live rename/unlink/replace of the open database. Filesystem lock protection does not stop a privileged actor replacing its pathname with another inode.
- Writable `DatabaseSync` can create a missing ordinary path. `openExisting` must preflight existence and then validate the already initialized exact database; it must never initialize whatever the constructor returns. A raced newly created empty file is an error/quarantine, never a new installation. Private-parent/exclusive-administration assumptions are necessary because the Node API is path-based rather than a securely supplied already-open file descriptor.
- Candidate settings: `timeout: 0`, no extension loading, defensive mode, foreign keys enabled, double-quoted string literals disabled, `journal_mode=DELETE`, `synchronous=EXTRA`, `locking_mode=EXCLUSIVE`, trusted schema disabled. Read back effective pragmas; unsupported/changed settings fail. Reject memory/temp/URI tricks and unexpected WAL/SHM files; do not delete a hot journal to make attachment pass.
- No user SQL, custom SQL functions, triggers, extension callbacks or diagnostic subscribers in the critical ownership path. In this Node pin `sqlite.db.query` subscribers can run synchronously and receive expanded values/the connection. Refuse that instrumentation profile; do not log roster contents or claim a callback-free section while installing trace hooks. A defensive reentrancy latch must close admission on attempted owner reentry, not continue with stale staged data.

These are prospective deployment checks, not claims about the current host or a filesystem already tested.

## 7. Exact initialization and attachment

### 7.1 Three operations, never open-or-create

**Initialize an actually new installation resource:** explicit maintenance intent, closed admission, independently approved binding/base ceiling and named current designated administrator. Verify that the deployment authority says this is a new authorized resource, not an old resource whose file disappeared. Reserve a new private directory/path exclusively; create schema and head in a transaction; synchronize the installed file/directory; validate complete readback before exposing its resource binding. Do not adopt an existing empty/corrupt file. A crash during initialization leaves an incomplete resource closed. No first login, email lookup or configured admin string serves as the authorizer.

This is configuration provisioning, not a solved automatic bootstrap. An expiring remote/bootstrap proof cannot be converted into a SQLite commit-time guarantee. If provisioning itself requires that strict durable grant transition, it waits for that mechanism; a local fixture's preapproved base is only fixture authority. Do not ship an administrative `--force` flag as its replacement.

**Attach an existing resource:** constructor configuration selects the exact expected resource/binding and `reduction-retention` profile. Require the initialized compatible head, `active`, `clean`, valid payload and exclusive ownership. Missing path/head, wrong identity, corruption, unsupported format, retired/quarantined state or inability to acquire ownership is startup failure. Empty roster does not mean absent installation.

**Recover/reprovision:** a separate closed procedure in §10. Runtime attach has no repair, initializer, migration, retry-as-memory or retirement-clearing branch.

### 7.2 Construction order in the real app

1. Keep the entrypoint's handler unset. Obtain current independent approved Desk policy `A` and actual team/Board/settings suppliers for this exact binding; do not use a newly stamped copy of the SQLite payload as `A`.
2. Acquire the lifetime SQLite owner, validate its exact current head, and durably CAS `clean → running`, advancing the attach sequence. No protected route can run before successful completion. A running row alone is not a lease or proof that another process is dead.
3. Build owned effective policy `intersection(A, C)`. The startup authority must remain current at final publication; if it was awaited, recheck its source, exact scope, revision, expiry and attachment permission synchronously before use. Missing or contradictory authority stays closed.
4. Construct the actual `DeskLocalBoard` with the real local SDK source. Bind its durable-ceiling facet **before initial policy registration/publication** so epoch zero cannot import the old roster. Register fresh source/principal rights separately; the database stores no right to mint a Board capability.
5. Create the fresh process-local auth lifecycle. Join any settings owner using the exact new policy/auth/source binding, then register members, then build the read/command/settings/member handler. Keep `currentAuthority: () => board.activePublication()` rather than a second mutable policy variable.
6. Install the handler only after all bindings validate. Normal roster reductions preserve the existing command owner, settings lineage and disclosures. Fresh process startup naturally has new request-attempt and reconciler owners; it must not claim cross-restart command recovery.
7. Cleanup a failed composition. Mark clean only if the owner proves no ambiguous operation, no live publisher and complete drain; otherwise retain quarantine/running state. Closing a resource handle is not evidence of that proof.

The repo supplies the composition seam, not a real independently current `A` or a hosted team directory. A static boot roster can specify an approved maximum but cannot demonstrate that no later external administrator revoked it. A real installation must name its authority and freshness/withdrawal contract. Without it, the disk mechanism can be tested locally, but protected restart publication is not approved. This gate is separate from successful SQLite attachment.

## 8. Ordered update, acknowledgment and restart fence

### 8.1 Why this bounded ordering differs from the rejected full writer

Profile 2 keeps the existing **synchronous, expiring-authority check and local publication effect**, then retains that reduction on disk before acknowledging it. SQLite is not inserted between the final trusted time sample and the local switch. The disk write is the retention of an already applied restriction, never permission to apply a later grant. The running/clean fence prevents an interrupted uncheckpointed reduction from being forgotten on automatic restart.

This is not an atomic transaction spanning JavaScript and SQLite. In particular, it cannot promise that an unacknowledged local removal is absent after failure. It is a distinct bounded contract, not proof of I2h's durable atomic deadline.

### 8.2 Same API, one owning transition

All request validation, awaited session/CSRF acquisition and Board/settings acquisition remain in their existing handlers. A private membership owner performs:

1. **Stage while still unchanged.** Validate the requested action is allowed in this profile. Build/freeze the successor `AccessConfig`, retained ceiling, command publication and all lineage/disclosure objects. Encode the exact disk payload and expected revision. A failure here has no local effect. Do not yield or invoke extension hooks after staging the final admission.
2. **Original-session admission and local commit.** After the last controllable wait, resolve the exact action context and original stored session from its original lifecycle; verify binding/current owner/revision, finite strict expiry, current actor team/admin eligibility, self/last-admin rules, and applicable space/secondary-subject proofs. Stage the independent evidence before the final clock sample. Compare the same active token and switch the prepared canonical publication with no I/O, await or reentrant callback between that final sample and effect. The currently eligible acting administrator survives because self-removal/demotion is prohibited; do not claim the weaker pure roster count proves future eligibility.
3. **Synchronous retention, still no other route continuation.** Under the already held lifetime file lock, begin a transaction and conditionally replace the ceiling at the original disk revision/binding/resource/attach sequence with `run_state=running`. Require one affected row and the reduction invariant; advance revision once; commit synchronously. A representative predicate is `WHERE resource_id=? AND revision=? AND attach_seq=? AND status='active' AND run_state='running'`. Validate all values before step 2. Never use unconditional replacement or `INSERT OR REPLACE`.
4. **Only then acknowledge.** Retain the existing asynchronous original-cookie readback, synchronous original-context/team/owner checks, exact successor comparison and private/no-store response. `removed`, `role-changed` or native 303 requires the checkpoint as well as existing receipt conditions. Receipt failure does not restore either local or durable permissions. A fresh GET is current-state readback, not a human audit record or exactly-once request receipt.

Keeping the event loop occupied is not, by itself, an authority proof. The explicit no-callback policy and active-owner checks are necessary. All fallible allocation/staging possible before effect belongs in step 1; a later failure must take the post-effect path below.

### 8.3 Failure classification

| Boundary | Required result and durable/live state |
| --- | --- |
| Before local effect | Existing generic denial/conflict/blocked/unavailable semantics; no checkpoint or change |
| Local effect occurred; SQL operation fails before or during checkpoint | Never call this “known no effect.” Stop new protected admission and retire the live Board owner; preserve the reduction in memory until disposal; leave running/quarantined disk state. No rollback to old grants, no blind retry |
| Commit outcome ambiguous | Same whole-installation closure. Reconcile exact binding, expected revision and payload while closed; matching content may establish state, not authenticated historical actor or an exclusive operation identity |
| Commit succeeded; response lost/actor expired/authority withdrawn | Restriction remains. Return unknown or generic denial where safe; never manufacture success or replay the submitted form |
| Crash after local effect but before checkpoint | File still says running. Next attach refuses protected publication even if old ceiling remains; no re-admission from boot config |
| Crash after checkpoint or after success receipt | File still says running. Restrictions are saved, but automatic reopen is deliberately refused until recovery; this is not graceful-restart failure |
| Fully drained, healthy close | Retire all publications/commands, join routes and owned work, confirm final checkpoint, then durably CAS running → clean and release the connection. Errors/unknown work never produce clean |

`retireDownloads()` currently retires an **instance** on ordinary shutdown. Do not write the resource's permanent `retired` state on every shutdown. Permanent retirement is a separate closed administrative operation and must remain a refusal on future attach.

The success guarantee is precise: **after an acknowledged checkpoint, a supported clean process restart on the same unchanged storage cannot re-admit the removed privilege.** A local effect interrupted before checkpoint has no durable-success receipt; the dirty fence preserves safety by withholding restart, not by pretending the lost record survived. Calling this “every in-memory commit survives any restart” would be false.

## 9. One writer and contended attach

Use one private `DatabaseSync` connection held for the entire application incarnation, not a connection per POST. Set `locking_mode=EXCLUSIVE`; acquire an actual exclusive write transaction during attach and retain the connection/lock through serving and drain. The clean→running update is a real write, so a pragma string alone is not mistaken for acquisition. With `timeout: 0`, a second process attempting attachment must fail before constructing a usable publication. Do not wait on an expired stale form behind a database lock and then publish it.

An in-process opaque attachment also prevents two `DeskLocalBoard` instances or handlers from independently owning the same connection. A scalar owner UUID stored in the file is not sufficient exclusion. Two JS Maps or two connections in one process are not the required interprocess oracle.

Releasing ownership requires retirement of every publisher before connection close. The next process cannot be allowed to start while an old worker can still emit protected data. Existing `startLocalDesk.close` is the relevant route-drain seam; a second TCP port is not a second allowed configuration owner. A permanently stalled worker prevents successful drain/rebind; do not evict by heartbeat timeout or stale PID age.

Ordinary update CAS remains useful even with exclusive ownership: it catches stale handlers/forms, mistaken local revision lineage and out-of-contract replacement. Zero changed rows is conflict/closed-owner evidence, never success. Hold no database transaction across a provider call or `await`.

File locks exclude cooperating access to the same database inode. They do not fence a copied database on another host, an alternate replaced inode, hostile same-UID code or root. Runtime health checks cannot turn that into an instantaneous OS/restore fence. Prohibit those deployment shapes; adopt a different authority/exclusion design before supporting them.

## 10. Normal restart, restore and administrative recovery

### 10.1 What is locally verifiable

For a clean stop/start, the new process can verify: expected private resource/binding, compatible schema, clean lifecycle state, exact saved ceiling/revision, successful exclusive attachment, fresh local sessions and current supplied approval/team/Board evidence. A real child-process test can prove that the ordinary POST changed the file and that the next child uses it rather than the old boot roster.

The clean bit, resource UUID, hash, monotonic revision and last timestamp all reside in the same restore set. They are **not** independent evidence that this is the latest file. A clean old backup can contain every expected value. Comparing it to itself cannot detect rollback. Restoring both file and its same-volume sidecar/key produces the same problem.

Thus the locally verifiable claim is normal restart **under an explicit no-rewind/no-replacement storage assumption**, not arbitrary backup restore or anti-rollback startup. A successful current-team check cannot repair a restored Desk roster: team eligibility does not say which narrower Desk grants were revoked.

### 10.2 What automatic anti-rollback would actually need

To reopen automatically after any possible restore while preserving later removals, need an independently anchored current resource/generation or revocation maximum, outside the rollback domain, with protected update/restore permissions and an enforceable old-worker exclusion boundary. It must reject a stale file even if that file says clean/active and has valid checksums. Per-operation lost-ack reconciliation is needed if that anchor advances separately.

No such production primitive is established by this repo, Node SQLite, a second table or another backup file. It need not be an external **database service**, but it is additional independent authority: for example an actually verified control-plane resource with appropriate persistence/fencing, or explicit fresh administrative reauthorization. Do not promise a surviving in-memory fixture supervisor across host reboot, or invent a trusted high-water mark from the restored file. If automatic anti-rollback is mandatory, name/prove that primitive before activation.

### 10.3 Fail-closed explicit recovery, not a circular “trust current state” step

1. Stop protected ingress; retire the old Board/auth/form owners, close sockets as appropriate, join route/command/download work and prove old process exit. Keep the installation closed if any worker remains. Previously delivered bytes cannot be recalled.
2. Obtain separately authenticated maintenance authority from an already trusted local deployment owner/control channel, **not** a cookie validated against the suspect roster, an old invitation or a first-login claim. The concrete authorizer must be named before real activation; the repository currently supplies no universal recovery owner.
3. Classify the operation as incomplete initialization, unclean run, corruption, permanent retirement, missing resource or deliberate restore. Do not convert these into the ordinary clean-attach branch. Preserve the original operation reference where an outcome is uncertain; do not choose another resource/epoch to evade reconciliation.
4. Require an explicitly reviewed, current complete grant policy for the exact installation/Board/realm and a current eligible designated admin. Independently retained current revocations may narrow it; otherwise the owner must freshly reauthorize each intended grant, starting from deny-all rather than preserving backup grants. Merely confirming a backup date or “restore succeeded” is not that action. Unknown eligibility is not recovery authority.
5. Create a new closed resource/recovery generation. Import only validated ordinary configuration that the recovery explicitly retains; do not import usable sessions, login attempts, pending invitations, cached rights/proofs, command attempts or human attribution. Never replay Board writes. If changing/clearing the old ceiling can grant access, that part of recovery is still subject to the accepted grant/deadline mechanism; profile 2 cannot silently perform it with a precommit check.
6. For a recovery that only preserves/tightens an independently established ceiling, complete disk installation while closed, then revalidate current authority synchronously at live publication. For a required privilege-expanding recovery lacking the accepted mechanism, remain closed. An explicit administrative wish alone does not prove an unavailable commit guarantee.
7. Rebuild actual source/principal registrations and fresh auth, reject old cookies/forms/URLs/held callbacks, then deliberately open only proven paths. Record the distinction between a fresh authorized installation and restored credentials. Missing authorizer, independent current policy, timing mechanism where needed, or old-worker exclusion leaves the application closed.

This is intentionally conservative. Ordinary operators may need manual intervention after a crash; it is preferable to silently re-enrolling a removed administrator. Permanent retirement cannot be undone by runtime attach. If the independent deployment authority has also been lost, there is no automatic recovery claim.

### 10.4 Migration and code rollback

- No existing durable roster schema is deployed in this checkout. Initial conversion must not export the stale constructor seed. Close/drain the running app and capture its actual canonical `activePolicy().config`, then have current authority approve the initial ceiling under the initialization rules. Discard all old sessions/offers/contexts. A failed conversion does not authorize fallback to memory.
- Do not hot-enable persistence on an already published `DeskLocalBoard`. Startup must bind the persistent owner before the first policy, otherwise there is a real pre-enforcement access window.
- Schema migration is explicit closed maintenance with a real format-specific reader and atomic target metadata publication. Name a synthetic predecessor if used; do not change a version number on the current schema and claim migration evidence. A semantic ceiling increase is recovery/grant work, not a format migration.
- Unknown/newer/partial schema refuses. There is no proved compatible older executable; initially choose rollback refusal. Never roll back the database to make old code run. Deployment configuration must not select the legacy ephemeral executable/profile for a resource that requires this protocol.
- Secure backups are authorized separately, restricted and minimized. Copy only after a verified closed consistent state or a supported consistent backup procedure; never copy an arbitrary live DB without its required journal state. Restoring a backup follows recovery, not ordinary attach. Restoring configuration does not undo any Board/provider effect.

## 11. Exact proposed code disposition

No file in this table is changed by this design task.

| Path | Required implementation responsibility if this cut is approved |
| --- | --- |
| **New** `src/server/roster-config-sqlite.ts` | Private bounded codec/head, explicit existing-resource attach, native exclusive lifetime owner, conditional reduction checkpoint, running/clean fence and typed pre/post-effect storage outcomes. No auth store or generic SQL facade |
| **New** `src/server/roster-config-maintenance.ts` | Closed explicit initialize/inspect/retire/migrate/recovery staging; no automatically supplied admin or authority. Privilege-expanding operations remain gated |
| `src/server/desk-routes.ts` | Bind facet before initial `registerPolicy`; fence `publish`/`registerPolicy`/`republish` and all active-owner reads. Extend the existing canonical `replace`, not a parallel policy store; preserve command attempts, settings lineage/disclosures and final original-session checks. Post-effect persistence errors must not fall through the current catch comment that assumes staging failed before the switch |
| `src/server/membership-pages.ts`, `membership-forms.ts` | Carry explicit durable-retention/closed/unknown outcomes through native mutation and receipt handling; do not equate missing successor with no effect. Reject unsupported expansion paths before mutation |
| `src/server/member-invitations.ts`, `space-membership.ts`, `desk-html.ts` | Server-enforced mode boundaries plus truthful controls/copy. Current text says changes vanish on restart; make statements specific to mode, operation and clean/unclean restart, not globally “durable” |
| `src/server/local-entrypoint.ts`, `local-start.ts`, trusted composition | Validate required durable binding before handler installation; retire/drain before clean checkpoint/release; startup error without fallback. Surface generic operational failure without file paths/identity data |
| `src/server/auth.ts`, `local-auth.ts`, `access.ts` | Preserve original contexts, strict local deadline and identity-only behavior. No SQLite lifecycle adapter, relaxed expiry or implicit member grants |
| `src/server/space-settings.ts`, `notification-preferences.ts`, `board/*` | Preserve separate ownership. No persistence/attribution claim, task migration or second storage convention through incidental edits |
| `README.md` | Only after a verified implementation: exact opt-in composition, private real-disk deployment, operation limits, clean restart versus recovery, authorizer requirements and rollback refusal |

Before implementing any exported seam change, enumerate every source/test caller. LSP references were attempted during this design; no TypeScript language server was installed, so the inventory here uses the checked imports/source paths. No conclusion about uninspected generated/runtime callers is implied.

## 12. Verification and deployment gates

### 12.1 Distinguish proof levels

| Level | Required observation | What it does not prove |
| --- | --- | --- |
| Existing in-process contracts | RM1–RM6/role, invitations and space-membership retain original-session, source, revision, disclosure and exact mutation behavior | File persistence, process exclusion, restore or actual external identity |
| New pure codec/ceiling tests | Exact tuple/role/set intersection, no expansion, corruption/format rejection, non-default values, integer boundaries | SQLite transactions or persistence |
| Real SQLite/real child processes | Ordinary application mutation, real disk state, process exit, new PID and new app/auth owner, same file; independently observed readback and contended attachment | Host power-loss durability, rollback detection or current hosted authority |
| Controlled independent authority test | Separate test authority stays alive while app child exits; changes policy/eligibility independently, releases/withdraws actual startup admission | A production directory, durable authority across machine reboot or an externally enforced publication fence |
| Authorized deployment | Actual storage/identity/current-team/recovery owner, permissions, process supervisor, restore boundary and supported binary | Anything not explicitly exercised, including Q5 release or D22 attribution |

A controller's fresh synthetic `A`/team decision can make a local test meaningful, but it must be labeled synthetic. Merely constructing a second `DeskLocalBoard` or reopening the file in the same process is not the new-PID oracle. A signature or random UUID supplied by a fixture is not an independently established production authority.

### 12.2 Required new real-mechanics cases

Proposed `tests/contract/roster-config-sqlite.test.ts` and a private `tests/support/roster-config-process.ts` child fixture must exercise:

1. **Actual same-API restart:** two authorized admins and a target; POST removal through the real signed-cookie handler; require its success receipt; retain the original boot roster containing the target; cleanly close child A, await exit, start child B on the same file, obtain fresh sessions. Target remains denied on entry/read/command and absent from audiences/approvers; unaffected admin/member can still use the permitted real app. Existing Board task/root/history stays unchanged. No fixture-side direct row mutation as the positive path.
2. **Every supported reduction:** admin demotion, audience removal with approver removal, approver-only removal; exact other-issuer namesakes and other spaces unaffected after restart. Changes must be non-default and read through the application. Attempt every unsupported addition API directly and prove no live/disk increase; hidden buttons alone fail.
3. **Original-session boundaries:** barriers before final local admission; revoke/rotate/expire the exact original session, withdraw actor team evidence, demote/remove actor, replace handler/source, expire applicable settings proof. No local effect or checkpoint. After a legitimately timed local effect, advance time before retention/receipt; retain the reduction and deny stale receipt rather than reporting no effect. Label this as the bounded contract, not the full SQL deadline oracle.
4. **Crash boundaries:** kill at controlled points before local effect, after effect/before disk checkpoint, after disk commit/before receipt, after receipt, and during clean shutdown. A new process must refuse a running/ambiguous head. Before-effect and after-effect outcomes differ; known clean shutdown permits the positive restart. A test-only pause around real operations is synthetic scheduling control, not evidence of a native fsync/commit deadline hook.
5. **Native contended attach:** child A holds the real SQLite exclusive owner; child B reaches actual open/attach and fails without serving a protected route. Check real failure/readback, not a hand-set owner flag. A clean exit permits B's later explicit attachment; an unclean exit releases the kernel lock but the running fence still refuses startup.
6. **Storage failure and wrong resources:** missing file/head, empty file, corrupt/truncated payload/database, wrong tenant/installation/Board/issuer/audience/resource, incompatible schema, exhausted revision, permanent retired state, bad permissions, unsafe path, failed transaction and lost/ambiguous result. No seed initialization, no memory fallback and no misleading `unavailable` after an observed local effect.
7. **Closure/readers:** hold actual Home/space/detail/settings/member/command/download continuations around authority checks; close/fail the store; none publishes new protected bytes or sends new Board mutations. Preserve unaffected same-owner command attempts on successful reductions, not on retired/restarted owners. Use the actual current file routes; no always-404 replacement.
8. **Current authority:** after clean disk persistence, independently remove another person/space from `A`; restart must honor the newer authority as well as the saved ceiling. Absent/stale/wrong-scope/contradictory `A` or unknown team evidence withholds publication. Fresh correct evidence allows positive remaining-user access. Restoring the old ceiling cannot itself recreate `A`.
9. **Restore honesty:** restore an older clean backup containing a removed privilege into a closed new resource. No automatic reopening. Prove explicit current reauthorization/old-owner exclusion and fresh-cookie negatives for a supported non-expanding recovery; otherwise record the missing grant mechanism and remain closed. Deliberately show that a matching-value in-place rewind is outside the unanchored normal-restart guarantee, not a fake detected-rollback pass.
10. **Full-writer falsifier, separate from bounded acceptance:** a precommit post-predicate delay crossing session/offer/eligibility expiry must not be misclassified as delayed acknowledgement. Native source evidence still leaves the full writer unproved; neither an uninstrumented happy-path commit nor inability to expose the exact boundary makes it pass. Do not wire that writer merely to produce test coverage.

Use private temporary **real disk** paths, bounded IPC barriers and independent processes, explicit cleanup/finally exit joins. Never use an ambient database, SQLite `:memory:` fallback, expiry sleeps, host-clock changes, dropped tests or success on zero selected cases. Linux process-kill evidence is not a power-cut/storage-device test.

### 12.3 Focused implementation gates, not executed here

After the last approved implementation edit, use the manifest's `typecheck`, `lint`, `build:core`, then the new real-mechanics file and the affected existing callers: `tests/contract/members.test.ts`, `member-invitations.test.ts`, `space-membership.test.ts`, `request-routes.test.ts`, `first-entry.test.ts`, `local-entrypoint.test.ts` and `space-settings.test.ts`. Include `auth.test.ts`/`self-session.test.ts` if their seams change; retain notification caller tests if their mode/copy or shared form composition changes. Choose literal relevant own/caller cases for large files and require nonzero selection. The final ledger's whole-change gate remains separate.

Changes to member/space controls or restart notices require the actual existing `tests/e2e/members.spec.ts` and `space-membership.spec.ts` surface plus any changed invitation view, not only static HTML assertions. Run a later browser stage serially under `~/.omp/bin/heavy-gate -n 1 -m 6G -- <command>`; finite gated calls use async execution and no deadline, never an outer timeout. Check memory/gate holders before fan-out; maximum two machine-wide slots, prefer one reused browser, and close contexts/browser in `finally`. No browser stage, N3, provider probe or heavy operation ran for this design.

Deployment gate: review the mode contract, real filesystem locking/sync assumptions and exact binary; demonstrate service-identity isolation, protocol-enforced no-fallback startup, actual current authority and cleanup; document crash/manual-recovery cost; retain independent review of full writer timing and restore anchors. No serverless ephemeral filesystem, shared/network mount, replicas, rolling overlap, active file replacement or multi-host writer is supported by this profile.

## 13. Costs, loss cases and what not to ship

- **Small footprint:** built-in engine, one bounded configuration snapshot, one connection, one existing publication owner. No task database, daemon, queue, generic journal, mirror, event replay or provider service.
- **Availability cost:** synchronous commits stall this app's reads while the disk is busy; a bounded payload and zero busy wait do not bound fsync latency. Measure a small real-disk operation later; no latency number is claimed here. Storage failure closes the installation, not just editing. Unclean restart requires recovery even when the last acknowledged reduction is physically present.
- **Functionality cost:** this profile cannot online re-add a member, promote an admin, add an audience/approver, or accept an invitation. Other ordinary configuration remains explicitly separate. If that cost is unacceptable, retain the complete writer requirement and resolve its actual missing guarantees rather than shipping a disguised partial solution.
- **Loss cases:** hardware/OS lying about sync, lost volume, stale backup, changed path/inode, compromised app UID/root, lost independent authority, incompatible executable, unjoined old worker. Normal restart durability is not protection from these. Backups protect availability only with an authorized recovery path; they can also resurrect old grants if misused.
- **Do not ship:** “SQLite is synchronous, therefore expiry-safe”; database-before-publish code presented as a full authorized atomic commit; post-commit denial presented as rollback; a clean bit/high-water row/hash presented as anti-rollback; boot roster merged on open; automatic first admin; transparent ephemeral fallback; a second canonical policy pointer; standalone storage tests substituted for the existing POST path; synthetic authority described as real team proof; settings/invitations/preferences implicitly covered by an `AccessConfig` dump; credential persistence, human bylines, approval release or D22/D23 engine changes.

**Static validation performed for this proposal:** source/contract cross-check of the actual publication and form composition; explicit comparison with all three accepted I2h documents; exact-pin Node/SQLite primary-source inspection; own/caller path inventory; case-by-case deadline, acknowledgment, clean restart, unclean restart and restored-file analysis. No runtime verification is claimed. Only this supporting document was authored; the ledger and product acceptance remain unchanged.
