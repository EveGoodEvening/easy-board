# Board Desk J.store — pinned Node SQLite proposal and PostgreSQL comparison

**Design candidate only. No engine selection, implementation authorization or executed proof.** This proposal addresses the closed, unwired creation-evidence cut in [protected-journal plan §11.2](board-desk-protected-journal-plan.md#112-recommended-first-implementation-closed-unwired-conditional-evidence), under [D22](board-desk.md#decision-log) and its [independent rereview](board-desk-protected-journal-plan-rereview.md). Board remains the sole task store. No production authentication, current admission, receipt supplier, Board call, decision, projection, cancel or release is included. Q5 remains open: zero release sends, including first, delayed, retry, manual and recovery paths.

Source basis: D22 and the plan/rereview were read directly as design documents, as authorized by the coordinating agent. Application facts were read only from commit `828b4b13417cf3f896d392d052870ba2a32795ff`: `package.json`, `tsconfig.core.json` and the relevant encoding/validation in `src/server/command-policy.ts`. Interrupted LC.files and other uncommitted application code were not used. Primary external documentation was read on 2026-11-29. All proposed mechanics below are **[INFERENCE] from documented contracts, not observed adapter behavior**.

## 1. Comparison judgment

Node's synchronous SQLite binding is not inherently disqualified. Separate OS processes can hold a real transaction before commit while an independent process reads the last committed snapshot. WAL permits that read without requiring the writer's event loop to run. It can therefore exercise the important **absent now, original operation commits later** counterexample for both reservation and finalization.

It has two material limits for this exact cut:

1. There is no documented durable transaction-status lookup in `node:sqlite` keyed by our operation, and no general terminal-noncommit proof after acknowledgment loss. Preserve unknown; recover positive committed results from transactional result rows. A bounded live fixture can prove rollback only when it also proves exclusion of every submitted execution.
2. The documented binding supplies a busy timeout, but no busy-handler/wait-entry callback or database lock-waiter view. Independent-process precommit barriers are concrete; a deterministic witness that a contender actually entered the **native lock wait**, before releasing the blocker, is not supplied by those APIs. A pre-`BEGIN` marker or a timer is not that witness. This proposal does not relabel a failed `BEGIN` followed by a new invocation as the required same-operation post-lock-wait case.

PostgreSQL has a real advantage on the second point: another connection can observe the exact backend waiting behind the known blocker. It also exposes recent transaction status, though that is not automatically settlement of every execution of an application operation. It costs a separately owned server, bootstrap, client transport, roles and shutdown/restart lifecycle.

**Recommendation for J.store review, not adoption:** consider SQLite for its small dependency/resource footprint, but keep the native lock-wait oracle as an explicit unresolved gate. If that oracle must be demonstrated with documented engine facilities alone, the PostgreSQL candidate is better supported. Do not weaken the oracle, add an unreviewed native addon, or claim SQLite already passes J.store. Neither engine solves live commit-time deadlines, production receipt authenticity, independent recovery authority or provider-effective handoff.

| Concern | Node SQLite candidate | Disposable PostgreSQL baseline |
| --- | --- | --- |
| Exact engine basis | Repo-pinned Node **24.22.3**, built-in `node:sqlite`; official release notes list bundled SQLite **3.54.1** | PostgreSQL **18.7** as the concrete comparison baseline, not a repository selection; official release dated 2026-11-12 |
| Release status | Node release is LTS; `node:sqlite` is **Stability 1.2, release candidate**, not Stability 2 | Released server; server release status does not establish any Desk adapter contract |
| Added dependency | No third-party SQLite runtime driver | Separate server and client; an exact Node driver/artifact pin would still need review |
| Writer ordering | One writer per database; `BEGIN IMMEDIATE` before any record predicate | One pre-created installation guard row, locked `FOR UPDATE` inside the transaction; database constraints remain mandatory |
| Read during paused writer | WAL read transaction sees committed snapshot; may still return busy/unavailable during some recovery/close conditions | Nonlocking MVCC read sees committed snapshot without waiting for ordinary row writes |
| Native lock-wait witness | Not exposed by the reviewed Node API; blocker outstanding remains named above | `pg_backend_pid`, `pg_blocking_pids`, `pg_locks` provide independently observable engine state |
| Lost commit ACK | Exact durable operation-result row; absence remains unknown | Same result row; optional recent `pg_xact_status(xid8)` has narrower execution-level meaning and finite retention |
| Protected ownership | Filesystem/process trust; no PostgreSQL-style database roles. Same-UID owner can bypass adapter restrictions | Non-owner roles and grants can separate DDL and DML; database administrator/host owner remain trusted |
| Real restart | Kill/exit every connection-owning process, retain database and WAL, start fresh processes | Reconnect is insufficient: stop/crash and restart the actual server on retained data, then use fresh clients |

Sources: [Node API][N1], [Node release][N2], [SQLite transactions][S1], [WAL][S2], [PostgreSQL release][P1], [locking][P2], [transaction isolation][P3], [transaction status][P4].

## 2. Exact SQLite API and configuration boundary

The version-specific [Node 24.22.3 documentation][N1] supplies these APIs:

- Import `DatabaseSync` from **`node:sqlite`**, not a package named `sqlite` or an assumed asynchronous driver. Each instance represents one connection; its database APIs execute synchronously.
- `new DatabaseSync(path, options)` supports `readOnly`, `enableForeignKeyConstraints`, `enableDoubleQuotedStringLiterals`, `allowExtension`, `timeout`, `readBigInts` and `defensive`. `timeout` is a busy timeout in milliseconds, added in Node 24.0.0; its default is **zero**. It is not an operation deadline or an interrupt mechanism.
- Use `exec` for explicit `BEGIN IMMEDIATE`, `COMMIT` and `ROLLBACK`; `prepare` plus bound `run`, `get` and `all` for statements. There is no assumed `database.transaction(asyncCallback)` API. A generic multi-statement `exec` without explicit transaction boundaries is not the operation contract.
- `get` returns `undefined` for no row. That represents visibility, not noncommit. `run().changes` reports affected rows, not a commit receipt. `lastInsertRowid` is not an application operation ID.
- `isTransaction` is available in this pin and reflects autocommit state. `false` alone does not distinguish commit from rollback. `database.close()` is available; `statement.close()` was added in **24.22.0** and exists at the pinned runtime. Fully finish/materialize every statement; do not retain a partially consumed iterator across barriers or cleanup.
- `readBigInts`/`setReadBigInts(true)` avoid unsafe conversion of SQLite integers. Binding an out-of-range signed 64-bit integer is not a way to retain arbitrary sequence values; retain those as canonical decimal strings in the encoded evidence.
- SQLite ceased requiring `--experimental-sqlite` before Node 24, but was still experimental then. This pin's module became release candidate in **24.15.0**. LTS does not make the module stable. Do not add an obsolete flag or suppress a warning to imply stability.

The committed manifest also pins npm `12.2.2`, `@types/node` `24.19.4` and Board `0.57.0`. Runtime documentation does **not** prove that the older type package declares every new API, particularly `statement.close`. Its compatibility is an unexecuted implementation gate; do not add `any` casts or handwritten API shims to disguise it. No package change is selected here.

Proposed connection policy: file-backed database; foreign keys explicitly enabled; double-quoted string literals and extension loading disabled; defensive mode enabled; writer busy timeout **1000 ms**; integer reads as BigInt where applicable. Set and read back `synchronous=FULL`, `trusted_schema=OFF`, `read_uncommitted=OFF` and `temp_store=MEMORY` on each applicable connection. Bootstrap selects `journal_mode=WAL` and requires the returned value to be `wal`. Set `wal_autocheckpoint=0` for this tiny controlled fixture so no incidental checkpoint supplies a test's ordering; cleanup/recovery explicitly owns checkpoints. No `ATTACH`, shared-cache mode, in-memory database, user functions or loadable extensions are needed.

Read back settings rather than trusting successful `exec`: SQLite silently ignores unknown pragmas. `synchronous=FULL` in WAL mode requests a WAL sync at each commit; `NORMAL` does not supply the same power-loss durability. This is the documented configuration, **not a host filesystem/power-loss certification**. See [pragmas][S3].

## 3. Resource, bootstrap and schema ownership

### 3.1 Proposed disposable SQLite fixture

| Owner | Exact responsibility and boundary |
| --- | --- |
| Test supervisor | Create one unique `bd-jstore-<runNonce>` directory under an explicitly supplied local-disk test root, outside source, served files and backups. Own the directory, all child handles, barrier channels and cleanup. No ambient `BOARD_URL`, provider credentials or production configuration is forwarded. |
| Bootstrap phase | While no client is attached and the fixture is closed, create `creation.sqlite`, establish WAL/settings, install schema and immutable-row guards, and write control metadata in one explicit transaction. Publish the expected descriptor to children only after successful commit and connection close. This is the only schema creator. |
| Adapter processes | Open only the supervisor-designated existing file; compare the expected resource/incarnation, schema/protocol and schema manifest before protected reads or writes. No create-if-missing schema, auto-migration or alternate database path. One connection owner at a time per process; unrelated operations do not share a live transaction. |
| Observer process | Separate OS process and connection, read-only SQL; coherent snapshots of the original operation and associated rows. No repair, insert, retry or result-manufacturing mutation. SQLite may itself maintain/recover WAL state; “read-only reconciliation” concerns journal semantics, not a claim of zero filesystem activity. |
| Maintenance/cleanup phase | Only after ingress is closed and all owned clients are gone: reopen for an explicitly authorized local recovery/inspection if needed, close it, then delete only this owned fixture tree. No runtime erasure or schema privilege is presented as production enforcement. |

Directory mode `0700`, file/log mode `0600`, process umask `077`; WAL, SHM and any temporary/journal files inherit the same private boundary. Proposed bound: coordinator plus at most three lightweight child processes, one fixture at a time, fewer than 100 synthetic attempts and 8 MiB total supplied evidence. These are test-resource bounds, not adopted product payload limits. Failure to allocate or attach the real disk resource fails the gate; it must not skip or fall back to a Map or `:memory:`.

The root must be a local filesystem with the required locking/sync behavior, not NFS, a shared network volume or a silently substituted tmpfs. WAL requires processes on the same host. No port, listener, daemon, cloud account or credential is needed by SQLite. These are proposed prerequisites; this task did not inspect or provision the host root.

**Open-existing limitation:** the documented read-write constructor has no separate “open existing but never create” option. Preflight existence/type/ownership and validate control metadata; the fixture owner must exclude replacement, unlink and cleanup while clients exist. A read-only missing-file open fails, but closing it and reopening read-write is not an atomic hostile-filesystem defense. A missing/changed file never becomes an empty accepted authority. Same-UID malicious replacement and untrusted database files are outside this synthetic fixture's protection claim.

**Ownership limitation:** a filesystem owner able to write SQLite can alter schema/history or open another connection. `readOnly`, defensive mode, authorizer callbacks and application-only APIs do not create independent maintenance/runtime principals. The fixture therefore proves conditional semantics among trusted test processes, not the production segregation required by plan §2. Do not distribute this database path to agent sandboxes or mount it into a production worker as an authorization store.

### 3.2 Concrete PostgreSQL comparison envelope

For a fair comparison, use one disposable **18.7 server cluster**, not an in-process PostgreSQL emulator, shared developer database or a new schema on a long-lived service. Proposed resources are a private on-disk data directory, private Unix-socket directory, owned server process and independent clients. Use no TCP listener (`listen_addresses` empty); any separately reviewed container alternative publishes no port, or explicitly loopback only. Docker publication must not rely on UFW as its exposure boundary.

Bootstrap uses version-matched `initdb`/`pg_ctl` under a pre-authorized **non-root** OS owner; `initdb` refuses root. Use explicit UTF-8/C locale, private file permissions, normal sync-enabled initialization, `fsync=on`, `full_page_writes=on`, `synchronous_commit=on`, logged tables and no replication. Do not use `--no-sync`, unlogged tables or a memory-only volume for the durability cases. See [initdb][P5] and [WAL durability][P6].

Schema owner is a non-login maintenance role. A separate bootstrap principal creates the database/schema and installation guards; worker roles receive only the required data-operation privileges, observers only reads. No runtime `CREATE`, `ALTER`, `DROP`, ownership, superuser or restore privilege. Table grants alone do not enforce the entire operation protocol; any proposed operation-only stored-procedure boundary needs its own reviewed SQL and fixed search path. Peer-mapped OS identities or separately protected disposable local authentication must actually enforce these distinctions; `trust` authentication or every process using the bootstrap identity does not.

Version-matched `psql`/libpq clients can demonstrate server concurrency independently. A Node implementation still needs a reviewed **exact client package/version**, one pinned connection per transaction, parameter codecs, error handling and artifact provenance; this proposal does not invent that pin or claim the server version chooses it. No server binaries, roles or credentials were installed/created/accessed here. PostgreSQL's bootstrap burden and authentication prerequisites are real comparison costs, not waived because the cluster is disposable.

## 4. Stable identities, lossless storage and receipt uniqueness

Use plan §3.1 without adding source/profile/epoch to uniqueness keys:

- `S = (canonical tenant, canonical installation)`.
- `C = (S, "creation", kind, originalSubmissionId)`, with exactly `new-task` or `import-root-conversion` as kind.
- `R = (C, "reserve")`; `F = (C, "finalize")`. Allocate the original submission before invocation. Reopening, reconnecting or losing an ACK never creates another key. The database's transaction ID, rowid or backend PID is a different coordinate.
- `O = (S, canonical Board backend, "task", canonical space, canonical task)`, retaining each namespace and its supported object lifetime/non-reuse evidence. Root and thread are receipt assertions, not alternative creator slots.
- Current fixture access descriptor carries expected resource/incarnation, protocol/schema and explicitly permitted local attachment. It does not change `C`, `R`, `F` or `O`, and is not independent production A/G authority.

### Codec

Use versioned **ordered tuples serialized with `JSON.stringify`**, matching the committed `command-policy.ts` convention; encode their serialized bytes as UTF-8. No delimiter joins, locale comparison, arbitrary-object key ordering or database JSON normalization. Store identity tuples and full canonical evidence as SQLite **BLOB**; PostgreSQL's equivalent is **bytea**, not raw text identifiers or JSONB. Byte equality controls uniqueness and full input equality; a SHA-256 equality digest may accompany it but is not the unique key or a substitute for retained input. [PostgreSQL bytea][P7] specifically accommodates zero octets and avoids character collation.

Freeze creation-specific domain tags/field order in the reviewed adapter contract, without modifying the request/decision/cancel formats. The existing exported `commandBindingDigest` accepts only request, decision and cancellation bindings; it is **not** an existing creation encoder. The creation codec is proposed work, not permission to pass a new kind to that function or refactor live callers in this cut.

The creation tuple contains every frozen field in plan §3.1: original issuer/subject/session/entry channel; kind; canonical backend/source/deployment/environment; original writer/principal/profile; destination/imported root; client/correlation identity; body/privacy and complete canonical wire representation; original policy/link/admission references and windows. Finalization's tuple additionally contains the complete original receipt/result assertions. Binary wire material, if present, uses one specified canonical base64 representation inside the tuple, never replacement decoding or a digest-only surrogate.

NUL, case and whitespace are preserved. Validate each identity according to its supplying domain; never “repair” invalid Unicode during UTF-8 conversion. JSON's escaped representation can preserve code units for an identity domain that explicitly admits them; it does not expand that domain. Reviewed text follows I4a's well-formed-Unicode requirement, with no trimming, normalization or newline rewriting. Sequence values retain canonical nonnegative decimal strings, including values above JavaScript and signed-64-bit limits; do not order them lexicographically as numbers. Supplied time values remain finite numeric Unix seconds using the existing tuple equality convention. They are data, not a fresh trusted clock. Reject unsupported/malformed inputs before a transaction writes; never truncate evidence to fit the fixture.

### Minimum schema, owned by bootstrap

All SQLite tables are `STRICT`; binary keys are explicitly non-null. `STRICT` is not sufficient domain validation: it permits some lossless coercion, so bind the specified types and validate tuples. See [STRICT tables][S4].

| Table | Key, retained fields and constraints |
| --- | --- |
| `journal_control` | Exactly one control row: format/protocol versions, expected DDL manifest digest, fixture resource identity/incarnation. No stored `open` flag authorizes access. A mismatch/missing row denies access before returning protected history. |
| `creation_attempt` | `PRIMARY KEY(C)` as canonical bytes; full immutable command tuple; disposition exactly `reserved`, `attributed` or `attribution-conflict`. Original subject/admission remain in that tuple. No maintained task title/state/owner fields. |
| `creation_binding` | `PRIMARY KEY(C)` with foreign key to the attempt; `O NOT NULL UNIQUE`. Refers to that command's committed finalization evidence. No second row for a different profile/route, root, resource or epoch. |
| `creation_operation_result` | `PRIMARY KEY(C, phase)` where phase is reserve/finalize; foreign key to attempt. Reserve outcome is `reserved` and refers to the retained command. Finalize retains its full canonical input/receipt, `O` and outcome `attributed` or `attribution-conflict`. For conflict, require a command-scoped stop reason/reference; for success, forbid that stop. This coalesces the logical stop into the immutable F result without losing its independent returned disposition. |

Bootstrap also installs guards against updating/deleting immutable bindings, results and frozen command columns, and against transitions out of either terminal attempt disposition. Only `reserved → attributed` or `reserved → attribution-conflict` is permitted. These guard accidental invalid SQL; the file/schema owner can bypass them. Foreign keys and CHECKs do not by themselves enforce every cross-table equivalence: the bounded transaction protocol and torn-publication cases must prove that an attributed attempt has exactly its binding and F result, and a conflicted attempt has only its conflict/stop result.

**Receipt uniqueness means both `UNIQUE(C)` and `UNIQUE(O)`, plus one original result per R/F.** It does not mean “provider receipt text is globally unique.” A bare `posted` value, client ID, current owner or receipt ID may have a narrower namespace and cannot replace these keys. Preserve the original receipt's backend, operation kind, principal/profile, original wire/correlation, destination/privacy and resulting task/root/thread/lifetime association. Any extra provider-receipt uniqueness would require its separately established namespace/lifetime contract; none is invented here.

Two validly reserved commands targeting the same O cannot both become attributed. One C cannot bind a second O. Another route observing the same O must resolve to the same slot; ambiguous aliases/reused IDs refuse before attribution. The conditional fixture supplies these assertions privately; storage does not prove that Board made them true.

## 5. Transaction and coherent-read protocol

SQLite takes `BEGIN IMMEDIATE` **before** reading record predicates. Only after that succeeds does it validate the expected fixture binding and reread the command, R/F results, attempt disposition and O uniqueness. The whole database writer lock is deliberately coarser than the plan's installation guard; no row-lock API or concurrent writer throughput is claimed. No cached pre-lock predicate controls a later write.

PostgreSQL's counterpart is `BEGIN` at READ COMMITTED, then lock the **pre-existing stable S guard** `FOR UPDATE`, then perform record reads in subsequent statements after lock acquisition. Every writer for that S must participate. A nonexistent guard is not locked by selecting zero rows: bootstrap owns its creation, and a missing guard refuses. The unique constraints remain in place. A generic READ COMMITTED sequence without the guard, or inconsistent lock participation, is not equivalent. SERIALIZABLE is an alternative with real abort/retry obligations, not an automatic substitute for this specified protocol. See [P2][P2] and [P3][P3].

### Reserve R

1. Compare the entire canonical command whenever C already exists. Any mismatch rejects without changing rows or settling another execution.
2. If the original committed R exists and input matches, finish the transaction with **no new data writes** and return the historical result. Present attempt disposition is returned separately; a later attributed attempt does not rewrite R from `reserved` to `attributed`.
3. Otherwise insert the reserved attempt and R result atomically, or reject inconsistent pre-existing state. Commit once; only a successful commit acknowledgment or subsequent coherent exact-result read establishes this positive outcome.

### Finalize F

1. Require the original R and exact frozen command. Validate every conditional receipt assertion and derive O. Compare full F input on reuse, including original result association, not the later reader's route/time/identity.
2. If F is already committed and identical, return its immutable success or conflict history without mutation. Changed input rejects without an incident write or rewriting any original disposition.
3. For reserved C and free O, insert binding, change disposition to attributed and insert F result **in one transaction**.
4. For reserved C and O bound to another C, insert no binding. Change only the losing attempt to terminal attribution-conflict and insert its F conflict/stop result atomically. Winning rows remain unchanged. This is **committed conflict**, not noncommit.
5. Injected/real failure between any constituent write and commit must roll back the entire operation. A generic constraint/IO exception is not permission to commit whatever statements preceded it. Do not use `INSERT OR REPLACE`, overwrite-upsert or ignored constraint failures as recovery.

Use fresh coherent read snapshots: one joined result query, or one explicitly bounded read transaction for control/result/attempt/binding. End it before a later reconciliation lookup. In SQLite a long-lived read retains its old snapshot; in PostgreSQL separate READ COMMITTED queries can see different commits, so use a single query or a correctly scoped snapshot rather than stitching them together. Return visibility and settlement separately. Missing result, reserved-without-finalization, attributed, committed conflict and unavailable are not one Boolean.

If `BEGIN` times out, no record predicate/write may have executed in that invocation; it is an unavailable/failed acquisition, not proof about other executions of R/F. If COMMIT throws, inspect/terminate the actual connection safely; SQLite documents errors that can leave a transaction active. `SQLITE_BUSY` at COMMIT is not automatic rollback. No automatic retry of the mutation or COMMIT after an uncertain outcome is selected. Preserve the original key and use read-only reconciliation; a successful, attributable rollback may support only the narrow terminal proof below. SQLite's exact error/transaction behavior is documented in [S1][S1].

## 6. Settlement after lost acknowledgment

The adapter result must distinguish **committed**, **settled noncommit**, **proven not submitted** and **unknown/pending**. Record visibility is an additional observation, not a replacement for these outcomes.

| Observation/proof | Permitted conclusion |
| --- | --- |
| Failure at the supervisor's pre-submission gate, with no operation message queued/transmitted and no other admitted execution | Not submitted for that exact original key/input. A failure merely before `BEGIN` in one worker does not establish this globally. |
| Actual COMMIT completes and its result is delivered | Committed conditional evidence; never provider success or send permission. |
| Actual COMMIT completes, worker-to-caller result is suppressed, independent reader finds the exact complete result | Recover committed R/F under the original key. Do not call reserve/finalize to manufacture a result. |
| Exact-key read sees no R, or a reserved attempt with no F, while the original can still commit | Absent at this observation plus unknown/pending operation outcome. No new ID, mutation, send or creator grant. |
| Successful ROLLBACK of the exact execution, with trustworthy proof covering every submitted copy and excluding future commit by them | Settled noncommit only within that proof's scope/lifetime. A rejected competitor or a closed connection alone is insufficient. |
| Busy/timeout, lost pipe/socket, worker death, missing row, missing schema, fresh process or `isTransaction === false` alone | Unknown/unavailable, never an inferred rollback. |

### Narrow SQLite terminal proof that can actually be proposed

The synthetic supervisor creates a **closed execution cohort**: known dedicated one-shot worker processes, exactly bound key/input per invocation, no automatic reconnect/retry, no external queue, and no new submission after the cohort is sealed. It retains original process handles and barrier events, not a guessed PID or time-based lease.

For a rollback-positive case, pause the original before COMMIT, command rollback instead, observe successful `ROLLBACK` return for that execution, and observe the worker exit. Enumerate and finish/exclude every duplicate execution, including one deliberately queued before transaction entry; close their submission channels. Only then can the surviving supervisor establish terminal noncommit for that cohort. A coherent absent-result read corroborates it but does not create the proof. If any channel, execution or rollback outcome is uncertain, do not return settled noncommit.

This is fixture-local exclusion, **not durable production operation fencing**. If the supervisor loses its cohort evidence, the adapter's read-only lookup cannot recreate it from an empty database. After restart, absence stays unknown. There is no new “settle” mutation, no tombstone invented by lookup, and no assumption that briefly acquiring the write lock proves a delayed worker cannot run later.

### PostgreSQL's stronger but bounded transaction evidence

`pg_current_xact_id()` can name the top-level transaction before COMMIT; `pg_xact_status(xid8)` reports recent `in progress`, `committed` or `aborted`, and returns NULL once retained status is discarded. Prepared transactions count as in progress. See [P4][P4].

That can settle a **known execution** after a lost connection. To settle R/F, retain the exact cluster/incarnation + xid8 + original key/full-input association and cover **all** submitted executions/queued copies. A mapping stored only inside a transaction disappears on rollback; a missing mapping does not prove nonsubmission. Status retention, old-backup attachment and another execution of the same operation remain independent hazards. Neither `pg_xact_status` nor an advisory lock manufactures perpetual application-operation settlement. The common first-cut contract may conservatively retain unknown when that wider proof is unavailable.

## 7. Deterministic concurrency and fault oracles

### 7.1 Concrete synchronous-safe barrier arrangement

Use coordinator P and distinct processes W1, W2 and R, each with its own actual database connection. Ordinary calls remain synchronous and bounded. Only the **private contract fixture** supplies an out-of-band barrier between completed SQL calls:

- W1 emits an observed barrier marker after its final record predicate and all intended DML, **before calling COMMIT**. It then blocks on its dedicated release channel while keeping the real transaction open.
- P remains runnable; it can ask R to read and start W2 without needing W1's event loop. A synchronous inherited pipe/read barrier is sufficient as a proposed transport; it must have bounded watchdog cleanup and no exported production trust/fault-control API.
- P waits for explicit markers/results, not arbitrary sleep durations. A watchdog failure aborts the case and cleans up; a timeout is never used as the oracle that a database operation ran or rolled back.
- Release W1 to either COMMIT or ROLLBACK. A separate **post-COMMIT/pre-reply** barrier allows the actual commit to return, then suppresses the caller acknowledgment. Never replace `exec('COMMIT')` with a fake success/error, or move the precommit pause to this later point.

One process with two `DatabaseSync` handles and `Promise.all` is not this experiment: a synchronous busy wait can prevent the event loop from releasing the first transaction. A barrier whose release requires the blocked writer's own event loop has the same defect. Worker threads could have independent connections, but they do not replace the required fresh-process restart cases.

### 7.2 Coverage against all eight required §11.2 cases

The following is a test design, not test results. Every negative needs the otherwise-valid positive specified by the plan.

| Plan case | Exact proposed oracle; mechanics and limits |
| --- | --- |
| **1. C/R contention and isolation** | Start distinct invocations, pause W1 with R changes uncommitted, and submit W2 for the same C. After serialization, one R/attempt exists; exact reuse returns original history, each changed frozen field rejects without overwrite. Distinct S/kind remain logically separate. SQLite's writer lock serializes them globally; PostgreSQL's S guard serializes contenders. Do not count unavailable/timeout as the required positive readback. |
| **2. Both uniqueness directions and coherent publication** | Pre-reserve distinct C values, then race finalizations for the same O. Observe before commit and after each completed operation: one immutable binding/success, losing F conflict/stop with no binding. Separately race two O values against one C: at most one succeeds; changed F input cannot rewrite it. Pause after each constituent DML to ensure a second snapshot never returns half-attributed rows. Both engines support these transaction/snapshot mechanics. |
| **3. Receipt linkage and stable slots** | Positive exact original wire/writer/result assertion versus wrong source/principal/payload/privacy/task/root/namespace/lifetime or missing correlation. Change only an admitted observation route/profile and preserve the original receipt; the same O must still collide. Closed local reattachment/rebind retains C/O slots; unresolved aliases or reused IDs refuse. This is synthetic identity proof, not provider evidence. |
| **4. Lossless domains** | Round-trip NUL/case/whitespace identity distinctions, well-formed reviewed text, supplied finite times and large decimal sequences through actual binary columns. Malformed or unsupported bindings produce no rows. Use the same canonical bytes for key uniqueness and full-input comparison; no text collation or lossy numeric casts. |
| **5. Precommit ambiguity, R and F separately** | W1 pauses after final predicates/DML and before COMMIT; discard its caller outcome. R's WAL/MVCC snapshot sees no R, or sees only the reserved attempt for F. Return absence-at-observation plus unknown. Resume the **original** COMMIT and recover its exact result read-only. If the engine blocks the read, bounded unavailable/unknown is allowed by the plan, never noncommit. Do not design all cases to hide the readable WAL/MVCC counterexample. |
| **6a. Nonsubmission, rollback, late duplicates** | Prove no transmitted/queued invocation for not-submitted; separately exercise successful rollback plus sealed cohort exclusion. Keep one queued duplicate pending after another copy rolls back: terminal noncommit must remain unavailable while that copy can still commit. If cohort proof is lost on restart, preserve unknown. |
| **6b. Actual commit, lost ACK, restart** | Allow real COMMIT to return, suppress only the application result, then recover the exact R/F from R and again after all connection-owning processes exit and fresh processes reopen retained disk. Include committed conflict/stop, not only success. No duplicate mutation, fresh ID or re-created fixture is allowed as recovery. |
| **6c. Post-lock-wait reread** | PostgreSQL: hold S guard in W1; obtain W2's backend identity, submit its lock request, and have a third client observe its wait and W1 blocker. Commit a competing record change, release W1, and assert W2 rereads the new state and rejects/returns the correct historical/conflict outcome. SQLite: `BEGIN IMMEDIATE` correctly places predicates after successful acquisition, but the reviewed Node API supplies no equivalent deterministic native-wait witness. This **remains an explicit J.store proof gap**, not a pass from a pre-BEGIN event, elapsed delay or second invocation after busy. |
| **7. Failure atomicity and closed binding** | Throw/terminate at each precommit publication boundary, verify no new partial binding/disposition/result becomes visible, and recover positive cases separately. Missing/unknown schema, wrong resource and closed local descriptor deny protected reads, not empty success. A permitted fresh descriptor reads preserved positive history. Transaction rollback is real; absent rows alone do not settle a lost operation. |
| **8. Read-only historical recovery** | Supply a different permitted reader and expired original windows/removed original actor as conditional history data. Recover unchanged original subject/authorization/key/receipt; do not reauthorize that actor or restamp dates. The closed harness has no Board supplier or effects; assert the returned historical disposition and that reconciliation changes no journal records, not merely that a method name is absent. |

**SQLite gate resolution:** before authorizing its implementation, an independent reviewer must accept a concrete supported mechanism for case 6c, or conclude that this candidate cannot meet the exact oracle. A native observer/busy-handler extension would change the engine/driver footprint and require a new proposal. Fail-fast contention followed by deliberate re-entry can test a different record predicate, but cannot silently replace case 6c. PostgreSQL's ability to observe a native wait is a substantive advantage, not live-admission credit.

Neither candidate's barriers prove the later live gate: revoke/expire actual authority after the final predicate but before irreversible commit. `synchronous=FULL`, `synchronous_commit=on`, serializability, a clock sample, a timeout and a post-ACK expiry check do not solve that predicate-to-commit gap. Fresh reservation and historical-record permission stay separately gated.

## 8. Actual restart, rebind and cleanup gates

### SQLite restart sequence

1. Create a real disk fixture and record successful R, successful F and committed conflict/stop. Exercise lost ACK for R and F independently. Keep exact original keys outside the connection objects for subsequent read requests.
2. Close orderly cases and **observe all connection-owning child exits**. Start a new OS process with only the explicit expected fixture descriptor; no live adapter object, inherited connection or process Map survives. Read the original complete outcomes.
3. Separately kill the writer at the witnessed precommit barrier, and separately after witnessed COMMIT but before reply. Preserve the entire `creation.sqlite`/`-wal`/`-shm` resource as it stands; do not checkpoint, unlink WAL or rebuild the database to make reopening succeed. Close/terminate other owned connections before the fresh recovery process attaches. Precommit records must not appear; postcommit records must survive. Operation settlement still obeys §6, not the restart's row count.
4. Reopen through the controlled existing-resource path and allow SQLite's actual recovery. If read-only opening cannot perform required recovery, a designated maintenance connection may perform it while the fixture remains closed; the observer then reads without journal mutation. Never treat an open failure as absence.
5. A local rebind test copies the **entire settled evidence set only while closed and quiescent**, with an explicitly complete checkpoint/closed database before a single-file copy. Bind a new fixture resource descriptor; retain every S/C/R/F/O, result and stop. Same-O conflicts still hold. A new empty database with a new epoch is not this test. This is a conditional local copying exercise, not backup restore, independent G/A or old-worker fencing proof.

SQLite WAL is part of persistent database state until safely checkpointed. Copying only the main file while active can omit committed evidence. Process crash/reopen tests do not certify host power failure, storage-controller honesty, network filesystems, backups or production disaster recovery. See [WAL][S2].

### PostgreSQL restart contrast

Fresh Node/psql clients alone prove client reconnection, not database restart. Preserve the cluster data and restart the **owned server** with version-matched `pg_ctl`, then use fresh clients to read original keys. Include orderly shutdown and controlled immediate shutdown/crash-recovery separately; `pg_ctl` documents that immediate mode requires recovery on next start. Do not recreate the cluster/container volume between those observations. A shutdown timeout can leave an operation running: fail cleanup rather than assume the server stopped. See [pg_ctl][P8].

### Cleanup acceptance

- Close submission channels and stop only this fixture's processes. Release or terminate blocked test workers; observe their exits, close statements/connections/pipes, and stop an owned PostgreSQL server if that candidate is used. No global process-name killing or shared-service cleanup.
- Only after all owned execution is excluded may the supervisor remove its exact private tree, including database/WAL/SHM/journal/temp files and private logs. Verify removal and absence of owned live descendants. A failed cleanup is a failed gate and a reported leak, not silent success. Do not delete a live SQLite WAL or someone else's directory to free a slot.
- Do not automatically retain failed database snapshots or log payloads. Debug retention would need explicit approval, a private destination and an expiration. No source-tree database, uploaded dump, backup or raw transcript artifact is part of this candidate.
- Future commands expected to exceed 2 GiB must use the machine-wide heavy gate; finite gated calls are asynchronous with no timeout, and owned resources close in `finally`. No browser is required. No bootstrap/install/server/check is executed by this design task.

## 9. Storage privacy and limits of authority

The fixture contains invented subjects, keys, receipts and bodies only. The operator is the developer running the isolated contract fixture; retention ends with that invocation's observed cleanup. No actual task/answer/session/provider data is collected to design retention later. Do not persist raw cookies, CSRF, credentials, lease tokens, attachments, event streams or conversation mirrors. No UI, listener, public download or task-list query is introduced.

The built-in SQLite API does not supply a selected at-rest encryption/key-custody system. WAL and database pages contain plaintext fixture data. Unix permissions are not encryption; root/same-UID access remains privileged. PostgreSQL likewise needs an explicit storage/backup/key arrangement before any real protected data, despite having database roles. Delete/unlink is not forensic erasure from SSDs, snapshots or backups. These limits are acceptable only for synthetic disposable evidence, not silently for production.

Keep logs to test case, opaque fixture operation reference and outcome class. Do not log expanded SQL, full bound input, original answers or credentials; diagnostics subscriptions and error serialization can leak values. Hashes and subject identifiers may still be personal/guessable outside this fixture. Product controller, residency, encryption, bounded content retention, replay-denial retention and erasure are still Q9/plan §9 decisions. Unresolved operations never age into reusable IDs.

## 10. Remaining gates and verification record

Before any implementation authorization:

1. Independently judge this candidate against the PostgreSQL proposal. No preference in this document records adoption or changes D22.
2. Resolve SQLite's exact native post-lock-wait witness, or reject that candidate without lowering case 6c. Confirm the selected dependency/types and supported host/filesystem/resource envelope; Node LTS/module RC are different facts.
3. Freeze the creation tuple field order/domain tags, bootstrap schema/guards, input bounds, error/result taxonomy, cohort-proof lifetime and process/barrier transport. Do not add a production trust factory, auto-retry, generic repository or outbox.
4. Keep the plan's proposed footprint isolated: `creation-journal.ts`, one reviewed engine adapter and private contract support/test. Existing auth/config/policy/Board/routes/attachments remain unwired. Changing them expands the cut and needs another caller review.
5. After separately authorized implementation, run only the plan's narrow static/build checks and `dist/tests/contract/creation-journal.test.js`, against the real chosen adapter with nonzero named cases, no skip/fallback. No test command is selected for execution in this proposal.

Even a future local pass supplies only `[J.creation-store]` conditional record semantics. Original-call/result authenticity, current source/auth/config/clock participation, fresh and historical admission, exact hold association, durable handoff versus cutoff, old-worker exclusion, independent A/G, restore/erasure/migration and hosted enforcement remain open. SQLite process termination and PostgreSQL backend termination cannot settle an already-sent provider call; this first cut sends none.

**Static design verification:** mapped every §11.2 case to a concrete proposed transaction/process oracle above; checked the stable keys, both attribution uniqueness directions, immutable full-input comparisons, atomic conflict/stop, read-only uncertainty and restart limits against the plan and rereview. Checked runtime API/release claims against version-specific primary documentation. Case 6c is explicitly unsupported by the reviewed SQLite API facilities rather than credited as passed. No executable checks, installs, runtime/provider/credential actions, ledger or LC.files changes, commits or delegation were performed. This document is the only intended repository write and remains a proposal for independent review.

## Primary references

[N1]: https://nodejs.org/download/release/v24.22.3/docs/api/sqlite.html "Node.js 24.22.3 node:sqlite API and stability"
[N2]: https://nodejs.org/en/blog/release/v24.22.3 "Node.js 24.22.3 LTS release; bundled SQLite 3.54.1"
[S1]: https://www.sqlite.org/lang_transaction.html "SQLite transaction modes, snapshots and error behavior"
[S2]: https://www.sqlite.org/wal.html "SQLite WAL concurrency, checkpoints and persistent WAL files"
[S3]: https://www.sqlite.org/pragma.html "SQLite configuration, synchronous durability and trusted schema"
[S4]: https://www.sqlite.org/stricttables.html "SQLite STRICT table rules"
[P1]: https://www.postgresql.org/docs/18/release-18-7.html "PostgreSQL 18.7 release"
[P2]: https://www.postgresql.org/docs/18/explicit-locking.html "PostgreSQL row locks and lock observation"
[P3]: https://www.postgresql.org/docs/18/transaction-iso.html "PostgreSQL isolation and snapshot semantics"
[P4]: https://www.postgresql.org/docs/18/functions-info.html "PostgreSQL transaction status and blocking-backend functions"
[P5]: https://www.postgresql.org/docs/18/app-initdb.html "PostgreSQL cluster bootstrap, identity and authentication defaults"
[P6]: https://www.postgresql.org/docs/18/runtime-config-wal.html "PostgreSQL commit durability settings"
[P7]: https://www.postgresql.org/docs/18/datatype-binary.html "PostgreSQL bytea and character-domain differences"
[P8]: https://www.postgresql.org/docs/18/app-pg-ctl.html "PostgreSQL actual shutdown, restart and recovery"
