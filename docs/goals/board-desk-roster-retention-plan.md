# Desk roster reduction retention — bounded implementation contract

**Status: static PLAN for independent review, not implementation or activation.** Applies only to the actual delivery checkout, on the `492bfd0` product lineage with subsequent delivery work. The [selected judgment](board-desk-roster-config-judgment.md), [ledger](board-desk.md), [delivery evidence](board-desk-delivery-evidence.md) and [corrections](board-desk-delivery-corrections.md) control. Only this supporting document is authored here. No runtime, provider, browser, credential, deployment or git operation was performed for this plan.

## 1. Decision, useful claim and evidence boundary

Implement **one opt-in local SQLite reduction-retention profile**, alongside deliberately selected existing process-local behavior. Do not implement a file alternative, general durable configuration writer, durable auth adapter, or restore service.

The acceptance claim is: **an acknowledged restriction made through the real app by its original signed-in eligible administrator survives a clean stop/start on the same intact selected resource, even with a deliberately stale approved seed; retained and removed users then make fresh logins.** An unclean exit or uncertain checkpoint closes protected admission instead of replaying the broader seed. A login remains identity only.

All four restrictions are required by the completed plan:

1. Remove another Desk member, including all their audience/approver entries.
2. Demote another administrator to member, without changing their space membership.
3. Remove another member from one space audience, also removing that space's approver designation.
4. Remove another member's approver designation, retaining audience access.

No online addition, promotion, invitation issue/acceptance, new space grant, audience/approver addition, or widening through policy registration/rebinding in this profile. The existing process-local profile retains those existing operations. Mode is immutable for a running app; failure to attach persistence never selects process-local behavior. This bounded choice does not complete A-1/A-2/G-1/D-3, EV01.config/EV19.config or R1.

### Evidence incorporated, not promoted

The completed [normal SQLite lifecycle spike](board-desk-roster-config-sqlite-spike.md) reports Node **24.22.3**, SQLite **3.54.1**, local **ext4**, effective DELETE/EXTRA/EXCLUSIVE and zero busy timeout. Independent processes encountered actual SQLite lock errors after the owner's committed clean→running transaction, both during synthetic serving and while a socket drain was held. Clean closure released the lock and the narrower fixture value was readable. A separately killed owner released the lock but left `running`; a fixture admission rule refused it.

Limits matter: UID/GID were **0:0**, not a demonstrated non-root service. Contention was caught around the whole probe, not attributed to one SQL statement; no wall-clock contention bound was measured. The synthetic socket is not Desk's drain. The small 12-transaction sample measured approximately 3.2–16.3 ms, not a latency guarantee. Precommit JavaScript failure/rollback was not real storage failure; withholding a fixture receipt was not HTTP loss. No exact codec/schema, current authority, app removal/restart, restore, service-principal separation or power-loss proof follows. Do not rerun that spike merely to confirm it; permanent tests below exercise the actual owner and app. **If its locking premise fails on the implementation profile, stop/replan. No flag may bypass it.**

Installed `node_modules/@types/node/sqlite.d.ts` documents the used APIs: synchronous `DatabaseSync`, constructor `timeout`, `readBigInts`, `defensive`, foreign-key/double-quote/extension options, `exec`, `prepare`, statement `get`/`run`, changed-row counts, `isTransaction`, and `close`. Exact-pin primary-source links and the writable-open/create and diagnostic-reentry caveats remain in the [judgment](board-desk-roster-config-judgment.md#why-sqlite-here-not-a-file-plus-a-second-lock). The module is release-candidate. No new npm dependency or changed Node/npm/Board pin is needed; `package-lock.json` remains controlling.

### Unchanged governing boundaries

- **D25:** exact verified `(issuer, subject)` + independently current team eligibility + approved Desk roster + exact space/action + actual Board rights. Neither this file nor sign-in supplies team membership or Board privilege. Board writes still identify the Desk project; this schema supplies no human byline.
- **D22/D23:** no creation attribution, decisions, recovery journal, write receipts, tasks, threads, leases, dependencies, results, provider bodies or outbox here. J.store's PostgreSQL **17.12 / pg 8.23.1**, including its same-invocation waiter witness, is untouched. A roster revision/run-state is configuration lifecycle, not task state or proof of a Board effect.
- **Q5:** zero unconditional automatic release sends, including first send and recovery. An approver entry is not approval acceptance or release authority.
- **D24:** no N3, narrow-read diagnostic/repair or LC.files work. Existing download privacy is a caller gate, not authorization to resume attachment ingress work.
- The [I2h timing contract](board-desk-i2ha-plan.md#5-exact-transaction-and-auth-predicates) and [rereview](board-desk-i2ha-plan-rereview.md) stand. SQL COMMIT, a precommit clock, zero timeout, a margin or a later receipt check do not make human authority live at irreversible disk commit. This cut retains an already valid **local denial**, not an expiring-authority durable grant. I2had remains blocked.

## 2. Current owners and the one state model

Checked source facts:

- `DeskLocalBoard.#published` is the canonical policy pointer. `bindMembersHandler`'s `replace` stages policy/command lineage, increments roster/publication revisions, changes delivery generation, then switches it. Member removal and native space forms converge there. `memberAccess.post` currently catches an activation exception as staging-before-switch; that branch must not swallow a post-switch checkpoint failure.
- `registerPolicy`/`publish`/`republish` can affect publication. A new process has fresh WeakMaps; existing epoch rules alone cannot retain a removal. Calling ordinary `publish` for a member change would retire command ownership and clear invitations; retain the membership-specific path instead.
- `createDeskSettings` joins actual source/auth/settings ownership **before** `registerMembers`. Roster lineage lets settings follow membership-only transitions without refreshing independent Board/eligibility proof windows. Display/template values are not audience configuration.
- `membershipPages` captures an original `StoredSessionContext`, authenticates the action and form revision, checks Board/settings witnesses, then calls `ctx.change`. Its final currentness check currently precedes fallible successor staging. Move final reinspection after staging, not just the last token comparison.
- `startLocalDesk` installs no dispatch until `compose` returns and origin/ownership checks pass. Its `close` unsets dispatch, retires the Board, joins listener/pending route work, and invokes `application.close` in `finally`. That `finally` is **not** a clean-drain certificate; rejected work is currently observed through `allSettled` without a durable health verdict.
- Invitations and notification preferences have handler-local Maps. Neither becomes durable by serializing `AccessConfig`. Current removal deliberately leaves identity-only session records; this plan preserves that fact.

There is one durable ceiling **C** and one canonical live publication **E**, not two mutable rosters. The attachment privately owns C's validated bytes/revision and can only checkpoint reductions. All consumers continue to use `#published`; no route reads a second mutable policy object.

At ordinary start, **E = A ∩ C**, where A is independently current approved Desk policy, not the team directory. Exact tuple roles use `absent < member < admin`; spaces and identity sets intersect, with `approvers ⊆ audience ⊆ roster`. Missing is denial, never a default. Within an incarnation any configuration republish is at most `E_previous ∩ A_current ∩ C`; recovering team/Board evidence can restore its separate use predicate, not increase configured grants. A broader A never restores something removed from C. An incidental narrower A is not silently checkpointed into C; only the authorized action's exact delta and required nesting cleanup change C.

## 3. Supported operator and embedding API

Names below are **new APIs to implement**, not assertions that they already exist. Keep them specific, not a generic storage plugin framework.

### 3.1 Two explicit entry modes

Extend `LocalDeskOptions` with a required discriminated `roster` selection:

```ts
roster: { mode: 'process-local' } | {
  mode: 'reduction-retention';
  resource: ExistingRosterResource;
  launchAuthority: CurrentLaunchAuthority;
  approvalAuthority: CurrentDeskApprovalAuthority;
}
```

`ExistingRosterResource` is a trusted server construction value: absolute canonical path, exact expected resource ID, generation and immutable binding from §5. It cannot come from a request, query, cookie or environment fallback. No `createIfMissing`, `force`, `restoreAsNormal`, durability-off or lock-bypass option.

`startLocalDesk` owns attach/close. Change composition to `compose(origin, rosterProfile)`. The profile is an opaque, frozen, one-Board binding facet, not a DB handle or setter. The composer passes it to `new DeskLocalBoard(scope, sdk, rosterProfile)` **before any policy registration**. Only internal Board/entrypoint operations can prepare/checkpoint or close that attachment. Verify at final entry installation that returned `routes.board` owns this exact profile; ignoring it or binding it to two Boards fails. A direct process-local Board embedding keeps its existing semantics; a persistent application must use this lifecycle-owned path, not construct an unowned store beside it.

The host still exposes only loopback HTTPS. `local-start.ts` continues `--config /absolute/path/desk-local.mjs`; do not add a second launcher, ambient discovery or a new public initialization endpoint. It must observe the host's internally requested fatal-close completion as well as SIGINT/SIGTERM, report generic failure and exit nonzero after uncertain closure instead of waiting forever for another signal. Do not print path, roster, SQL or credentials. A mode/clean-restart limitation line is allowed; no task-store dump or runtime task marker.

Migrate the current `LocalDeskOptions` callers in `local-start.ts`, `tests/contract/local-entrypoint.test.ts` and README together. Static caller search found these callers; TypeScript LSP reference lookup was attempted but unavailable. Repeat references at implementation time if a server becomes available. No legacy overload that quietly defaults a requested persistent attachment to memory.

### 3.2 Concrete independent input contract

The trusted config supplies two distinct, synchronous, non-reentrant authority objects. Each has a stable source `owner` and `current()` returning either an immutable owned observation or unavailable. The methods are local current-state inspections, **not synchronous network calls**. Their external acquisition/update mechanism is operator-supplied and independently verified before real activation.

| Input | Exact observation and consumer |
| --- | --- |
| **G — launch/maintenance** | Source owner, positive bigint revision, finite `validFrom`/`validUntil`, exact binding/resource/generation/path selection, protocol `desk-roster-retention/1`, operation `ordinary-start`, and admission `open` or `closed`. Also an explicit custody classification `same-intact-resource`; declared copy/restore or unknown provenance is not this classification. G authorizes this launch boundary, not a person. |
| **A — approved Desk policy** | Different source owner and identity from G and the SQLite owner; positive bigint revision, same exact binding/resource/generation, finite validity interval, complete immutable `AccessConfig`. It represents independently approved Desk grants, not a reread/re-sign/re-timestamp of C or a once-loaded seed claimed current. |
| **Team** | Existing `isCurrentTeamMember` for the exact current subject and installation/team, strict synchronous true only, with its documented freshness/withdrawal contract. Missing/expired/unverifiable evidence denies. It does not substitute for A. |
| **Live owners/proofs** | Real SDK source/principal and `boardRevision`, original auth lifecycle/binding/context, active member-handler/token/revision, and exact settings/read witnesses when the operation uses them. None is deserialized from disk. |

Bind G/A observations to the exact live source owners in memory. Copy/freeze plain values on receipt; reject getters/proxies/unknown shapes. Retain both observation references/revisions, validity windows and binding, not just `true`. Inspect current observations again after composition awaits and at each protected acquisition/publication/change boundary. Take the trusted non-rewinding final time sample after all evidence callbacks and staging, then compare live windows (`validFrom <= t < validUntil`), context expiry and owner/token identities without callback/I/O/yield before effect. Changed G/A invalidates the held permit; reacquire normally or close, never stamp an old observation with a new time. No interval timer is the authority fence.

A stable local controller can supply independent G/A to fixture children and acknowledge updates over bounded private IPC before releasing a barrier. That tests the supported supplied-fact boundary while the controller lives. It is not durable G/A across a controller/host restart, a real deployer proof or a directory integration. This repository supplies no such production provider. Actual deployment must name the existing owner/control resource and freshness/withdrawal protocol or remain closed. The resource's own metadata is not that provider.

### 3.3 Genesis, ordinary start, restore

- **Genesis:** new `provisionRosterResource` in `src/server/roster-config-maintenance.ts`, a closed **operator embedding API**, not a shipped HTTP or permissive CLI path. Requires explicit G genesis authority for a never-provisioned resource, independently approved exact initial A/C and a designated currently eligible admin. Exclusively create a new private directory/resource, create the fixed schema/head, flush and validate, then close. Return only the exact resource descriptor; do not serve. This initializes a denial ceiling, not usable credentials or a live grant. Where the operator requires expiring proof at a durable grant/bootstrap commit, that part remains I2had-blocked. Fixture genesis is preapproved test authority, not a hosted bootstrap pass.
- **Ordinary start:** existing selected resource only, compatible exact schema/binding/generation, `active/clean`, native exclusive ownership, current G/A. Commit `running` before composing/publishing; build E, fresh auth, real source and joined settings; recheck before installing dispatch. A missing former resource never becomes genesis. A saved empty C is valid deny-all, not permission to create an admin; ordinary startup with no usable eligible admin remains closed for maintenance.
- **Legacy conversion:** close administration, capture the actual canonical running policy (including reductions), drain/terminate the old app and discard its credentials/offers. Independently approve that captured ceiling before genesis. Never export just the constructor's stale `approvedRoster`. Previously lost edits cannot be inferred; unresolved history means closed/manual approval, not claimed retention.
- **Restore/crash/last-admin recovery:** explicit closed maintenance, not ordinary attachment or a `running → clean` repair button. See §9. No automatic recovery implementation in this cut. Missing G/A or lost last usable administrator supplies no fallback admin. Ordinary team withdrawal still denies that administrator, regardless of recovery inconvenience.

README must give one complete compiling persistent composition using this exact API, members registration and the existing menu/routes, plus the deliberate process-local form. Its operator module remains a required integration, not supplied proof. Keep Node 24.22.3/npm 12.2.2/Board 0.57.0 and the same `npm run start:local -- --config ...` path; name built module imports from this checkout. Do not advertise persistence merely because a standalone helper can open a file.

## 4. Operation and capability contract

Use a closed internal delta union, not public `save(config)`:

```ts
type RosterReduction =
  | { kind: 'remove-member'; target: SubjectId }
  | { kind: 'demote-admin'; target: SubjectId }
  | { kind: 'remove-audience'; spaceId: string; target: SubjectId }
  | { kind: 'remove-approver'; spaceId: string; target: SubjectId };
```

The writer validates the exact action against the original form/session/publication and calculates both successor E and C itself. For each operation require a real current target/state, no self-edit, actor still an independently eligible current Desk admin, expected revision, and the existing policy prerequisites. Roster remove/demote cannot lose the acting admin; pure admin count is not a freshness proof. Space reductions retain `membershipSpaces`' actual exact-source Board read and settings guards. Do not newly require a removed person's team eligibility to revoke their existing access; secondary eligibility remains required only by operations whose existing contract needs it.

| Surface | Completed persistent profile | Process-local profile |
| --- | --- | --- |
| `POST /members/remove` | Exact non-self deletion and all nesting cleanup; acknowledged only after checkpoint | Existing behavior |
| `POST /members/set-role` | Existing admin → member only; no-op or promotion rejected before effect | Existing promotion/demotion behavior |
| `POST /members/space-access/:encodedSpace` | Only `remove-audience` and `remove-approver`; exact tuple and original native form | Existing four modes |
| Invitation issue/accept | No forms/CSRF capability offered; direct POST denied before Map or roster mutation | Existing verified-subject offers/acceptance |
| Invitation revoke | No offer imported at startup/conversion. Missing offer stays missing, never fabricated revoke success | Existing genuine pending-offer revocation |
| Ordinary publication/registration | Preserve/intersect the current effective ceiling; cannot install a stale seed, promote, add or rebind around the writer | Existing local registration rules |
| Self operations | Keep session rotate/sign-out, self-access disclosure, lawful reads/text commands and current self notification form | Existing behavior |
| Display/template settings | Existing separate process-local store/proofs; no durability claim | Existing behavior |

Authenticated administrators discover the actual mode on **`/members`**, with links to the existing invitations and space-access pages. Show supported operations and clean-restart/dirty-quarantine limits before an action, not only after rejection. Persistent member rows issue removal grants and demotion grants only; making `setRole` optional must migrate `membersPage` and its browser script, not encode a fake promotion grant. Space controls are filtered by the same immutable capability facet, not CSS. Invitation management explains unavailable enrollment; the recipient inbox remains a truthful no-offer/identity-only surface. Unauthorized users still receive existing generic denial, not storage metadata.

No resource path/ID, SQL revision, roster export, task data, provider authority claim or OS privilege is disclosed by the capability view. Current mode/capabilities are separate from immutable resource metadata. Preferences continue to say process-local even when roster restrictions are retained. Existing independent Vercel-role/activity unknown fields are not inferred from this store.

## 5. Exact locked head and codec

### 5.1 Private resource profile

New `src/server/roster-config-sqlite.ts`: one connection for the entire incarnation, no pool/second connection, raw SQL/export handle, user SQL, extension, user-defined function, trigger or trace subscriber. Use `DatabaseSync(path, { timeout: 0, readBigInts: true, enableForeignKeyConstraints: true, enableDoubleQuotedStringLiterals: false, allowExtension: false, defensive: true })`; prepare fixed statements once. Explicitly set/read back:

```sql
PRAGMA journal_mode=DELETE;
PRAGMA synchronous=EXTRA;
PRAGMA locking_mode=EXCLUSIVE;
PRAGMA trusted_schema=OFF;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=0;
```

Reject an existing incompatible journal mode, unsafe instrumentation or extra schema rather than silently converting a deployed resource. `locking_mode` text alone is not acquisition: commit a real exclusive clean→running write before any publication and retain that connection through drain. No SQL transaction spans an await, provider call or HTTP work. Zero busy timeout bounds busy-handler retries, not storage stalls.

A selected private **real-disk** root, directory `0700`, database/journal `0600`, umask `077`; outside checkout, web/build roots, Board data and temporary cache. Test roots may be unique disposable directories under an explicitly checked real-disk test root. Reject memory/URI paths, symlinks/nonregular/hard-linked database files, unsafe writable ancestry, unexpected inode/path changes and WAL/SHM artifacts. Inspect before writable open and validate the exact pre-existing head after acquisition. Node's path-based writable constructor can create a raced missing file; such an empty result is closed/error, never initialized. Do not delete journals to force success. Protected ancestry and no concurrent replacement are necessary assumptions, not a TOCTOU guarantee from preflight.

Locking excludes cooperating publishers on the same resource/inode only. No alternate-path/copy, multi-host, rolling overlap, hostile same-UID or root exclusion claim. Production-style custody must protect launch/restore controls and parents from runtime/untrusted task executors. The normal same-UID test requires no sudo/account/service provisioning; record its actual UID. Deploying as a dedicated non-root principal is a separate, unproved operational gate, not a fictional property of the spike.

### 5.2 Fixed v1 schema

Pending independent review: the [localized D37 genesis/capacity amendment](board-desk-roster-retention-genesis-capacity-amendment.md) replaces only the genesis currentness and byte-capacity assumptions; all other reviewed controls remain.

Use `PRAGMA application_id=0x44525231` and `user_version=1` at explicit genesis. Runtime validates both, the exact canonical `sqlite_schema` DDL/object inventory, `table_xinfo`, single head and codec; a version number alone is insufficient. No other application table/index/view/trigger in v1.

```sql
CREATE TABLE roster_head (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  protocol TEXT NOT NULL CHECK (protocol = 'desk-roster-retention/1'),
  binding BLOB NOT NULL,
  resource_id BLOB NOT NULL CHECK (length(resource_id) = 16),
  generation INTEGER NOT NULL CHECK (generation > 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  attach_seq INTEGER NOT NULL CHECK (attach_seq >= 0),
  status TEXT NOT NULL CHECK (status IN ('active','quarantined','retired')),
  run_state TEXT NOT NULL CHECK (run_state IN ('clean','running')),
  ceiling BLOB NOT NULL CHECK (length(ceiling) BETWEEN 1 AND 1048576),
  ceiling_hash BLOB NOT NULL CHECK (length(ceiling_hash) = 32)
) STRICT;
```

- Immutable binding is the canonical encoded array `[1, tenantId, installationId, boardId, issuer, audience, localDeploymentId, launchAuthorityId, approvalAuthorityId]`; resource ID is 16 random bytes. Generation changes only with a separately authorized new closed resource. Match complete bytes and separately current G/A, not a hash alone.
- Mutable `revision` advances on every committed head transition; `attach_seq` advances on ordinary attachment only. Both are SQLite INTEGER ↔ JS bigint, exact positive/nonnegative domains through `2^63-1`. Reject overflow before local effect; never reset or round through number. Form/publication revisions remain separate process-local authority revisions.
- Genesis is revision `1`, attach sequence `0`, `active/clean`. `retired` is permanent administrative disposition, not ordinary process exit. `running` means automatic attach is forbidden, not that a process is alive or dead. Persisted lifecycle numbers are not rollback detection.
- No G/A validity timestamp, session, Board capability, team/right cache, display/template value, preference, invitation, actor/history/receipt or task state in this row. Current observations and live object owners remain current inputs, not restored authority.

**Canonical codec:** owned positional arrays, UTF-8 bytes of `JSON.stringify` on the exact fixed shape, no arbitrary object properties:

```text
ceiling = [1,
  [[issuer, subject, 'admin'|'member'], ...],
  [[spaceId, [[issuer,subject], ...], [[issuer,subject], ...]], ...]]
```

Sort by ordinal JS UTF-16 code-unit string order, tuples component-by-component; never delimiter-concatenate identities. Reject duplicate tuples/spaces, unknown role/shape, malformed UTF-8, BOM/trailing data, noncanonical byte encoding, and broken nesting. Validate then require byte-identical re-encoding; this rejects alternate whitespace/escapes and unsupported values. JSON escaping preserves NUL, whitespace, case, Unicode and lone surrogates without UTF-8 replacement of a raw JS string. Test distinct issuers, `a`, `a\0`, `A`, ` a `, 255-character subjects, non-BMP/lone-surrogate components admitted by the source seam, and canonical route space IDs. Keep existing ingress/body bounds as well.

The bounded local profile supports at most 1,024 roster tuples, 256 spaces, 16,384 combined audience/approver references and 1 MiB encoded C. Reject an oversized initial/current input before publication with an operator error; never truncate/drop rows, normalize identities or reduce product-wide limits. Reductions cannot grow those bounds. SHA-256 of the exact ceiling bytes checks corruption only, not authenticity or recency. Freeze decoded values before binding, prepare the next bytes/hash before the local switch, and keep private buffers unexposed.

### 5.3 Short conditional transactions

All values below are bound parameters; one connection and one validated expected head. Check the changed-row result is exactly one (bigint configuration), read back/validate the expected full head under the transaction, then COMMIT. Error/zero-row never means success. Prepare/validate complete expected and next values before the local decision.

```sql
-- Ordinary attach, after exact head/schema validation; increment checked in JS.
BEGIN EXCLUSIVE;
UPDATE roster_head SET revision=?, attach_seq=?, run_state='running'
 WHERE singleton=1 AND protocol='desk-roster-retention/1'
   AND binding=? AND resource_id=? AND generation=?
   AND revision=? AND attach_seq=? AND status='active' AND run_state='clean'
   AND ceiling=? AND ceiling_hash=?;
-- Require changes=1 and exact validated readback.
COMMIT;

-- Retain an already-applied local reduction; lifetime lock is still held.
BEGIN IMMEDIATE;
UPDATE roster_head SET revision=?, ceiling=?, ceiling_hash=?
 WHERE singleton=1 AND protocol='desk-roster-retention/1'
   AND binding=? AND resource_id=? AND generation=?
   AND revision=? AND attach_seq=? AND status='active' AND run_state='running'
   AND ceiling=? AND ceiling_hash=?;
-- Require changes=1 and exact validated readback.
COMMIT;

-- Healthy verified drain only; same exact binding/old-head predicates.
BEGIN IMMEDIATE;
UPDATE roster_head SET revision=?, run_state='clean'
 WHERE singleton=1 AND protocol='desk-roster-retention/1'
   AND binding=? AND resource_id=? AND generation=?
   AND revision=? AND attach_seq=? AND status='active' AND run_state='running'
   AND ceiling=? AND ceiling_hash=?;
-- Require changes=1 and exact validated readback.
COMMIT;
```

Expected payload comparison is bounded and catches internal head disagreement; the owner also verifies the exact authorized delta and `C_next <= C_current`, not merely a digest or count. A retained exclusive connection supplies lifetime exclusion; the SQL CAS is additional stale-head detection. Genesis is the only schema/INSERT path. No `INSERT OR REPLACE`, runtime migration, write retry, inverse write or delete-and-reseed.

A failed transaction attempts rollback only if still in a transaction, records failure classification and closes admission. Rollback of the SQL work after a local switch is **not** rollback of the local effect. A committed but unconfirmed head is unknown. A best-effort conditional `quarantined` mark is allowed only on a settled, exact owner/head; failure to mark it cannot clear the already-durable `running` fence. Never require a second write to make fail-closed safety true.

## 6. Original-session transition and receipt

Replace optional-token/exception ambiguity with an internal discriminated result:

```text
not-applied(reason: denied | conflict | unsupported | unavailable)
retained(successorToken, diskRevision)
applied-unconfirmed-closed
```

These are writer outcomes, not new public authorization tokens. Existing JSON `removed`/`role-changed` and native 303 remain success formats only for `retained` plus existing independently authorized receipt. Existing `unknown`/503 or generic denial/connection closure handles the last case without asserting known no-effect.

Order inside the one canonical writer:

1. Parse normal route/action/CSRF/form target; resolve the original context. Acquire asynchronous Board/settings evidence outside storage transactions. Reject forbidden mode operations before any Map or roster mutation.
2. Stage immutable successor E, exact delta-derived C, codec/hash, next safe integers, publication/command lineage, delivery generation and required prune work. Stage everything fallible possible while unchanged. Do not serialize the entire incidental effective E back into C.
3. **After staging**, gather current actor admin/team, G/A observations, exact action/revision/target, owner/token, applicable Board/settings/secondary-person evidence and response liveness through the trusted synchronous evidence callbacks. **Then** reinspect the same original `StoredSessionContext` using its original lifecycle/binding/inspection function, so an earlier evidence callback cannot rotate/delete the original row behind an already completed inspection. After this inspection only the trusted non-reentrant clock and callback-free comparisons may precede the switch. Original row deletion/rotation, changed lifecycle or superseded form fails; another session for the same subject is not a replacement.
4. Last trusted finite non-rewinding time sample; strict original session/proof deadlines and all currentness comparisons; then synchronous `#published = successor` with **no I/O, await, diagnostic hook, extension or other callback** between sample and switch. The owner has a non-reentry latch. SQLite runs only after this effect. A callback that tries to reenter closes admission; it does not continue with a stale staged token.
5. Synchronously checkpoint under the already-held attachment, exact old head/attach sequence, with `running` retained. Any exception after switch takes the post-effect closed branch, including cleanup/staging accidentally left after effect. Never return the current staging catch's `unavailable` as proof of no change.
6. Only after known checkpoint success perform normal asynchronous original-cookie readback, original-context/team/owner check, exact successor/policy/witness comparison and response-liveness check. Expiry/withdrawal/rotation here withholds receipt, **not** the restriction. Loss of receipt is not a new intent, replay permission or inverse operation. A later GET describes current configuration, not a protected human audit receipt.

Successful reductions preserve source/principal object identity, `boardRevision`, shared reconciler ordering, settings owner/lineage and untouched display/template rows, both disclosure families and the existing `LocalRequestPreparation` owner/sibling attempts. Increment only the existing publication/roster/delivery generation as required and checkpoint C. Do not retire all commands on every removal, reconstruct settings with a new administrator, refresh independent proof validity or mint capabilities from bytes.

## 7. Actual host closure and privacy

`startLocalDesk` must own the attachment even when composition fails before returning an application. Its lifecycle has a synchronous close latch and explicit pending-work/health accounting, not an `application.close` Boolean supplied by the composer.

**Normal close:** unset dispatch and invalidate the persistent admission facet synchronously; retire published Board/delivery/member/command authority; stop new acquisitions/handoffs; stop accepting HTTP and close idle/affected held sockets; join startup, every owned request/response, command invocation, reader and body cleanup; await actual application cleanup (key source, auth and Board backend); only if all are known settled and the final head healthy/exact, commit clean; finally close SQLite. Hold its lock through application cleanup and clean marking. `close()` is idempotent and concurrent signals join the same promise.

**Exceptional close:** latch closed before yielding, invoke the same retirement and joining path, retain running/quarantined, never clean from `finally`. Report cleanup errors without roster/SQL/credentials. A close exception does not justify suppressing ownership cleanup. Attempt DB close after owned work is proved incapable of further use; if any old continuation can still publish/handoff or cannot be joined, keep the lifetime owner and the process closed pending controlled termination. No elapsed-time/heartbeat eviction. Process termination can release the native lock, but `running` still rejects ordinary restart. Failure to close a native handle is an explicit operational error, not a clean receipt.

An internal fatal checkpoint failure must call this actual host path; merely setting a module `closed` variable, omitting one route, or calling `application.close` directly is insufficient. Startup cancellation must join a late returned application, not release its store before it can publish. Track join rejection/unknown work as health failure; do not infer success from `Promise.allSettled`, a disconnected client or a resolved listener-close callback.

Privacy boundary is **before acquisition and use/enqueue**, not when disk returns:

- Held Home/Space/detail/member/settings/self-disclosure results must recheck original session/current publication and applicable G/A/Board/reconciler evidence before protected names, counts, metadata or body.
- Existing `download` buffers actual bytes, refreshes observations and rechecks before `sendFile`. Exercise literal old URLs, a response paused with acquired bytes, and a late acquired response body. Stop/cancel/join bodies and discard buffers from use; do not forward filename, content length/type or protected bytes on denial. Already-enqueued HTTP/TLS/OS bytes cannot be recalled.
- Existing command reservation/correlation remains intact during healthy reductions. A held writer not yet handed off must fail its final live guard; an already-entered SDK call must settle under the old owner while closed. Do not reclaim its reservation by reset/restart, replay its intent or call it no-effect. Join actual owned invocation promises; if no public owner join exists, track at the route/entrypoint invocation boundary, not invented SDK internals. Board backend cleanup must finish before a replacement can publish.
- No stream endpoint is added. Test any implemented streaming surface affected by the integration; absence is not stream evidence. This does not claim suppression of external sends already handed off.

## 8. Small committable cuts and dependency order

A standalone unwired adapter is not a completion checkpoint. Use these two **useful integrated** cuts; either may include its storage unit support, but neither lands a misleading public capability.

| Cut | Owned implementation file set | End-to-end green requirement |
| --- | --- | --- |
| **RT1 — real retained member removal** | New `src/server/roster-config-sqlite.ts`, `roster-config-maintenance.ts`; `desk-routes.ts`, `membership-pages.ts`, `membership-forms.ts`, `member-invitations.ts`, `space-membership.ts`, `desk-html.ts`, `local-entrypoint.ts`, `local-start.ts`, README. New `tests/contract/roster-config-sqlite.test.ts`, `tests/support/roster-config-process.ts`, `tests/e2e/roster-retention.spec.ts`; affected caller tests below. | Storage law + entry/roster composition + real `/members/remove` → clean process restart with stale seed and fresh retained/removed logins. Existing menu shows **member removal only** as retained. Persistent role/audience/approver changes are explicitly unavailable until RT2, including all direct requests/canonical writers; ephemeral mode unchanged. Dirty/unknown shutdown, contention through drain, original-session and no-fallback gates must already pass. This is useful delivered removal retention, not full profile completion. |
| **RT2 — remaining three reductions** | Same private delta writer, `desk-routes.ts`, `membership-pages.ts`, `membership-forms.ts`, `space-membership.ts`, `desk-html.ts`, README; extend the real process/Chrome and members/space callers. No second engine/owner/schema. | Admin→member, remove-audience and remove-approver each survive clean restart with unchanged broader A; exact nesting and allowed surviving access, lost original authorization/receipt and held-use negatives. Capability discovery expands only when those paths pass. RT1's all-expansion rejection and lifecycle remain. |

Implement storage head/codec/lock/typed-outcome law first, then host ownership/close integration, then canonical roster wiring. **Do not publish or commit only those helpers as the finished task.** Build the shared-renderer/control changes last against the coordinator's current green renderer, after concurrent text/detail work is integrated; no frozen copy or overwrite of others' changes. RT1 cannot pass without truthful menu/control behavior and actual app/process proof. The final plan is complete only after RT2, not by silently dropping three reduction types.

`auth.ts`, `local-auth.ts`, `access.ts`, Board task adapters and `space-settings.ts` retain their contracts; alter only a directly required typed caller seam if review finds it necessary. New DB settings must not modify dependency pins or manifests for convenience. Exact exported seam changes require caller/reference inventory before implementation, including preference and invitation consumers of `MembershipFormContext`.

## 9. Rollout, restore and recovery

Ordinary start's supported envelope is a custody-controlled **no-rewind/no-replacement** path on the same known resource, matching executable/protocol, with exclusive lifecycle ownership and independent current G/A. No current checksum, resource ID, generation, clean bit or revision detects a matching undeclared rewind of that same file. Another table, nearby restored marker, timestamp or re-signature does not fix that. A controller that survived child restart is not a whole-host anchor.

| Condition | Required behavior |
| --- | --- |
| Missing/corrupt/empty/wrong-bound/future-format/retired/quarantined/running head; failed lock or absent/expired/contradictory G/A | No protected dispatch, no seed/backup/temp/in-memory fallback, no default admin. Dispose owned startup resources; keep dirty/unknown state closed. |
| Crash after local effect before checkpoint | Prior broader disk bytes may remain, but running prevents ordinary start. Never describe the lost local restriction as durably retained. |
| Crash after checkpoint, before or after receipt | Saved restriction remains; running still refuses automatic start. SIGKILL is not a power-loss proof. |
| Clean shutdown but lost HTTP receipt | Ordinary start may proceed only after verified clean closure; saved restriction remains. Fresh login/readback, never stale POST replay. |
| Last eligible administrator lost independently | Deny that account; closed independent maintenance. No recovery from admin count, stale cookie, seed, invitation, first visitor or old backup. |
| Declared copy/restore, lost mount or uncertain provenance | Treat as restore before opening protected surfaces, even if SQLite replay yields a clean compatible head. No ordinary attach flag. |
| Code/schema downgrade | Refuse incompatible executable/protocol; no automatic migration or database rewind. The operator launch policy must not select the older ephemeral executable for a retained installation. |

Closed recovery procedure: stop and prove old app/owned work excluded; obtain separately authenticated maintenance authority and independently current complete policy/revocations for this exact scope; reconcile any known original checkpoint outcome while closed; prepare a **new closed resource/generation**, never clear the suspect file's dirty bit in place. Require a security-relevant current difference from the old backup in the restore test. Do not import sessions, attempts, offers, capabilities, command reservations, provider receipts or Board data; no Board/provider replay or rollback.

Only a separately reviewed recovery preserving/tightening an **independently established current** ceiling could reopen with fresh owners/logins and synchronous final current authority. Unknown restrictions cannot be recovered by intersecting two stale copies. If reconciliation is incomplete, or restoring/replacing the ceiling would add privilege under an unproved durable grant mechanism, remain closed. This plan implements safe refusal and closed resource inspection/provisioning, **not automatic positive restore or last-admin grant recovery**. All product recovery obligations remain tracked by I2had/R1. There is no shipped dump/import/reset command.

Before real activation, name the actual deployment/control resource and its rollback domain, independent A/team freshness supplier, service/path custody, compatible built binary/filesystem and old-worker exclusion. Whole-host rollback requires an anchor outside that rollback set; none is established here. Do not invent host reboot detection, non-root operation or automatic repair. No external service is required for the bounded local test, and no production deployment is authorized by passing it.

## 10. Notification preferences are a separate cut

Do not add notification data to this schema. Keep current `/account/notifications` with `preferences.self`, exact original session/form revision, installation-member admission, per-issuer/subject key, same-member two-session visibility, prune-on-real-removal, and current 09:00 timezone preview. Its process-local defaults remain off on restart. Preserve rotate/sign-out and self access as well; a reduction-only roster is not a reason to disable harmless self operations.

A future **G-3/G6 preference persistence** plan should reuse this private engine/attachment through a separately reviewed table/adapter and semantic lifecycle, not open a competing connection or introduce a DB service. It needs its own opt-in live-authority and late-settlement contract: retaining an opt-in is not denial retention. Separate handler disposal from durable deletion, permanent removal/re-add from temporary team withdrawal, and missing/uncertain/restored-old values from send authority. No old opt-in may reappear after restore; no new opt-in may be inserted during a restore test to disguise lost continuity or lost opt-out. A restored installation stays closed here, so it cannot accept a new preference save at all. Do not claim this plan solves that future writer.

Test that caller separately (`tests/contract/notifications.test.ts`, `tests/e2e/notifications.spec.ts` if its surface changes); no preference row is slipped into RT1/RT2. Provider recipient mapping, schedule/dedup/receipts and send-time content/role/presence checks remain I8c/X10/R3. Canvas **G3** is integration failure/history/resend, not the similarly named **G-3** notification requirement; neither is completed by a roster file.

## 11. Permanent acceptance and focused gates

Selectors below are proposed new **local support** selectors, not renamed full EV/config acceptance. Add them to permanent tests; no skipped opt-in, empty-match pass, source-text assertion or always-denied substitute. Use deterministic bounded private IPC/barriers and small fixtures, not expiry sleeps. The parent controller supplies synthetic G/A and test issuer; app children use the real local-start/entrypoint and actual verifier/session/CSRF/form path. No public fault/login/bootstrap endpoint.

### Required process/HTTP oracles

| Selector | Distinguishing observations |
| --- | --- |
| **RR1 K.roster-retention — actual removal/restart** | Child A: real signed administrator and target sessions, independent team eligibility, positive target Home/Space/detail/real file access. Original admin GET/form + POST `/members/remove`, genuine `removed` receipt, current target denial and canonical audience/approver cleanup. Stop through actual host/CLI signal, observe joined cleanup and actual exit. Child B opens the same resource with A deliberately still containing the removed tuple. Old retained-user cookie fails (session reset control); **fresh** retained login reaches real Home/Space/detail/file and allowed controls; fresh removed login authenticates identity but no protected access. Same actual local Board task/root/file persists when continuity is claimed; use an independent handle from the same Board instance for readback, not a task dump in config. |
| **RR2 K.roster-retention — contention/lifecycle** | Launch independent contender while A serves, and again while A is paused in route/body/command/application cleanup. Use a different loopback port so bind collision cannot pass the test. Prove real SQLite attach refusal and no usable publication. `isTransaction === false` during ordinary serving plus actual contender refusal distinguishes lifetime lock from a held SQL transaction. Allow clean drain/exit; new process attaches and reads retained state. Failed/early composition and repeated close release only their own resources, never clean an uncertain run. |
| **RR3 K.roster-retention — four deltas and exact identity** | Each supported reduction comes from the actual signed route, survives a clean restart with stale broader A, and preserves unrelated tuples. Demoted user retains permitted reads but loses admin controls; remove-audience also removes designation/space reads while another space remains; remove-approver preserves audience/read. Distinct issuer/same subject never aliases. Attempt every forbidden expansion via direct HTTP and canonical registration/rebinding; both live policy and disk head remain unchanged. No fake revoke for absent offers. RT1 explicitly tests unavailable reductions; RT2 replaces those three unavailable cases with real positives. |
| **RR4 K.roster-retention — final original authority** | Pause before final staging/admission, then separately rotate/delete/expire the original session, demote/remove actor, withdraw G or A, withdraw actor team or selected Board/settings proof, supersede publication or kill response liveness. No local/disk effect and no receipt. Keep a different same-person session alive to prove it cannot rescue the original handle. Cross deadline during staging, not only before handler entry. Last eligible original admin lost stays denied with no seed recovery. |
| **RR5 K.roster-retention — after-switch ambiguity/receipt** | At deterministic instrumented boundaries: local switch before checkpoint; checkpoint before receipt; receipt before close; close before/after clean commit. Distinguish injected branch fault from real SQL fault and from actual HTTP socket loss. Commit + lost/expired original authorization yields no false receipt and no inverse write; clean restart still retains the restriction. Forced death after local switch/precheckpoint, after checkpoint/prereceipt, after receipt and before clean leaves restart unavailable. A kill after completed clean with no remaining work is a separately expected clean case, not dirty evidence. No automatic retry/new intent. |
| **RR6 K.roster-retention — private use and settlement** | Hold actual protected read results and real downloaded bytes/late body, then reduce/close; no new protected enqueue, file headers or command handoff. Known already-enqueued bytes/already-entered SDK call are explicitly pre-close work. Release the held old work while closed and prove settlement and lock retention until joined; no continuation can touch a replacement attachment. Healthy reduction preserves existing sibling command reservation/reconciliation and settings/source/disclosure lineage. |
| **RR7 K.roster-retention — independent A/G and refusal** | Normal restart uses unchanged stale seed for the removed subject. Separately withdraw a different otherwise-ceiling-authorized subject/space in independent A while C is unchanged; deny it. Test absent/expired/wrong-owner/scope/resource/generation G/A. Missing, corrupt, dirty, wrong schema and retired resources never become empty-genesis or process-local. Declared old copy with a security-relevantly changed independent A stays closed; record that matching undeclared rewind is outside the envelope, not detected by fabricated revision. |
| **RR8 K.roster-retention — engine/codec/faults** | Actual fixed head/SQL/BigInt boundary, canonical bytes and nesting; whole-input capacity rejection, failed open and CAS conflict, actual SQLite statement/transaction error, release on both healthy and exceptional disposal. Distinguish real database failure from instrumented postcommit uncertainty; do not call a test hook an fsync failure. A successful reread alone cannot sanitize unknown closure. No roster values/paths/SQL/secrets in ordinary error output. |

`tests/support/desk-loopback.ts` currently asserts that `members` cannot combine with `browserSignIn`. Do not flip both flags or replace real auth with `useDeskCookie` as restart evidence. Reuse `tests/support/sign-in-issuer.ts`'s ordinary HTTPS consent/code/token/JWKS and `tests/contract/local-entrypoint.test.ts`'s real lifecycle pattern in the new process harness. The trusted fixture composition needs exact normal member/settings registration; it is not shipped by `start:local`. Private IPC may release barriers/select synthetic issuer facts, never a production HTTP authorizer.

### Current caller gates and actual Chrome surface

After final edits of each cut on the pinned toolchain: `npm run typecheck`, `npm run lint`, `npm run build:core`; then the implemented own/caller contracts, not the whole project wildcard. Core gates are compile/static, not app acceptance.

- Whole files: `roster-config-sqlite.test.js`, `local-entrypoint.test.js`, `members.test.js`, `member-invitations.test.js`, `space-membership.test.js`, `notifications.test.js`, `my-space-access.test.js`, `self-session.test.js`, `first-entry.test.js`, and `space-settings.test.js` when its joined composition is touched. Keep RM1–RM6 and RM.role, K.invitations, K.space-membership, K.notifications and LE cases rather than replacing their ephemeral positives with persistence denials.
- `request-routes.test.js`: the initial integration selector is `^(I3dr |D20 |LC|D-3\.a |denies missing, denied, wrong-space and revoked reads|Home stops before the next space|does not publish a held (live )?Home|protected preflight and publication denial|grant removal at publication|in-flight selected-space publication)`. These are existing title prefixes, including actual `D-3.a` settings callers; RR6 supplies persistence-specific crossings. Extend only for additional directly affected callers found in the final diff. Run `requests.test.js` if command-owner behavior changes, selecting its reservation/correlation callers. Record matched titles/counts and results; no empty selector pass.
- New `tests/e2e/roster-retention.spec.ts`: **RR W.roster-retention**, one real Chrome instance, independently signed browser contexts. Navigate existing `/entry → /members → invitations/space-access`, see mode/capabilities before action, perform the real removal/demotion/native reductions, ordinary process restart, fresh retained/removed logins and actual positive/negative destinations. Verify absence of unsupported controls and direct-request enforcement separately, keyboard confirmation/status and safe read-only recovery after uncertain receipt. No scripting fake success/state.
- Changed-surface caller browser gates: `members.spec.js` (`RM W.members`, `RM.role W.members`), `member-invitations.spec.js` (`W.invitations`), `space-membership.spec.js` (its current title starts `K.space-membership` despite being e2e). Include self-access/notification browser files only if their shared rendering changes, and the relevant ordinary read/command surface if shared scripts change. No N3 selector or narrow-read diagnostic.

Execute Node test files with `--test-concurrency=1`. Browser commands must run under `~/.omp/bin/heavy-gate -n 1 -m 6G -- ...`, finite calls `async:true, timeout:0`, never an outer timeout. Check `free -m` and gate status before browser fan-out; machine-wide width at most two, prefer this one serial verifier. `DESK_READ_BROWSER` must name the approved installed browser as the existing helper requires; no implicit launch/download. Close contexts/browser in `finally`, join app children/IPC/issuer/Board/store handles, remove only owned disposable resources, and report cleanup failure. Native browser attachment, if used instead, is app-first explicit already-gated CDP or an existing user relay; never an ungated managed launch.

## 12. Review and delivery condition

Independent plan review must accept the distinct denial-retention timing contract, two useful cuts and their explicit interim capability limits, fixed schema/codec, current G/A sources, final original-session order, exceptional host cleanup and closed recovery. Implementation review must examine all canonical writer/republish paths and the union of real process/HTTP/Chrome evidence. Source/lock spike evidence alone cannot close RT1 or RT2.

Static validation of this artifact: compared the proposed ownership/API/cuts against the actual entrypoint, canonical roster switch, native form, invitations, preference, settings join, original local session inspection, download and command-owner declarations; checked installed SQLite types and manifest/check selectors; incorporated the completed spike with its actual UID and limits; reconciled D25/D22/D23/Q5/D24 and all four reductions. No executable verification was performed or is claimed. The future runtime gates above remain required, not observed results.
