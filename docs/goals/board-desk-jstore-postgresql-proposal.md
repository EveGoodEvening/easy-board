# Board Desk J.store — disposable PostgreSQL proposal

**Design comparison only; no engine selection or implementation authorization.** Independently read [D22](board-desk.md#decision-log), the [protected-journal plan](board-desk-protected-journal-plan.md), its [initial review](board-desk-protected-journal-plan-review.md) and [rereview](board-desk-protected-journal-plan-rereview.md). The proposed subject is §11.2's **closed, unwired, local creation-evidence transactions over private conditional inputs**. A positive record would not prove authentication, current admission, a genuine Board receipt or creator authority.

Board remains the sole task store. No task mirror, production caller, auth/config supplier, Board client/send, decision acceptance, projection, Slack or release belongs to this cut. Q5 remains open: zero release sends, including first, delayed, retry, manual, recovery and rollback paths. The [configuration PostgreSQL proposal](board-desk-i2ha-plan.md#frozen-local-experiment-profile--not-adapter-activation) and its [rereview](board-desk-i2ha-plan-rereview.md) are comparison material, **not an approved substrate, provisioned cluster or inherited deadline proof**. D22 supersedes their old Q6-open language only for journal design authorization.

## 1. Recommendation for comparison, not adoption

If PostgreSQL is pursued, propose **official PostgreSQL 17.12 source, pure-JavaScript `pg@8.23.1`, `@types/pg@8.23.1`, direct private Unix-domain sockets**, on the repository's Node `24.22.3` / npm `12.2.2`. Do not silently reuse the configuration proposal's PostgreSQL 17.7 / `pg@8.16.3` profile, borrow an installed service, or treat a floating container tag as reproducible.

**For §11.2 alone, Node 24 built-in SQLite remains the lower-complexity candidate.** PostgreSQL's material benefits are a separate storage server, genuine independent backend transactions and database-enforced separation between bounded operations, readers and schema maintenance. SQLite can also prove independent-client transactions, uniqueness, atomic finalization, lost-response uncertainty and disk reopen. PostgreSQL does not provide a stronger original-operation settlement oracle merely by being a server.

Choose PostgreSQL only if those SQL privilege/server-process boundaries justify the additional bootstrap and lifecycle cost in the reviewed first cut. Do not justify it by an assumed future hosting choice or the unapproved configuration adapter. Neither alternative closes live admission, irreversible deadline/revocation, provider correlation, old-worker exclusion or restore gates. Implement only the subsequently selected adapter, not two adapters or a portability framework.

## 2. Exact artifacts, support and reproducibility

Public documentation and metadata below were read statically for this proposal. Published checksums identify candidate artifacts; **no artifact was downloaded for installation, hashed locally, compiled or executed**.

| Choice | Exact evidence | Assessment |
| --- | --- | --- |
| Proposed PostgreSQL engine | Official [`postgresql-17.12.tar.bz2`](https://ftp.postgresql.org/pub/source/v17.12/postgresql-17.12.tar.bz2), published [SHA-256](https://ftp.postgresql.org/pub/source/v17.12/postgresql-17.12.tar.bz2.sha256): `9cf136a703d8ee2f83465c43be4e9e8e7930c82b0bfba13be7e2537be769ac55` | The [version policy](https://www.postgresql.org/support/versioning/) lists 17.12 as the current 17 minor and November 8, 2029 as the major's final release. The [17.12 release notes](https://www.postgresql.org/docs/17/release-17-12.html) include security and corruption fixes. A supported major does not make an older minor the recommended patch level. |
| Proposed driver | [`pg@8.23.1`](https://registry.npmjs.org/pg/8.23.1), integrity `sha512-aL96AHANtWjPLDOLqnhx+ngp9+UK7ETEU8VJrDCGvsSSi/mGLcWYsS6Herg7lmaBJe4uwrfqsa7gTEFaSizDoQ==` | Registry engine range is Node `>=16.0.0`; Node 24 is admitted by that range, not demonstrated compatible by this document. Use only its ordinary JS `Client`, not `pg-native`, HTTP SQL, an ORM, a proxy or transaction pooling. |
| Proposed types | [`@types/pg@8.23.1`](https://registry.npmjs.org/@types/pg/8.23.1), integrity `sha512-fKVHpikPdg4GKks3JuLEhvwSyvwzF23hnabPy6DD8ljVbC7+6J5dQzdv4arV6jqq57djnMgs1HKBxX4P8aBI3A==` | Metadata declares TypeScript 5.6; the repo pins 5.9.3. This is a declared compatibility floor, not a typecheck result. The wildcard Node/protocol type dependencies still require lock resolution review. |
| Older configuration candidate | PostgreSQL 17.7 [SHA-256](https://ftp.postgresql.org/pub/source/v17.7/postgresql-17.7.tar.bz2.sha256) `ef9e343302eccd33112f1b2f0247be493cb5768313adeb558b02de8797a2e9b5`; [`pg@8.16.3`](https://registry.npmjs.org/pg/8.16.3), [`@types/pg@8.15.5`](https://registry.npmjs.org/@types/pg/8.15.5) | Exact historical inputs remain identifiable. They are not an executed or approved journal profile. Prefer the current 17 minor for a new experiment; adopting the new driver also needs its own lock/codecs/transport review, not inherited evidence. |
| Exact SQLite comparator | Official Node `24.22.3` Linux x64 archive `node-v24.22.3-linux-x64.tar.xz`; published [SHA-256](https://nodejs.org/download/release/v24.22.3/SHASUMS256.txt) `4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb`; built-in `node:sqlite` | No new driver package or native-addon build. The [versioned API](https://nodejs.org/download/release/v24.22.3/docs/api/sqlite.html) labels it **Stability 1.2 — Release candidate**, not Stable. `DatabaseSync` methods execute synchronously. Node LTS is not an API-stability guarantee for every bundled module. |

The [Node release schedule](https://raw.githubusercontent.com/nodejs/Release/main/schedule.json) puts Node 24 in maintenance from October 20, 2026 through April 30, 2028. Its [versioned bundled SQLite header](https://github.com/nodejs/node/blob/v24.22.3/deps/sqlite/sqlite3.h) declares SQLite **3.54.1**, source ID `2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`. This is source evidence, not a measurement of the installed binary. A future fixture must match the actual library/source ID and compile options to its pinned executable. In particular, SQLite documents a multi-connection [WAL-reset corruption fix](https://www.sqlite.org/wal.html#the_wal_reset_bug) in 3.51.3 and later: the declared 3.54.1 is beyond that affected range, but an arbitrary system SQLite is not an equivalent substitute.

The registry does not supply a fixed support horizon for these exact `pg` package versions. Do not call them LTS or promise continued backports. Recheck upstream/security status when implementation is authorized; changing a pin changes the reviewed profile and its verification obligation. Neither proposal authorizes upgrading the repository runtime.

### Reproducibility boundary

- [`package.json`](../../package.json) currently has Board `0.57.0` as its sole runtime dependency. A later PostgreSQL cut must add exact reviewed driver/types pins and an npm-12 lockfile covering **all** transitives and integrities. `pg` metadata contains caret dependencies; an exact top-level version is not a complete dependency lock. Tests must not install packages or resolve `latest`.
- Propose the source-build shape already documented for comparison: Linux x86-64, GCC 13 family, GNU Make 4 family, Flex 2.6.4, Bison 3.8.2, Perl 5.38 family, tar/bzip2; configure an owned prefix with ICU, Readline and zlib disabled; one build job; no extensions. PostgreSQL's [build requirements](https://www.postgresql.org/docs/17/install-requirements.html) include Flex/Bison/Perl. No implicit system package installation or privilege escalation belongs to preparation.
- **Remaining reproducibility gap:** those compiler/tool families are not exact binary artifacts. Before first-cut code is authorized, freeze the actual compiler, linker, libc and tool versions, configure options, verified source digest and executable hashes in the reviewed preparation profile. Do not advertise bit-for-bit reproducible binaries from a source checksum alone. No usable prefix or prerequisite availability was established here.
- Preparation must be separate from the seconds-scale focused test. A verified preseeded source/build artifact may support offline runs; never trust a cache path/version label without its recorded provenance. Missing owner, artifact, prerequisite, disk durability, schema or permission is a hard setup failure, not a skip, memory fallback, different database or borrowed server.
- Distribution packages would require exact package/repository/build identities. Containers would require an exact image digest, architecture, base image and volume/UID rules; none is supplied by the configuration candidate. Neither is the proposed preparation path. No Docker launch, image pull or host package action is authorized here.

## 3. Segregated disposable ownership and permissions

### Filesystem and transport

Use a **dedicated disposable cluster**, not another schema in Board's database, the configuration candidate or an ambient PostgreSQL instance. It contains only synthetic conditional evidence. A trusted supervisor allocates one unique cluster/data/socket/log root per contract test file beneath an explicitly supplied, validated disk parent such as the configuration proposal's `DESK_TEST_PG_ROOT`. The variable selects a parent, never an existing cluster to attach to or a directory to delete recursively.

Require an already-authorized, unprivileged fixture-owner OS account. The runner refuses UID 0; it does not create an account, use sudo, borrow a system service or change global service configuration. Owner-only means `umask 077`, directories `0700`, files containing inputs, authentication material, logs or dumps `0600`, no group/world grants or inherited ACLs, and no untrusted/symlinked parent traversal. Record ownership and filesystem identity before use. Use real local disk with the required sync semantics, not memory mode, tmpfs or an assumed durable `/tmp`.

Propose UTF-8/C-locale `initdb`, a unique private socket directory with socket permissions `0700`, `listen_addresses=''`, and explicit local SCRAM authentication with reject-by-default access rules. Any later fixture authentication material is local, ephemeral and owner-readable only; none is created or requested by this document. Do not put it in command arguments, logs, a browser environment, Board records or the repository. Supply exact socket/database/user/binding options to each client; reject ambient connection URLs, pg service/password files, native-driver forcing and implicit defaults. There is no TCP listener, TLS claim or published port. A later TCP alternative needs a reviewed launch-time reservation and `127.0.0.1` binding; Docker publication must not rely on UFW.

**Security limit:** `0700`/`0600` do not exclude another process running as the same OS UID or host root. A repo agent, preview or sandbox sharing that UID is not proven isolated by file modes. This fixture uses synthetic inputs only. Live protection requires actual OS/container/service-account isolation and credential custody inaccessible to those principals; no such boundary is established here.

### Database roles

Propose a distinct NOLOGIN schema/function owner; a fixture bootstrap/maintenance login held only by the supervisor; and separate scoped operation and history-reader logins. Bind login identity to the fixture's exact logical scope/resource in owner-maintained metadata, not a caller-supplied tenant alone.

- The operation login gets CONNECT/USAGE and EXECUTE only on the bounded reserve/finalize/read functions. It gets no table DML, schema creation, owner membership, role administration, restore, erasure or maintenance privilege. The reader gets only the coherent read function.
- Revoke PUBLIC CONNECT/TEMP where applicable, public-schema CREATE and default function EXECUTE. Create functions and their revocations/grants in the same bootstrap transaction. Use schema-qualified objects and fixed `search_path=pg_catalog,<owned-schema>,pg_temp`; no writable schema on that path. See PostgreSQL's [security-definer rules](https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY).
- Mutation functions are bounded, versioned and `VOLATILE`; they accept conditional fixture inputs, not arbitrary SQL or generic row updates. The read function is read-only and uses one snapshot. Runtime cannot rewrite original results or reopen the resource; maintenance occurs only while closed and drained.
- Database privileges are defense in depth, not human authentication or tamper-proof evidence. The schema owner, cluster owner and trusted supervisor can forge fixture data. Ordinary SQL logins can also control their transactions and user-settable settings; the trusted adapter must own COMMIT and enforce durability settings. Do not claim a raw SQL credential is a protected acceptance API.
- SQL permission negatives must exercise an actual restricted connection, with a successful allowed operation as the positive. Filesystem isolation needs an actually distinct principal to earn that credit; observing the same owner's success or merely reading mode bits is insufficient.

SQLite has no equivalent server-side login/function-grant boundary. Its exact comparator would use an owner-controlled directory/database/WAL/SHM and separately opened read-only and write connections. A file-writable process can bypass the adapter; a read-only connection or authorizer callback does not constrain another connection opened by that process. This matters for future protection, but does not disqualify SQLite's synthetic, unwired record proof.

## 4. Minimal records, identities and codecs

Keep the plan's keys unchanged:

- `S = (canonical Desk tenant, canonical Desk installation)`.
- `C = (S, "creation", kind, originalSubmissionId)`; kind is `new-task` or `import-root-conversion`.
- `R = (C, "reserve")`, `F = (C, "finalize")`.
- `O = (S, canonical Board backend, "task", canonical space, canonical task identity/lifetime)`.

Route/profile, actor, current journal resource/incarnation and recovery epoch are **not key suffixes**. Current access fences are compared separately. Rebinding a resource or observing a receipt through another route cannot open another `C` or `O` slot. Unsupported canonical backend aliases or object lifetimes refuse attribution, rather than manufacture a new namespace.

Propose only closed binding/schema metadata and one precreated serialization guard per `S`; immutable creation attempts with their allowed disposition transition; immutable creation bindings; original reserve/finalize results with full input association; and terminal losing-command stops. No task inventory, roster/session copy, provider-send queue, general outbox, decision tables or attachment bytes.

| Storage invariant | Proposed PostgreSQL representation/constraint |
| --- | --- |
| One original reservation | Primary/unique command key `C`; reserve result unique by `(C, reserve)`; exact frozen command bytes retained, not digest-only equality. |
| Both attribution directions | Binding has separately enforced `UNIQUE(C)` and `UNIQUE(O)`, non-null exact keys, and a scoped reference to its attempt. |
| Original result | Unique `(C, operation-kind)` with immutable frozen input, result disposition and binding/conflict association. A changed input under an old key cannot overwrite it. |
| Coherent finalization | Attempt disposition, binding or conflict/stop, and `F` result change within one transaction. All references carry the stable scope; functions cannot select by an unscoped task ID. |
| Exact data | Identity tuple components and canonical snapshots stored as `bytea`; fixed typed discriminants remain small scalar columns. No locale collation, `citext`, delimiter joins, JSON-number conversion or SQL timestamp coercion for equality. |

Freeze the creation domain codec at J.store review using the plan's versioned ordered-tuple convention; do not introduce another normalization/digest convention. Identity strings need lossless code-unit encoding, e.g. length-framed UTF-16LE for accepted JavaScript identity domains, including NUL/case/whitespace distinctions. Reviewed text is independently validated well-formed Unicode and retained without trim, newline rewriting or normalization. Acceptance of a lossless identity representation does not authorize malformed reviewed text.

Sequence fields remain canonical decimal strings or lossless integers; dedicated SQL `int8` fields, if used, decode to `bigint` with explicit range rejection, never `number`. Preserve supplied finite binary64 time values without converting through `Date` or SQL timestamps. The conditional snapshot may retain those scalar encodings directly as bytes; it performs no current-time admission. `pg`'s [default JSON and date conversions](https://node-postgres.com/features/types) are not a lossless domain codec. Do not mutate global parsers shared with unrelated code.

Full frozen-command equality includes original subject/session/entry channel, kind, backend/source/deployment/environment, writer/principal/profile, destination/imported root, correlation identity, exact wire payload/body/privacy, original policy/link/admission references and windows. `F` additionally freezes original receipt and result association. A later reader's identity, route or time never replaces those facts. Receipt assertions must connect the original canonical call to the exact task/root/thread result; matching text, current owner, an echoed ID or a merely valid object is insufficient.

**Schema-review gate:** name bounded input and exact indexed-key byte sizes before coding. PostgreSQL B-tree indexes have a tuple-size limit; TOAST does not make an arbitrarily large unique key acceptable. Reject unsupported sizes before submission without truncation; do not replace full-key uniqueness with hash-only uniqueness. Any bound that narrows an existing admitted domain needs explicit contract review, not a silent adapter restriction. Cover boundary/over-bound, NUL, case, whitespace, Unicode and values above `2^53` in the later focused proof.

## 5. Transaction and read protocol

PostgreSQL documents [snapshot and lock behavior](https://www.postgresql.org/docs/17/transaction-iso.html); node-postgres requires [one client for the complete transaction](https://node-postgres.com/features/transactions). Proposed transport: explicit `pg.Client` per worker, parameterized calls over its private Unix socket, no pool/proxy, query pipelining or automatic mutation retry. BEGIN, each operation and COMMIT/ROLLBACK use that same connection.

### Ordering

Use explicit `READ COMMITTED` transactions. Every journal writer first locks the existing `S` guard with `FOR UPDATE`, then reads and compares all relevant records **after the lock wait**. Mutation functions must not carry pre-wait absence or frozen-value comparisons forward. Closed maintenance either follows that order or excludes all operation clients. Missing scope/guard/schema/resource denies; runtime never bootstraps a new authority on absence.

The scope-wide guard is deliberately coarse. Together with both uniqueness constraints and the only permitted mutation functions, it orders this small record contract; `READ COMMITTED` alone is not a claim of general serializability. No external provider call occurs under a database lock. No deadline sample before COMMIT is claimed to be an irreversible admission fence.

### Bounded transitions

1. **Reserve:** under the guard, compare the entire frozen command if `C`/`R` exists. Exact completed reuse returns its historical result without a new write. A changed command rejects without overwrite. A fresh valid conditional command inserts attempt `reserved` and committed `R` result together. A function's result before outer COMMIT is provisional; never publish it as committed.
2. **Finalize success:** compare the original attempt, full command, original receipt assertions and any existing `F`. For a reserved `C` and free `O`, insert its binding, set `attributed(O)` and insert the exact `F` success result in one transaction.
3. **Finalize object conflict:** for a different reserved `C` claiming already-bound `O`, atomically set only that losing attempt to `attribution-conflict`, insert its committed `F` conflict result and command stop, and insert no binding. The winning creator/payload/result is untouched. This is **committed conflict**, not noncommit.
4. **Changed/invalid finalization:** a changed frozen input or invalid receipt assertion rejects without writes, including no newly committed incident. An already-attributed `C` cannot bind another `O`; a conflicted attempt cannot become attributed. Exact completed `F` is readback of the original outcome.
5. **Errors:** an unexpected uniqueness/constraint error is not automatically the designed object-conflict outcome. Roll back the entire failed transaction; never continue an aborted transaction or report an incident that was rolled back. Do not use `ON CONFLICT DO UPDATE` to replace history.

For reads, return the admitted fixture binding plus attempt, original result, binding and stop from **one read-only statement/snapshot**; alternatively a wholly read-only repeatable-read transaction would need its own reviewed function design. Do not stitch successive Read Committed selects into a coherent view. The proposed read does not take the incompatible writer guard, allowing another client to observe the last committed state while a writer is paused. A closed/mismatched/unknown binding produces denial/unavailable, not an empty successful history result. The binding check is fixture-local only; it does not implement production A/G.

## 6. Lost acknowledgment: visibility is not settlement

The durable application result written in the same transaction is the positive oracle for `R`/`F`. With `fsync=on`, `full_page_writes=on` and `synchronous_commit=on`, PostgreSQL documents waiting for local WAL flush before successful commit acknowledgment; see [WAL settings](https://www.postgresql.org/docs/17/runtime-config-wal.html#GUC-SYNCHRONOUS-COMMIT). This is a local storage contract, not a verified physical power-loss test or replication/failover guarantee.

Report record visibility and original-operation settlement separately:

| Observation | Permitted conclusion |
| --- | --- |
| Exact atomic `R` or `F` result found on the intact bound primary | Historical committed reservation, attribution or conflict. No send permission, current actor grant or provider-success conclusion. |
| `R` absent; or attempt reserved with `F`/binding absent | Absent/incomplete **at this observation**. The original may still commit: operation unknown/pending. |
| Changed input is rejected | That invocation conflicts. It does not settle another execution or negate an earlier commit under the original key. |
| Failure proved before this first submission, with no previously submitted/queued execution of that key | Not submitted. Merely failing to obtain a reply or connection is insufficient if work could already have entered a queue/transport. |
| Confirmed rollback of one identified backend transaction | Terminal noncommit of that execution only. It is not an all-executions settlement result for `R`/`F`. |
| Timeout, lost socket, cancellation request, backend termination request, missing row, released lock or restart | No standalone negative settlement proof. Preserve original key/input and unknown outcome. |

**Conservative adapter contract:** no durable keyed settled-noncommit oracle after an ambiguous submission is proposed. Leave such operations unknown, including after restart. PostgreSQL transaction IDs/status, connection diagnostics and a successful ROLLBACK do not supply a retained, complete mapping from an application operation to **every** submitted execution and queued duplicate. Prepared transactions/2PC, a negative-result table or a second “settlement transaction” are not introduced to disguise this gap. A rollback issued after an uncertain COMMIT cannot undo or disprove that commit.

A narrow live fixture may establish terminal noncommit only with explicit extra coverage: close its submission boundary, account for every actual worker/queued invocation of that original key, obtain the real rollback/error terminal outcome for each, and join/drain or irreversibly exclude all of them. If any execution or reconnect path remains possible, the oracle is unknown. This fixture-lifetime proof is not persisted recovery authority and must not survive as an unsupported post-restart claim. The simplest shipping contract can expose execution rollback separately and retain operation unknown instead.

Include the counterexample: one execution rolls back while a **previously submitted** identical copy waits for the guard. A reader sees absence; release the waiting copy and it commits. Neither the first rollback nor that empty read settled the operation. No recovery test may submit a new copy to resolve uncertainty; the counterexample's second copy must be scheduled before uncertainty and explicitly identified as already submitted.

Reconciliation after lost outcome is **read-only exact-key lookup**. Do not allocate a new ID, re-reserve, re-finalize, resend, clear a stop, grant a creator or manufacture a terminal result. An unknown operation whose necessary evidence is lost stays stopped. Journal settlement says nothing about a Board call; this cut has none.

SQLite has the same application-level limit despite synchronous API calls. A worker may commit then die before notifying its parent. SQLite also documents that some [errors leave a transaction active](https://www.sqlite.org/lang_transaction.html), including a busy COMMIT; a thrown call is not a universal rollback oracle. Completed rollback plus exhaustive execution exclusion is narrower than “error means no effect” for either engine.

## 7. Genuine independent-client and restart oracles

All cases below are **prospective, unrun**. Use actual engine transactions and private fixture barriers, not a mock commit, process mutex or delay around an already-resolved promise. Each refusal needs an otherwise valid conditional positive. The owning path remains the plan's proposed `tests/contract/creation-journal.test.ts` and private support fixture; no files at those paths are added here.

### Client/barrier arrangement

Run two independent Node worker processes, each with its own `pg.Client` and distinct PostgreSQL backend PID; use a separate read/control connection, with at most four clients total. IPC carries barrier/result coordination only, not a shared record store. An operation worker can pause after its real mutation function returns, with all staged rows and the guard held, **before issuing COMMIT**. The parent-facing outcome can be abandoned while that worker remains alive. No production route or exported synthetic trust factory is needed.

For lock-wait cases, establish the first writer's real guard lock; submit the second writer and require engine-observed blocking on the first backend before releasing it. An unresolved JS promise alone does not prove a database wait. Use bounded handshakes/engine diagnostics, not timing sleeps or an arbitrarily long lock. Failure to reach the specified phase is a failed proof, not a skipped case.

| Oracle | Required consumer-visible result |
| --- | --- |
| Concurrent same `C`/`R`, exact versus changed frozen inputs | One reservation/result; exact history agrees. Changed actor/session/body/privacy/target/source/writer/profile/original admission rejects without overwrite. Distinct real scopes/kinds remain distinct. Waiting client re-compares the committed winner after obtaining the guard. |
| Distinct `C` racing for one `O`; two `O` racing for one `C` | Exactly one attribution. Different-command loser has its atomic conflict/result/stop and no binding; winner unchanged. Same-command changed finalization rejects without a second binding. Reader never sees a half-finalized state or losing payload as creator. |
| Partial finalization failure | Inject a real transaction error after a staged binding/disposition change and before result/commit. Independent read sees none of that aborted transition, not a committed partial grant. |
| Precommit uncertainty for `R` | Pause with attempt/result uncommitted, abandon caller outcome. Independent read reports no committed reservation plus unknown operation. Release the original to commit; recover the same `R`, without another mutation. |
| Precommit uncertainty for `F` | Start from a committed reservation. Pause staged finalization before COMMIT, abandon caller outcome. Reader sees reserved/incomplete plus unknown `F`, not settled noncommit or creator authority. Commit the original and recover its exact complete result. Repeat for a committed losing conflict. |
| Real commit, lost application ACK | Worker completes actual COMMIT successfully, then deliberately withholds/drops its IPC result before parent delivery. Separate reader and a fresh application process recover the committed original result. Do this for reserve, attribution and conflict. This injects ACK loss **after real commit**, not fake durability or a precommit-pause substitute. |
| Real terminal rollback and already-queued copy | Distinguish the rolled-back execution from all-executions settlement using §6's delayed-copy counterexample. Also exercise the exhaustively closed/drained single-execution fixture; retain unknown whenever that coverage is missing. |
| Exact domains and receipt association | Round-trip exact keys/text/large sequences/finite windows; reject unsupported forms/sizes before writes. Conditional original call-to-result linkage passes; wrong principal/payload/privacy/root/namespace/lifetime or absent correlation rejects. No provider-authenticity credit. |
| Privileges and closed attachment | Restricted reader cannot mutate; operation login cannot bypass functions or maintain schema/history. Wrong scope/unknown schema/closed resource denies protected reads. A permitted scoped positive succeeds; no all-denied “protection” proof. |

### Restart is more than reconnect

1. **Application restart:** terminate/join all old application workers, discard every client/closure/cache, start a fresh Node process and read original keys from the still-running intact cluster. Preserve original subjects, receipts, windows and stops; the new reader does not reauthorize them.
2. **Database restart:** stop only the owned PostgreSQL cluster, wait for process exit, restart its **same on-disk data directory** and open fresh application processes/clients. Verify committed reserve, attributed finalization and conflict remain coherent. Recreating a fresh cluster and reseeding rows does not count.
3. **Abrupt owned-cluster restart:** separately exercise an immediate owned shutdown with one transaction precommit and another known committed before its application ACK was lost. Reopen after real crash recovery and distinguish retained committed result from absent/unsettled operation. This demonstrates the tested process-crash envelope, not host power loss or durable negative settlement.
4. **Closed rebind/migration:** preserve `S/C/R/F/O`, both uniqueness directions, original results and stops across an explicitly closed local copy/rebind. Name any prior test schema as synthetic; unknown/incompatible versions and interrupted metadata publication refuse. A newer journal incarnation is not a new uniqueness scope. Full known history can be checked conditionally; a missing-history/old-backup fixture stays closed and cannot open new creator slots.

An old backup can omit an original committed operation. Neither engine can tell from those restored rows whether it never existed. No same-resource rewind, empty-store bootstrap, independent A/G, deletion-manifest, post-backup correlation, current authorization or old-provider-call exclusion is proved by these local cases. Missing carry-forward evidence denies attribution. Production restore remains J.restore/R1/R2 work, not J.store credit.

For SQLite, use **separate processes and real connections to the same disk file**, not two synchronous calls scheduled in one event loop. Proposed comparator: WAL mode, `synchronous=FULL`, foreign keys on, defensive mode on, extensions off, an explicit bounded busy timeout and `BEGIN IMMEDIATE` for each mutation. Verify effective per-connection settings. A writer stages rows, signals its precommit barrier and remains alive while another process reads the last committed snapshot; restart closes/joins all processes and reopens the intact database plus required sidecars. [WAL](https://www.sqlite.org/wal.html) permits readers with a writer but only one writer, and requires same-host shared-memory support. Never use `immutable=1` against the live WAL database or copy/delete only its main file while sidecars contain committed state.

## 8. Bounded execution profile, cost and cleanup

This is a proposed future profile, not permission to prepare or run it now.

| Dimension | PostgreSQL candidate | Node built-in SQLite comparator |
| --- | --- | --- |
| Additional artifacts | Source/build prefix, driver/types and locked transitives, cluster bootstrap and SQL role/functions | Existing pinned Node binary; no new driver package/build |
| Lifetime | Owned postmaster/background processes plus independent client processes | Independent Node client processes; no database daemon |
| Concurrency | Scope guard serializes conflicting commands; independent server backends/read snapshots | One database writer; WAL readers can proceed from their snapshots |
| Proposed bounded settings | `max_connections=12`, at most four fixture clients; `shared_buffers=32MB`, `work_mem=1MB`, `maintenance_work_mem=16MB`; `fsync=on`, `full_page_writes=on`, `synchronous_commit=on`; `min_wal_size=32MB`, `max_wal_size=128MB`; no replication, archive or prepared transactions | WAL/FULL, bounded fixture rows/payloads and connection cache; preserve and account for database/WAL/SHM; close read transactions promptly so checkpointing is not indefinitely blocked |
| Failure/permission machinery | Backend cleanup, separate maintenance/operation/read credentials, schema/function grants, client protocol failures | File/sidecar ownership, synchronous calls and busy/error handling; no DB role boundary |
| Reopen proof | Fresh Node process **and** independent database-process restart | Fresh Node processes are both application and engine restart; same intact file set |

**[INFERENCE] Resource comparison:** PostgreSQL costs more baseline processes, memory, disk and cold preparation than SQLite for this tiny record set. No RSS, latency, build time or disk footprint was measured. `shared_buffers` is not a total-memory cap; `work_mem` can apply multiple times; `max_wal_size` is a soft limit. Bounded payload/row counts and owned-disk headroom must accompany these settings. Do not turn off fsync, use unlogged tables or move to tmpfs to improve a test time.

Propose connection/lock timeouts of 2 seconds, statement and idle-in-transaction timeouts of 5 seconds, with barrier handshakes designed to complete within them. A watchdog diagnoses/stops stuck owned work; timeout itself is never a noncommit oracle. Tests within one destructive fixture run serially. Wildcard contract invocation must allocate isolated resources and use the same preparation/cleanup contract; it must fail, not skip, when PostgreSQL is unavailable.

Cold source preparation is separate from verification and must not be hidden inside a test. For any later command expected above approximately 2 GiB, use the machine-wide `~/.omp/bin/heavy-gate`, default 6 GiB cap, with finite gated calls asynchronous and timeout zero; never wrap the gate in `timeout` or run uncapped if isolation is unavailable. Prefer one PostgreSQL fixture stage, no fan-out; check free memory and gate holders before any separately authorized fan-out. No browser, Electron, emulator, provider or application server is needed for this cut.

### Cleanup ownership

Register cleanup before the first allocation. Track only resources this run actually created, their owner, path and process identity. Handle success, assertions, failed init/start, cancellation and worker death:

1. Close submission admission, release/abort fixture barriers, settle/join owned workers and close all clients. A lost SQL response must not be reported as rollback merely to make teardown look clean.
2. Stop only the recorded cluster using its matching control tool and data directory; normal failure cleanup requests fast shutdown and waits for exit. Escalation is limited to positively identified owned processes. The abrupt-restart case is a separately deliberate experiment, not default cleanup.
3. Refuse deletion until owned processes are gone. Remove only the recorded data/socket/authentication/log/dump roots. Do not kill by shared port/name, remove an environment-supplied existing cluster, delete another run's files or retain an unattended daemon.
4. Report cleanup failure as failure. Never treat failure to stop an old process as permission to attach/reopen another resource. A verified source/tool cache may remain under its separately owned preparation policy; test clusters and synthetic input copies do not.

Fixture deletion retires a purely synthetic namespace after all its workers have stopped. It is not a production erasure/replay-retention policy. No pilot data, real sessions, credentials from the user, Board receipts or attachments should enter it.

## 9. Review blockers and evidence ceiling

Before code, independently review the selected engine/driver and actual exact preparation/lock profile, private owner availability, lossless codec and size domains, role/function/transaction design, original-operation result grammar, deterministic real barriers, and cleanup/reopen contract. This document does not claim a passing J.store gate. In particular:

- PostgreSQL 17.12/`pg` 8.23.1 is a newly proposed profile, not an amendment adopting the configuration adapter. No old issuance proof, schema, credentials or service can be reused by implication.
- Neither SQL engine supplies supported durable **all-executions noncommit** after lost outcome in this candidate. Positive atomic results are recoverable; unsupported negatives remain unknown. That conservative behavior is an explicit contract, not a deferred fake settlement implementation.
- Later live reservation and historical-record reconciliation each owe independently current permission and irreversible deadline/revocation ordering, including post-lock-wait and post-final-predicate/precommit cases. Historical attribution may preserve a proved originally authorized action after actor removal; it never substitutes for the reconciler's current permission.
- Actual canonical Board lifetimes, original call-to-result association, hosted access, retention/residency, independent recovery authority, migrations, old-worker exclusion, provider handoff and Q5 remain separately gated. No product/EV selector closes through private conditional inputs.

After an authorized implementation's final edit, the plan's existing narrow typecheck/lint/core-build plus **only the real creation-journal contract file** is the prospective gate; add actual caller files only if a separately reviewed footprint introduces callers. It must execute nonzero named real-engine cases, with no skip/fallback. There is no reason for a browser, provider test or whole-suite run for this unwired cut.

**Static verification of this proposal:** traced all four rereview findings to explicit sections: absence versus settlement (§§6–7), stable bidirectional keys and atomic success/conflict (§§4–5), conditional/unwired limits (§§1, 5, 9), and no decision/cancel/issuance activation or Q5 relaxation (§§1, 9). Compared the exact public artifact/API/support metadata and the independent-client/restart/permission/cost trade-offs for both candidates. This is document review, not independent implementation acceptance. Only this proposal is written; no code, executable checks, installs, runtime/provider actions, credential creation/access, ledger or LC.files changes, commits or delegation were performed.
