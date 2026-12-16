# Board Desk J.store — concrete PostgreSQL creation-store plan

**Revised design target under D22/D23; implementation and execution held.** This document freezes the proposed **closed, unwired `[J.creation-store]` cut** for PostgreSQL **17.12**, pure-JavaScript **`pg@8.23.1`** and **`@types/pg@8.23.1`**. It addresses the four [initial review findings](board-desk-jstore-postgresql-plan-review.md) and the three full [remaining design corrections and coupled-O negative](board-desk-jstore-postgresql-plan-rereview.md#remaining-design-corrections); this revision is not their independent acceptance. It is not production engine adoption, an available installation, an implementation approval or a passing proof. The preparation and controlled-proof gates in §2 are separate prerequisites, not work silently included in a coding assignment.

Design lineage: [D22/D23](board-desk.md#decision-log), [protected-journal plan](board-desk-protected-journal-plan.md), [initial review](board-desk-protected-journal-plan-review.md), [rereview](board-desk-protected-journal-plan-rereview.md), [PostgreSQL proposal](board-desk-jstore-postgresql-proposal.md) and [independent engine judgment](board-desk-jstore-engine-judgment.md). The original plan's application inspection was limited to **`828b4b1`**: `package.json`, `tsconfig.core.json`, and `src/server/command-policy.ts`; this revision does not inspect or adopt newer application work. Uncommitted documentation is an authorized input; interrupted LC.files and other uncommitted application code are not.

All proposed APIs, SQL objects, artifact manifests and harness paths below are design, not existing facilities. **[INFERENCE]** PostgreSQL's documented locking, statement snapshots and local WAL durability can support this cut; only execution of the exact reviewed profile can establish that the adapter does so. No installation, build, test, database, provider, credential, browser or application runtime was used for this document.

## 1. Cut, exclusions and future footprint

Implement one adapter, not an engine abstraction or two candidates. The bounded operations are conditional reserve, conditional finalize and read-only original-operation lookup. Their input facts are private synthetic assertions, not authenticated observations acquired from production. Positive results mean durable conditional evidence only.

Board remains the sole authority for task existence, lifecycle, owner/claim, dependencies and results. There is no task inventory, maintained task projection, decision service, generic outbox, scheduling API, attachment store, issuer, confirmation, cancellation or provider sender here. No production caller, route, auth/config supplier, selected assistant or Board SDK client imports the component. In particular, a journal reservation is not permission to create a task.

Q5 remains open: **zero release sends**, first, delayed, retry, manual, recovery and rollback alike. Neither a transaction nor a historical creator record makes `tasks.unblock` exact-hold safe. The enabled-but-empty issuance/cancel cutoff requirement remains mandatory for later cuts; no issuance/cancel integration is added here.

| Future owned path | Exact responsibility |
| --- | --- |
| `src/server/creation-journal.ts` | Creation-only tuple/domain validation and conditional operation/result types. No `Verified*` factory, current-authority supplier, durable session resolver or generic repository. |
| `src/server/creation-journal-postgresql.ts` | The only engine adapter: explicit real `pg.Client` transactions, bounded calls and conservative outcome classification. No pool, automatic reconnect/retry, native driver or alternate store. |
| `src/server/creation-journal-postgresql-schema.ts` | Version-1 SQL/bootstrap manifest as exported data for the separately owned fixture bootstrap, not automatic runtime migration. TypeScript keeps the existing core build's asset behavior; no untracked SQL-copy build step. Contains schema/functions/invariants, not fixture fault triggers or synthetic assertions. |
| `tests/contract/creation-journal.test.ts` | All cases in §10; real disk cluster, restricted connections, independent processes and nonzero named assertions. |
| `tests/support/creation-journal-store.ts` | Private resource supervisor, conditional assertions, worker entry mode, phase coordination, fault-trigger installation while closed, restart/rebind and teardown. Spawn the compiled support file with the exact pinned Node executable; no separate application server. |
| `package.json`, `package-lock.json` | Later exact driver/type pins and fully reviewed npm-12 lock only. Preserve Node `24.22.3`, npm `12.2.2`, Board `0.57.0`, TypeScript `5.9.3` and existing wildcard contract coverage. |

These paths are **prospective**. Existing auth/config/policy, Board, routes, controllers and attachment files remain unchanged. No `commandBindingDigest` signature change: its request/decision/cancel domains remain untouched. A new caller, required source modification outside this footprint, or changed input domain requires renewed review before implementation, not a compatibility shim.

## 2. Artifact profile and approval holds

### 2.1 Identified artifacts, not installed artifacts

| Component | Frozen candidate identity |
| --- | --- |
| PostgreSQL source | Official [`postgresql-17.12.tar.bz2`](https://ftp.postgresql.org/pub/source/v17.12/postgresql-17.12.tar.bz2); published [SHA-256](https://ftp.postgresql.org/pub/source/v17.12/postgresql-17.12.tar.bz2.sha256) **`9cf136a703d8ee2f83465c43be4e9e8e7930c82b0bfba13be7e2537be769ac55`**. No system `postgres`, 17.7 prefix, 18.x comparison profile or floating image substitution. |
| Node | Official Linux x64 `node-v24.22.3-linux-x64.tar.xz`; published [SHA-256](https://nodejs.org/download/release/v24.22.3/SHASUMS256.txt) **`4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb`**. The executable actually used, including worker launches, must be tied to this artifact. |
| npm | Exactly `12.2.2`, as the committed manifest requires. The preparation report must identify its verified package/artifact and executable provenance; do not assume the Node archive bundles this npm version. That artifact proof is not present here. |
| Driver | [`pg@8.23.1`](https://registry.npmjs.org/pg/8.23.1), integrity **`sha512-aL96AHANtWjPLDOLqnhx+ngp9+UK7ETEU8VJrDCGvsSSi/mGLcWYsS6Herg7lmaBJe4uwrfqsa7gTEFaSizDoQ==`**. Ordinary JS `Client` only. |
| Driver types | [`@types/pg@8.23.1`](https://registry.npmjs.org/@types/pg/8.23.1), integrity **`sha512-fKVHpikPdg4GKks3JuLEhvwSyvwzF23hnabPy6DD8ljVbC7+6J5dQzdv4arV6jqq57djnMgs1HKBxX4P8aBI3A==`**. No substitution based merely on a compatible major. |
| Complete JS dependency graph | **Missing prerequisite.** Exact top-level pins do not freeze caret/wildcard transitives. Preparation must supply a complete npm-12 lock with resolved artifacts/integrities, optional/peer disposition, and confirmation that no native-driver path is selected. Existing repository dependencies must not drift as incidental resolution. |
| PostgreSQL prepared prefix | **Missing prerequisite.** Must identify actual compiler, linker, libc/loader, build utilities, linked libraries, generated configuration and every used binary. Version labels/source checksum alone do not identify a runnable prefix. |

The published digests above come from the proposal's source evidence, not a local download/hash. Recheck upstream/security suitability when preparation is explicitly authorized; a changed pin requires review, not a silent patch upgrade. The exact driver has no claimed LTS guarantee. A Node engine range or TypeScript compatibility declaration is not executed compatibility evidence.

### 2.2 One preparation shape

Choose a private **source-built prefix on Linux x86-64**, prepared separately from the focused gate. No apt/yum package install, Docker image, borrowed service, system cluster or fetch/build inside a test. The build uses the verified release source, an explicit already-approved toolchain, an owned non-system prefix, `make -j1 all` then `make -j1 install`; no `world`, contrib, docs build, extension install or root step.

Freeze this configure profile: `--without-icu --without-readline --without-zlib --with-blocksize=8 --with-wal-blocksize=8`, with the owned absolute `--prefix`. Do not enable LLVM/JIT, SSL, GSSAPI, LDAP, PAM, LZ4, Zstandard, NLS or optional procedural languages; standard PL/pgSQL is needed. Freeze `CC`, `CFLAGS`, `CPPFLAGS`, `LDFLAGS`, `PATH`, locale, build directory and the full emitted configure command/configuration. The proposed C compiler family is GCC 13, but **no exact compiler/build artifact is claimed available**. The preparation owner must supply exact package/build IDs and hashes for compiler, assembler/linker/binutils, libc/loader and headers, Make, Flex, Bison, Perl, shell, tar and bzip2, plus any resulting dynamic dependencies. The [PostgreSQL build documentation](https://www.postgresql.org/docs/17/install-make.html) is a recipe reference, not authority to follow its root/account-creation example.

The immutable preparation manifest must contain the preceding artifact IDs/digests, full lock digest, architecture/ABI, exact tool identities, configuration, and hashes of at least `postgres`, `initdb`, `pg_ctl`, `pg_config`, `pg_controldata`, `psql`, their required libraries and the catalog/support files loaded by that prefix. Identify the prefix by that manifest, not by PATH discovery. Capture `pg_config` output and actual server `server_version_num=170012`, `block_size=8192`, WAL block size and effective durability settings during the approved proof. No claim of bit-for-bit reproducible compilation follows merely from recording those inputs.

Preparation may populate a separately owned, read-only verified artifact cache for offline runs. The actual test neither downloads nor installs. Missing/corrupt artifacts, wrong runtime/lock, unknown library resolution or unavailable owner are fatal setup failures, not a skip or another engine.

### 2.3 Explicit gate order

These are plan-local gates, not ledger items or completed selectors.

1. **J.pg-preparation approval:** authorize a separate narrowly bounded preparation task only after its paper request identifies an existing permitted non-root UID/GID, canonical private disk parent and mount/device/ownership/ACL protections, artifact/toolchain/runtime inputs, proposed files, allowed commands/network, manifest/lock outputs and teardown. Account creation, privilege grants, installation and fetches each need explicit authority; none is authorized by D23 or this document. Deliver the completed manifest/lock proposal for review. **Currently held: exact build/toolchain, npm artifact, transitives and owner/disk availability are unestablished.** Inventory/planning is not provisioning.
2. **J.pg-mechanics approval:** only after review of the verified preparation profile **and this revised codec/schema/role contract**, separately authorize a disposable controlled proof, not application implementation. Demonstrate Unix-socket SCRAM, actual restricted-role scope, phase-expanded catalog and effective-HBA verification, bytea/binary64 correspondence, attainable upper-bound index entries and edge R→F, `VOLATILE` post-wait snapshots, the native W2→W1 wait witness, real deferred rejection of an actual COMMIT after successful function return with the public same-session completion fence in §7.4, the actual COMMIT-query ROLLBACK tag, postcommit application-ACK loss, same-disk restart and cleanup. A temporary probe establishes prerequisites only; it introduces no adapter/product route and does not replace the later contract file. Its permitted files/commands and cleanup need separate approval. Missing proof keeps implementation held; documentation does not establish artifact availability.
3. **Concrete-contract independent rereview:** review this revised contract, emitted SQL/codec/role manifest and preparation/mechanics evidence before code authorization. Resolve every discrepancy, including the explicitly new coupled size domain in §5.4. Failure of 6c or deferred-COMMIT classification is a stop/replan, never permission to weaken an oracle, use sleeps or restart W2.
4. **Explicit implementation authorization:** only then implement the footprint in §1 and run the focused gate in §12. Preparation/probe success neither authorizes live wiring nor passes `[J.creation-store]`.

No “fill these in during implementation” allowance: missing prerequisite artifacts or mechanics keep the implementation gate closed. The rest of this document is the proposed contract to evaluate, not a claim those holds have cleared.

## 3. Reproducible fixture ownership and bootstrap

### 3.1 Resource identity and filesystem

The trusted fixture supervisor must itself run as the approved non-root UID/GID. Reject UID 0 and an owner different from the preparation manifest; do not invoke sudo, create users or attach to an existing service. No user/production credentials are requested. Later synthetic local passwords are created only inside the approved fixture and destroyed at teardown.

Use explicit inputs `DESK_JSTORE_PG_MANIFEST` and `DESK_JSTORE_TEST_ROOT`: the former names the reviewed artifact manifest; the latter selects an approved **parent**, never an existing data directory to operate on or recursively delete. Validate absolute paths, actual owner/device/inode, ancestors and ACLs before use; no symlink traversal or untrusted writable parent. Allocate an exclusive random run directory with `umask 077`. Under it create separate data, socket, auth, log and export directories, all `0700`; inputs/secrets/logs/exports are `0600`. Refuse a socket pathname over 100 bytes, including `/.s.PGSQL.5432`. There is no abstract socket fallback.

Require the approved real local-disk backing and sync semantics recorded in preparation. No tmpfs, memory mode, network filesystem or unexamined container/overlay durability assumption. Reserve at least 1 GiB free headroom per prospective cluster, plus export headroom; before a two-root rebind require 3 GiB available on the approved parent. At most two retained cluster roots and one export root belong to a run. Cap the logical history at 256 attempts and 16 MiB of command/F input bytes; source, destination and export copies together may retain at most 48 MiB of those payloads. Track total data/WAL/log/export footprint across both roots; crossing a 1 GiB run-footprint failure threshold stops further work and invokes teardown, not a durability downgrade. This monitored threshold and WAL settings are not hard filesystem quotas. The fixture needs no pilot data, real sessions, Board receipts, filesystem attachments or secret-bearing input.

`0700`/`0600` do not isolate same-UID code or host root. The supervisor, cluster owner and NOLOGIN object owner are trusted and can forge fixture records. SQL grant tests prove a narrower database permission boundary, not isolation from repo agents/previews sharing the owner UID. Production OS/service-account isolation remains unproved.

### 3.2 Cluster lifecycle

Register teardown ownership before the first allocation. Use absolute, verified tools from the manifest. Run `initdb` only on the newly allocated empty data directory with UTF-8, C locale/libc provider, data checksums, explicit bootstrap username and a private password file; use SCRAM for generated local/host rules. Replace `pg_hba.conf` with the reviewed exact rules **before the first server start**. No `trust`, peer fallback, `.pgpass`, pg-service lookup, inherited `PG*` connection defaults or environment URL.

The private cluster owns database `j_creation`, schema `j_creation`, and its own control rows. Bootstrap connects explicitly to its own `postgres` database, creates the owner/roles and `j_creation`, then installs the versioned schema, scope guards, role mappings and grants while closed. The runtime never creates a database/schema/guard or migrates on absence. Bootstrap leaves a failed/partial resource closed and fails setup; no recovery by recreating it and calling the test successful.

Effective server settings are part of the profile:

| Setting | Value/invariant |
| --- | --- |
| Transport | `listen_addresses=''`, one private `unix_socket_directories`, `unix_socket_permissions=0700`, `port=5432` only as the private socket filename discriminator; no TCP listener or published port |
| Authentication | Explicit local SCRAM rows for the bootstrap database/login and enumerated fixture logins in `j_creation`; final local/IPv4/IPv6 reject rules; `password_encryption=scram-sha-256` |
| Durability | Logged permanent tables; `fsync=on`, `full_page_writes=on`, `synchronous_commit=on`; never unlogged/temp journal rows or `fsync=off` |
| Bounds | `max_connections=12`, `shared_buffers=32MB`, `work_mem=1MB`, `maintenance_work_mem=16MB`, `min_wal_size=32MB`, `max_wal_size=128MB` |
| Excluded machinery | `max_prepared_transactions=0`, `max_wal_senders=0`, `max_replication_slots=0`, `archive_mode=off`, `wal_level=minimal`, parallel query workers disabled, JIT off; no replication/failover/extensions |
| Deadlines | Connect 2 s; lock 2 s; statement and idle-in-transaction 5 s. One-second diagnostic/phase deadline, bounded 5 s start/stop waits, 10 s per-scenario watchdog. These are failure bounds, not settlement evidence. |
| Diagnostics | Private stderr log, never forwarded verbatim. `logging_collector=off`, `log_destination='stderr'`, `log_statement='none'`, `log_duration=off`, `log_min_duration_statement=-1`, `log_min_duration_sample=-1`, `log_statement_sample_rate=0`, `log_transaction_sample_rate=0`, `log_parameter_max_length=0`, `log_parameter_max_length_on_error=0`, `log_min_error_statement='panic'`, `log_error_verbosity='terse'`, `log_connections=off`, `log_disconnections=off`. Public diagnostics allow only phase, recorded PID/start identity, five-character SQLSTATE and fixed classification; never server message/detail/hint/context, SQL parameters, command or receipt. |

At most four fixture SQL clients **across all retained roots**: W1, W2, a reader and a diagnostic/control connection. Bootstrap/rebind replace clients rather than add a fifth. Independent scope cases are serial scenarios. During rebind, finish the source snapshot/export, close its clients and stop that source cluster before starting the destination; retain its disk closed. A second run owns another directory/cluster and never shares this database.

### 3.3 Closed attachment order and actors

1. **Supervisor, before starting or admitting runtime:** seal IPC/read admission and withhold runtime envelopes. Verify the approved UID/GID, canonical root/device/inodes, private socket path, exact prefix/runtime/lock manifest and required library resolution. For an existing root, verify its recorded cluster system identifier and data ownership using the matching tools; never adopt a discovered service. Write and verify bootstrap-only HBA before starting a retained cluster. Its persisted catalog may still be the last published state; leave it unchanged for step 2's preclosure comparison, not a fictitious already-retired catalog. No runtime envelopes are delivered during this ingress.
2. **Supervisor via `j_bootstrap` in the explicitly selected `j_creation` database:** first prove effective bootstrap-only HBA using §6.4's fresh-connection witnesses, with the recorded preclosure catalog unchanged, including any retained published roles, grants, mappings and admission. Then exclude and join old workers/backends. Only after their exclusion, compare the actual server settings/version, database owner/encoding, complete catalog and retained history to the fixed artifact **expanded with the independently recorded root/phase/generation inputs** in §6.4; require the complete recorded preclosure state, not the closed checkpoint. Only after that comparison, in one closure transaction set admission closed, remove login mappings and retire every previously issued runtime role to §6.4's exact powerless state: NOLOGIN, no password, no memberships/ownership or dynamic grants. Verify the exact closed state and effective closed HBA. Unknown/missing/extra/incompatible objects, roles or tuples keep attachment closed.
3. **Supervisor while closed:** reserve exactly one fresh fixture generation `g` for this attachment (canonical decimal 1–999999, strictly increasing across this run's retained roots, including failed allocations; never wrap/reuse). On a new root, its initial resource row and staging use that same planned allocation, not two allocations. Stage exactly four new NOLOGIN roles without passwords/grants/mappings, keeping the synthetic passwords and proposed §5.3 envelopes private. Same-disk restart retains resource/incarnation/epoch and rotates generation; distinct-root copy uses fresh resource/incarnation and increments the source epoch, as pinned in §6.4. No old login is repurposed.
4. **Supervisor publication:** in one metadata/role transaction set the staged roles' fresh SCRAM passwords, LOGIN flags and exact grants, install their four mappings and the planned resource/incarnation/epoch/generation/schema/protocol binding, then set `fixture-open`. HBA is still bootstrap-only. After acknowledged publication, independently verify the full published state; only then install/reload the open HBA and prove its effective state by §6.4's fresh-connection witnesses. Deliver envelopes to workers only after those proofs and scoped positives/negatives. Ambiguous publication remains HBA-closed until the precise staged-or-published resolution in §6.4; no replay or assumed success.
5. **Restricted function on every call:** independently bind `session_user` to its mapped scope and exact canonical envelope, then compare every resource/incarnation/epoch/generation/schema/protocol/fixed-manifest field to current metadata before protected output. Mutation admission is checked again after acquiring S. A new R additionally joins Cmd's OriginalBinding to that admitted current binding under S; history paths do not rewrite or refresh it. The supplied login name, copied digest or persisted open bit alone admits nothing.

Every closure follows this order: seal IPC/read admission; install and prove effective bootstrap-only HBA with the recorded preclosure catalog unchanged; exclude and join old workers/backends; compare the complete recorded preclosure state; then atomically close admission, remove mappings and retire roles in the single closure transaction, before any copy/maintenance. **Pretransaction new-login exclusion is via effective HBA, not a separate SQL role mutation:** no earlier NOLOGIN, password, membership or grant change. Neither HBA reload nor NOLOGIN fences existing sessions; their exclusion/join is a separate prerequisite to the transaction. §6.4 distinguishes this ingress/closing transition from the verified closed checkpoint. These are supervisor-enforced fixture exclusions, not production revocation-at-response or independent current G/A. A fresh envelope is local admission evidence only, not a recoverable bearer capability; original command admission bytes do not change on attachment.

## 4. SQL permissions and supported trust boundary

Here `g` is the fresh generation from §3.3. The runtime entries below describe the **published/open** catalog; only these four current-generation roles are admitted when HBA is open. Staged and retired roles have the strictly reduced privileges in §6.4. Templates expand to literal ASCII SQL names, such as `j_op_s1_g1`, not caller-chosen identifiers.

| Role | Exact privileges and database target |
| --- | --- |
| `j_owner` | NOLOGIN, NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOREPLICATION/NOBYPASSRLS; owner of database `j_creation`, its schema, tables and functions. No runtime membership. |
| `j_bootstrap` | The explicitly named initdb bootstrap LOGIN/SUPERUSER, supervisor-only. Connect to database `postgres` only to create `j_creation`; all schema installation, validation, maintenance, import and publication connect explicitly to `j_creation`. Never handed to workers. |
| `j_op_s1_g<g>`, `j_op_s2_g<g>` | LOGIN, NOINHERIT and the ordinary negative role attributes below; CONNECT on `j_creation`, USAGE on schema `j_creation`, EXECUTE on exactly `reserve_v1(bytea,bytea)`, `finalize_v1(bytea,bytea,bytea)` and `read_operation_v1(bytea,bytea,smallint,bytea)`. Each maps to exactly its S. |
| `j_read_s1_g<g>`, `j_read_s2_g<g>` | Same restricted role attributes, CONNECT/USAGE; EXECUTE only on `read_operation_v1(bytea,bytea,smallint,bytea)`. Each maps to exactly its S. |
| `j_diag` | Supervisor-only LOGIN with ordinary negative role attributes, CONNECT only to `j_creation`, and membership in `pg_read_all_stats` with inheritance but without ADMIN/SET option. Uses qualified `pg_catalog` diagnostics there; no journal-schema USAGE, journal-function EXECUTE, table access or worker credential sharing. |

All non-bootstrap logins are NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOREPLICATION/NOBYPASSRLS. Runtime roles have no memberships, grant options, TEMP, database/schema CREATE, table/sequence privileges, restore/erasure/metadata rights or parameter SET grants. `j_diag` has only the membership above, no owner membership. Neither scope nor permission is accepted from caller text.

Bootstrap revokes all PUBLIC privileges on `j_creation`, and PUBLIC CONNECT/TEMP/CREATE on `postgres`, `template0` and `template1`; it grants only the CONNECT entries above. Revoke PUBLIC privileges on schema `public` in `postgres` and `j_creation`, and on schema `j_creation`, all its tables, sequences and functions. `j_owner` owns no runtime-accessible sequence; scope IDs are explicit bootstrap integers. In the same installation transaction as object creation, set **global** `ALTER DEFAULT PRIVILEGES FOR ROLE j_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`, and globally revoke all PUBLIC table/sequence defaults; per-schema defaults must add no privileges. A per-schema REVOKE cannot cancel the global default PUBLIC function EXECUTE. Then grant only the exact API signatures above and verify existing-object ACLs separately. No runtime/helper wildcard grant. Superuser/owner implicit authority remains outside the tested runtime boundary.

HBA is an ordered literal **phase expansion**, not a changing schema digest. Closed, staged and published modes contain only the first two allow rows and the three final rejects. Open mode inserts `j_diag` and exactly the current-generation rows shown; no includes/`@` lists, regexp users, `+role`, `all` allow, host allow or peer/trust fallback. §6.4 separately proves the expected file and its effective activation; a file view or reload acknowledgment alone is insufficient:

```text
local postgres   j_bootstrap          scram-sha-256
local j_creation j_bootstrap          scram-sha-256
local j_creation j_diag               scram-sha-256
local j_creation j_op_s1_g<g>          scram-sha-256
local j_creation j_op_s2_g<g>          scram-sha-256
local j_creation j_read_s1_g<g>        scram-sha-256
local j_creation j_read_s2_g<g>        scram-sha-256
local all        all                 reject
host  all        all   0.0.0.0/0      reject
host  all        all   ::/0           reject
```

All functions have fixed `search_path=pg_catalog,j_creation,pg_temp`; every object/function/operator reference is schema-qualified. All permanent schema creation rights are withheld from runtime; TEMP is revoked. No dynamic SQL, caller-controlled identifier or caller search path is used inside a definer. The three API functions are `SECURITY DEFINER`, `PARALLEL UNSAFE`; mutations are PL/pgSQL **`VOLATILE`**, history is PL/pgSQL **`STABLE`**, select-only. Their owned helpers and exact signatures are in §6.3 and have no runtime EXECUTE. Scope comes from **`session_user`**, never `current_user`, which is `j_owner` inside a definer. See [session identity](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-INFO-SESSION) and [definer security](https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY).

The SQL API enforces scope, structure/correspondence, immutable transitions and uniqueness. It **does not authenticate the truth** of conditional actor/auth/receipt assertions. An operation credential holder can invent assertions, control its own transaction/user-settable settings or roll back. The supported adapter owns BEGIN/settings/COMMIT and keeps credentials private. This is not a protected production acceptance API or tamper-proof journal; mode bits do not isolate same-UID code or root.

Permission proof starts with successful operations through actual restricted connections, then tries cross-scope/wrong-envelope calls, every direct table read/write/truncate, arbitrary history enumeration, helper execution, metadata change, function replacement, owner/other-role and session-authorization switching, TEMP and search-path attacks. A separate reader succeeds at scoped history and is denied mutations. Bootstrap-only/closed and old-generation credentials are tested against their actual database/HBA targets. Catalog inspection or an all-denied fixture alone does not pass.

## 5. Canonical domains, frozen tuples and size limits

### 5.1 One creation-domain codec

The committed `command-policy.ts` uses version-tagged ordered tuples and `JSON.stringify`, not key-order-dependent object serialization. Preserve that convention. Creation adds its own version-1 tuple tags; it does **not** change the existing request/decision/cancel encoder or normalize their inputs. Encoding is fixed below, not a choice left to the implementer.

For creation tuples, encode each typed leaf explicitly, then encode the ordered tuple with compact `JSON.stringify` and UTF-8 into `bytea`. All leaf payloads are ASCII hex/decimal; no application identity/text is coerced through PostgreSQL `text`, JSON numbers or timestamps. There are no JSON objects, arbitrary numeric leaves, `undefined`, omitted slots, defaults or unknown tuple variants. SQL decodes the ASCII envelope as arrays and validates fixed arity/tags; raw snapshots remain `bytea`.

| Leaf | Exact representation and admitted domain |
| --- | --- |
| `I(x)` identity | `["i", hex(UTF16LE-code-units(x))]`; lowercase hex, nonempty JS string, at most 256 code units. Preserve NUL, case, whitespace, composed/decomposed forms and lone surrogate code units exactly. This broad identity representation never validates a malformed reviewed text field. |
| `T(x)` reviewed text | `["t", hex(UTF16LE-code-units(x))]`; at most 65,536 code units, possibly empty where the fixed field permits it, **well-formed Unicode**. Preserve newlines, NUL and all whitespace; no trim/normalization/replacement. Validate surrogate pairing in SQL over code units as well as `isWellFormed()` in the adapter; do not decode NUL-containing content through SQL text. |
| `Q(x)` sequence | `["q", x]`; ASCII `0` or `[1-9][0-9]*`, at most 128 digits. Never parse as JS `number` or SQL `int8`; values above `2^53` and `2^63` remain exact. |
| `H(x)` supplied time | `["f", hex(binary64-big-endian(x))]`, exactly 16 lowercase hex digits and a finite value. Retain negative zero distinctly as stored evidence. Never use `Date`, SQL timestamp, JSON numeric round-trip or a new clock reading. |
| `B(x)` wire bytes | `["b", lowercaseHex(x)]`; at most 262,144 original bytes. Exact conditional wire bytes, not attachment/file bytes and not a new provider serializer. |
| Digest | `["sha256", 64-lowercase-hex]` when an original source assertion requires one; equality aid only, never the sole retained command or uniqueness key. |

For window validation, `observedAt < validUntil` must hold numerically and both values must be finite; no comparison with current time occurs. SQL validates binary64 exponent bits and compares finite encodings in numerical order (invert all bits for negatives; flip the sign bit for nonnegatives; treat both zero encodings as numerically equal). Stored bytes still distinguish `-0` from `+0`. This fixed eight-byte comparison avoids numeric/timestamp conversion; exact behavior is an explicit controlled-proof obligation, not presumed from the notation. Invalid/noncanonical hex, bad arity, surplus fields, unpaired text surrogates, leading-zero sequences and unsupported tags reject before any write.

The SQL codec re-encodes only the validated fixed arrays/tags and permitted ASCII leaf alphabets into the same compact JSON bytes and compares them to the supplied canonical bytes. It must not rely on JSONB equality alone, which would accept alternate serialization. It also derives/checks every indexed key from the decoded command/result tuples. A caller cannot submit unrelated key and payload blobs. No general JSON normalization utility or exported trust constructor is needed; the codec accepts only the fixed creation grammar.

### 5.2 Stable keys and provider identities

In the following notation a tuple is nested as an array, not concatenated serialized text. `E(tuple)` means the canonical bytea encoding above.

- `S_tuple = ["board-desk-creation-scope/1", I(tenant), I(installation)]`; `S = E(S_tuple)`.
- `C_tuple = ["board-desk-creation-command-key/1", S_tuple, "creation", kind, I(originalSubmissionId)]`; `C = E(C_tuple)`. `kind` is exactly `new-task` or `import-root-conversion`.
- `R = (C, "reserve")`, `F = (C, "finalize")`; physical op codes 1 and 2 respectively. There is no separately minted R/F UUID.
- Provider identity `P = [I(namespace), I(id), lifetime]`, with `lifetime = ["non-reused"]` or `["incarnation", I(canonicalLifetimeId)]`. Contract/evidence references proving that choice are **outside the key**; another reference to the same non-reused object must not open a slot.
- `O_tuple = ["board-desk-creation-object-key/1", S_tuple, P(backend), "task", P(space), P(task)]`; `O = E(O_tuple)`.
- Principal `Prc = [I(namespace), I(id)]`; human subject `Sub = [I(issuer), I(subject)]`. They are not interchangeable.

No actor, route, profile, reader, original receipt reference, deployment, journal resource/incarnation or epoch is appended to C or O. S is the stable logical tenant/installation, never a host/store identity. An actual different S or kind is a distinct command domain. Changing a current route or store is not.

The lifetime variants assert a conditional canonical contract, not invented Board SDK fields. Canonical alias resolution is an input premise; a URL/profile/path cannot substitute. Unresolved alias, unspecified lifetime, reused ID without established incarnation or contradictory namespace assertions refuses attribution. Root and thread retain their actual namespaces, not a presumed equality with task ID or a hosted `thr_` ID.

### 5.3 Full command and finalization input

The command is exactly the following nine-element array; numbered subtuples are nested arrays, never flattened or serialized strings:

```text
Cmd = ["board-desk-creation-command/1", C_tuple,
       Actor, Source, Writer, Destination, Correlation, Payload, Admission]
Actor = [Sub, I(sessionRef), "desk"]
Source = [P(backend), I(sourceRegistration), I(deployment), I(environment)]
Writer = [Prc(writer), I(profile), I(writerHandle), Prc(expectedCreationOwner)]
Destination = [P(space), Target]
Target = ["new-root"]
       | ["import-root", P(root), Q(version), Q(revision), T(originalRootContent), Digest]
Correlation = ["client-id", I(namespace), I(value)]
            | ["original-operation", I(namespace), I(value)]
Payload = [B(canonicalWireBytes), T(body), privacy]
Admission = [I(evidenceRef), I(trustedIssuer), I(audience), I(policyRef),
             Q(policyRevision), Link, I(sourceRevisionRef), Q(sourceRevision),
             I(writerCapabilityRef), OriginalBinding, Windows]
Link = ["not-applicable"]
     | ["applicable", I(linkId), Q(linkRevision), Sub, Prc]
OriginalBinding = [I(resource), I(incarnation), Q(epoch), "1", "1"]
Windows = [sessionWindow, policyWindow, sourceWindow, writerWindow, linkWindow]
```

Each window is `[H(observedAt),H(validUntil)]`; only the link window is `["not-applicable"]`, iff Link is not applicable. An applicable link's Sub/Prc must equal Actor's Sub and Writer's writer. `new-task` requires `new-root`/`client-id`; `import-root-conversion` requires `import-root`/`original-operation`. The latter asserts original-call evidence, **not conversion idempotency**. `privacy` is exactly `"public"` or `"private"`, conditional assertions rather than a Board API. Body and original-root content may be empty well-formed text; wire bytes may be empty. Every I, including references/namespaces, is nonempty. No other empty string, omitted/null slot, empty-array variant or default is admitted. SessionRef is historical non-bearer correlation, not durable login continuity.

All Cmd bytes compare on C/R reuse, including actor/session, original admission/windows and full payload. Existing create/convert consumers have not been migrated or claimed representable. This new local grammar/domain requires review before any integration; no existing request/decision/cancel encoding changes.

**Original fixture binding:** for a genuinely new R, `Admission.OriginalBinding` must equal `[Env.resource, Env.incarnation, Env.epoch, Env.schemaVersion, Env.protocolVersion]` and the corresponding admitted `resource` columns, byte for byte. Make this join **under S after the post-wait admission check and after establishing that C/R is absent**, before either insertion; otherwise raise fixed `28000` without protected output or writes. No unrelated, source-root or stale binding is admitted for a new R. Generation/login/manifest are current envelope checks, not extra OriginalBinding fields. This is fixture-coordinate correspondence, not fresh actor/config/clock authority.

Existing R/F comparison precedes that new-R-only rule: exact historical reuse/read and finalization of a reservation made before rebind preserve the old Cmd/OriginalBinding under a freshly admitted Env. Closed import validates those original bytes and invariants but does not demand that historical bindings equal destination metadata. Changed Cmd at an existing C is input-conflict, not renewed admission. Pair an otherwise-valid **new C with stale/wrong OriginalBinding** refusal through adapter and raw SQL with exact old R/F recovery/reuse and reserved-before-rebind finalization under fresh Env; a new C with the current binding is the matched positive.

F's complete, ordered grammar is:

```text
Call = ["board-desk-creation-call/1", Cmd]
Result = ["board-desk-creation-result-association/1",
          P(backend), P(space), P(task), P(root), P(thread), Prc(creationOwner), Contracts]
Contracts = [L_backend, L_space, L_task, L_root, L_thread,
             BackendSpace, SpaceTask, TaskRootThread, TaskOwner]
L_k = ["lifetime", k, P(k), I(contractRef)]  (k in the fixed order above)
BackendSpace = ["backend-space", P(backend), P(space), I(contractRef)]
SpaceTask = ["space-task", P(backend), P(space), P(task), I(contractRef)]
TaskRootThread = ["task-root-thread", P(backend), P(space), P(task),
                  P(root), P(thread), I(contractRef)]
TaskOwner = ["task-owner", P(backend), P(space), P(task), Prc(creationOwner), I(contractRef)]
Assertion = ["board-desk-creation-original-result/1", I(assertionRef), Call, Result]
Receipt = ["board-desk-creation-original-receipt/1",
           I(receiptNamespace), I(receiptRef), Call, Result]
F_input = ["board-desk-creation-finalize/1", C_tuple, Assertion, Receipt]
```

`k` is the literal `"backend"`, `"space"`, `"task"`, `"root"` or `"thread"`. Every P includes its explicit lifetime variant; no default lifetime, URL/profile alias or derived root/thread. Each lifetime claim repeats exactly the corresponding Result P; each association claim repeats exactly its listed Result coordinates. References are nonempty I leaves bound to those typed claims, not an unordered bag of labels. The assertion/receipt have separately retained Result/Contracts tuples.

SQL must make these **independent joins**, not just compare the two supplied facts:

1. Fetch the immutable reserved Cmd. Require the separate finalize command argument to equal it byte for byte. Independently construct `["board-desk-creation-call/1", stored Cmd]` and compare the *entire* Call of Assertion and of Receipt to that value. Each nested C and outer F C must equal the stored C. Matching each other is insufficient.
2. Independently for **each** Result, require backend equal stored Source backend, space equal stored Destination space, creationOwner equal stored Writer expectedCreationOwner, and, for conversion, root equal the stored imported P(root). Derive O from these checked backend/space/task and stored S, not from a supplied unrelated key.
3. Validate all typed lifetime/association claims inside each Result against that Result. Then compare the complete `(backend,space,task,root,thread,creationOwner)` association of Receipt with the independently frozen Assertion. For a new task there is no additional task→root/thread derivation. Both decoded O values must agree.
4. Reference equality is explicit: every reference **inside Call/Cmd** must equal the stored original reference. AssertionRef and receipt namespace/ref are independent evidence identifiers and need not equal each other. Corresponding Result contractRef values may differ between the two facts, but their typed targets/lifetimes/associations must agree. All references remain full immutable F bytes on reuse; changing any later is input-conflict. Different evidence references never change O or open another attribution slot.

These are private conditional assertions, **not acquired or authenticated here**. Freeze the original Result in fixture input independently of the candidate Receipt; changing both to agree is not proof that the receipt was checked. Also test otherwise-valid pairs that agree with one another but both change the reserved call, backend/space destination or expected owner: SQL must reject with no F, binding or stop. The observer's current route/profile/read time/login stays outside F and cannot refresh original admission or substitute an actor.

The local access envelope and expected-read inputs are also fixed:

```text
Env = ["board-desk-creation-access/1", S_tuple, I(resource), I(incarnation),
       Q(epoch), Q(generation), "1", "1", Digest(schemaManifest), I(sqlLogin)]
ExpectedR = ["board-desk-creation-expected-reserve/1", Cmd]
ExpectedF = ["board-desk-creation-expected-finalize/1", Cmd, F_input]
Key = ["board-desk-creation-operation-key/1", C_tuple, "reserve" | "finalize"]
```

Generation has the additional §3.3 bound. SqlLogin is the exact generated SQL role name, not a caller-selected subject. Digest(schemaManifest) denotes only the fixed artifact M defined in §6.4, stored as a raw 32-byte column and represented by the §5.1 Digest leaf; expanded phase state and installed-catalog verification are separate obligations. Expected inputs must derive the requested C/op. ExpectedF follows the same structural/self-link checks and later stored-command joins as F in §7.2's ordered table; it is not a new admission/window. Result/response arrays are frozen in §7.3.

### 5.4 Coupled lossless size envelope

These are **new, explicitly proposed local limits requiring approval**, not claims about existing consumer coverage. Raising only a transport limit later is a contract change.

| Encoded item | Limit enforced by adapter and restricted SQL |
| --- | --- |
| S | 768 bytes |
| C; O, each separately | 1,024 bytes |
| Env | 4,096 bytes |
| Cmd | 1,048,576 bytes |
| Each Result including Contracts | 131,072 bytes; all I/P/Prc leaves also bounded |
| Result task P, including its lifetime | **128 encoded bytes**, in both facts and repeated claims |
| F_input | **3,145,728 bytes**, retaining both complete Call/Result facts losslessly |
| ExpectedR; ExpectedF | 1,048,640; 4,194,368 bytes, respectively |
| SQL/adapter response frame | 8,388,608 bytes |
| Other leaves | §5.1 limits, including wire 262,144 original bytes, each text 65,536 code units, each I 256 code units and Q 128 digits |

Reserve must check **both** coupled inequalities, in addition to every leaf/aggregate bound:

- Finalization payload budget: `2 × |Cmd| + 2 × 131072 + 8192 <= 3145728`. The 8,192-byte framing allowance covers outer C (≤1,024), three additional reference I leaves (≤3×1,032), both Call/Result wrappers and fixed tags/punctuation. At maximum Cmd the left side is 2,367,488. F independently checks its actual length and all inner limits; no reference/result field is unbounded.
- Object-key budget: `47 + |S| + |P(backend)| + |P(space)| + 128 <= 1024`, using the **stored** source/destination. Here 47 is the exact O tag/`"task"`/array framing cost. Thus every admitted result task P under its 128-byte local bound fits O; a reserve cannot consume all object-key room before a task is known. Long task identities outside this synthetic result domain require a different reviewed contract, not truncation or hashing.

Both checks occur **at R**, including raw restricted SQL R. An admitted command has a representable success or conflict F for every structurally matching result within the declared result domain. This is not a promise that a future provider will return an identity in that domain. The duplicated full command is intentional lossless evidence; the larger F ceiling replaces the impossible one-MiB combined F ceiling. Max-wire commands are not reserve-only. Import root/body/wire maxima need not fit *simultaneously*; exceeding aggregate Cmd rejects before creating R.

One I of n code units encodes to `8+4n` bytes; a non-reused P to `34+4(nsUnits+idUnits)`; an incarnation P to `44+4(nsUnits+idUnits+incarnationUnits)`. Hence a P is at most 3,116 bytes before stricter key/task limits, and every declared Result fits its conservative 131,072-byte allowance. Result/F/response ceilings are allocation bounds, not assertions that every ceiling length is attainable under the inner grammar. Never pad a canonical tuple to manufacture a claimed boundary.

Key columns use bytea equality and PLAIN storage; large snapshots use logged TOAST. A unique B-tree entry contains one C or O plus an eight-byte scope ID and, for an operation result, a two-byte op. No combined C/O index, payload INCLUDE, digest-only uniqueness or hash fallback. With 8 KiB pages the actual maximal entries must still pass mechanics/contract proof; TOAST and [general field-size limits](https://www.postgresql.org/docs/17/limits.html) do not establish index admissibility.

### 5.5 Canonical and attainable boundary vectors

These are literal/constructive specification vectors, **not executed results**. Byte lengths are lengths of compact ASCII JSON; `i_n` denotes I of n `"a"` code units. Use a deterministic high-entropy code-unit sequence of the same length as well for noncompressible fixture variants; do not rely on TOAST/index compression.

| Vector | Required encoding or length |
| --- | --- |
| Identity `"A"`, `"a"`, NUL, lone high surrogate | `["i","4100"]`, `["i","6100"]`, `["i","0000"]`, `["i","00d8"]`: all valid and distinct |
| Reviewed non-BMP text; unpaired surrogate | U+1F600 → `["t","3dd800de"]`; `["t","00d8"]` invalid, even though the corresponding I is valid |
| Composition | U+00E9 → `["t","e900"]`; U+0065 U+0301 → `["t","65000103"]`: valid, unequal |
| Empty leaves | `["t",""]` and `["b",""]` valid in their stated fields; `["i",""]` invalid |
| Sequence | `["q","9007199254740993"]` and `["q","9223372036854775808"]` exact; `["q","01"]`, numeric leaves and exponent notation invalid |
| Time | +0 `["f","0000000000000000"]`; −0 `["f","8000000000000000"]`; +1 `["f","3ff0000000000000"]`; −1 `["f","bff0000000000000"]`; smallest positive subnormal `["f","0000000000000001"]` |
| Window order | −1→−0 and −0→positive subnormal valid; −0→+0 and +0→−0 invalid (`<`, not `<=`). Max finite `7fefffffffffffff` is finite; infinity `7ff0000000000000` and NaN `7ff8000000000000` invalid. Negative subnormal uses `8000000000000001`. |
| Canonical serialization | Uppercase hex, extra whitespace, escaped tag letters, surplus slots, omitted slots and JSONB-equal alternate bytes reject; no whitespace/key normalization |
| S | `|S|=49+4(tenantUnits+installationUnits)`: `i_178/i_1` gives largest attainable ≤768, **765**; `i_179/i_1` gives first over, **769** |
| C, new-task | `|C|=69+|S|+4(submissionUnits)`: S=765 and `i_47` gives **1022**; `i_48` gives **1026** |
| C, import-root-conversion | `|C|=83+|S|+4(submissionUnits)`: S=765 and `i_44` gives **1024**; `i_45` gives **1028** |
| O | With S=765 and minimal non-reused backend/space (42 bytes each), O=896+taskP. Task incarnation identity-unit sum 21 gives P=128, O=**1024**. Non-reused task sum 23 gives P=126, O=1022; sum 24 gives P=130, O=**1026**, the first attainable O over 1024 and already a task-domain refusal. |
| Reserve-only coupled-O refusal | S=`i_175/i_1` has **753** bytes; minimal incarnation backend has **56**, minimal non-reused space **42**. `47+753+56+42+128=1026`: reject at R although S, minimal new-task C=**826**, every P/leaf and aggregate Cmd independently fit. No returned task or over-bound O is needed to trigger this refusal. |

Construct the admitted aggregate edge as a conversion with minimal valid identity/reference/window fields, S/C and backend/space satisfying the object budget, and initially empty wire/body/root text. Let its encoded length be h; choose the root-version Q from `"1"`, `"10"`, `"100"`, `"1000"` so h is divisible by four. Set wire to 262,144 bytes, body to 65,536 `"a"` code units, and root content to `(262144-h)/4` `"a"` code units. For this minimal template `0<h<262144`, so root content is within its limit and Cmd is **exactly 1,048,576 bytes**. Changing the otherwise-minimal source-revision Q from `"1"` to `"10"` makes the first attainable over-bound Cmd **1,048,577**. The original root digest remains a fixed-length supplied assertion, not a length-changing serializer.

Mechanics/case 4 must reserve that edge through the real driver and restricted SQL, finalize it with separately frozen matching Assertion/Receipt and bounded maximal references, acknowledge real COMMIT, and recover exact bytes independently. Also cover maximal task-P/attainable C/O entries, both lifetime variants, all individual leaf edges and first attainable over-bound keys/command. Raw SQL must reject the same malformed/over-bound values without rows, not merely rely on JS validation. Repeat the raw SQL/adapter parity check for Env, F, ExpectedR/F and response decoding. No invented “exactly 768-byte S” test or SQL-limit exception counts as graceful domain rejection.

The reserve-only coupled-O vector isolates the **budget**, unlike the O=1,026 vector whose task P is already oversized. Require adapter preflight refusal and a separate raw restricted `reserve_v1` refusal before any attempt/R, with unchanged independent durable inventory. Keep S=765 with 42-byte non-reused backend/space and the 128-byte task allowance (`47+765+42+42+128=1024`) as the positive; it must finalize/read back at O=1,024. All other input fields, including current OriginalBinding, are valid in both fixtures.

## 6. Concrete version-1 record schema

### 6.1 Physical columns and keys

All objects are owned by `j_owner` in `j_creation`; all tables are permanent/logged. The following is the physical manifest, not optional implementation choices. `NN` means `NOT NULL`; unspecified nullability means nullable; defaults exist only where explicitly listed. There are no generated IDs, identity columns, sequences, payload indexes or cascades. All FK actions are `ON UPDATE NO ACTION ON DELETE NO ACTION`. Every bytea column is PLAIN except `attempt.command_bytes`, `operation_result.input_bytes` and `login_scope.envelope_bytes`, which are EXTENDED. Constraint names use `<table>_<purpose>` from the labels below; primary keys are `<table>_pk`, and otherwise unlabeled inline checks are `<table>_<column>_check`. PK/UNIQUE indexes use the constraint name, btree, ascending/default null order, and the corresponding qualified `pg_catalog.bool_ops`, `name_ops`, `int8_ops`, `int2_ops` or `bytea_ops`, with no expression, predicate or INCLUDE column.

| Table | Exact columns, checks and keys |
| --- | --- |
| `resource` | `singleton boolean NN PRIMARY KEY CHECK(singleton)`; `schema_version smallint NN CHECK(=1)`; `protocol_version smallint NN CHECK(=1)`; `manifest_sha256 bytea NN CHECK(octet_length=32)`; `resource_id bytea NN`, `incarnation bytea NN` (each canonical E(I), ≤1,032 bytes); `epoch bytea NN` (E(Q), ≤136); `generation bytea NN` (E(Q), §3.3 range); `admission smallint NN CHECK(IN (0,1))` (closed/open). Exactly one row is required for attachment; the singleton key alone is not an existence proof. |
| `scope_guard` | `scope_id bigint NN PRIMARY KEY CHECK(>0)`; `scope_key bytea NN`; `scope_key_unique UNIQUE(scope_key)`; `scope_key_bound CHECK(octet_length BETWEEN 1 AND 768)`. Scope key is canonical S. IDs are explicit maintenance values, not identities in C/O. |
| `login_scope` | `login_name name NN PRIMARY KEY`; `scope_id bigint NN`; `access_mode smallint NN CHECK(IN (1,2))` (operation+read/read-only); `envelope_bytes bytea NN CHECK(octet_length BETWEEN 1 AND 4096)`; `scope_fk(scope_id) REFERENCES scope_guard(scope_id) NOT DEFERRABLE`. Envelope must encode this exact login/scope and resource tuple. Maintenance-only. |
| `attempt` | `scope_id bigint NN`; `c_key bytea NN`; `command_bytes bytea NN CHECK(octet_length BETWEEN 1 AND 1048576)`; `disposition smallint NN CHECK(IN (0,1,2))` (reserved/attributed/conflicted); `object_key bytea`; `PRIMARY KEY(scope_id,c_key)`; immediate `scope_fk` to guard; `state_shape CHECK((disposition=0 AND object_key IS NULL) OR (disposition IN (1,2) AND object_key IS NOT NULL))`. |
| `operation_result` | `scope_id bigint NN`; `c_key bytea NN`; `op smallint NN CHECK(IN (1,2))`; `outcome smallint NN CHECK(IN (0,1,2))`; `input_bytes bytea`; `object_key bytea`; `PRIMARY KEY(scope_id,c_key,op)`; deferred `attempt_fk(scope_id,c_key) REFERENCES attempt(scope_id,c_key)`. `result_shape` is `(op=1 AND outcome=0 AND input_bytes IS NULL AND object_key IS NULL) OR (op=2 AND outcome IN (1,2) AND input_bytes IS NOT NULL AND octet_length(input_bytes) BETWEEN 1 AND 3145728 AND object_key IS NOT NULL)`. R references command_bytes; it does not duplicate them. |
| `binding` | `scope_id bigint NN`; `c_key bytea NN`; `final_op smallint NN DEFAULT 2 CHECK(=2)`; `object_key bytea NN`; `PRIMARY KEY(scope_id,c_key)`; `object_unique UNIQUE(scope_id,object_key)`; deferred `attempt_fk(scope_id,c_key)` to attempt; deferred **`final_fk(scope_id,c_key,final_op) REFERENCES operation_result(scope_id,c_key,op)`**. Final tuple validation additionally requires that op-2 outcome be attributed and its O match. |
| `command_stop` | `scope_id bigint NN`; `c_key bytea NN`; `final_op smallint NN DEFAULT 2 CHECK(=2)`; `object_key bytea NN`; `winning_c_key bytea NN`; `reason smallint NN DEFAULT 1 CHECK(=1)` (`object-already-attributed`); `PRIMARY KEY(scope_id,c_key)`; `different_winner CHECK(c_key<>winning_c_key)`; deferred `attempt_fk(scope_id,c_key) REFERENCES attempt(scope_id,c_key)`; deferred **`final_fk(scope_id,c_key,final_op) REFERENCES operation_result(scope_id,c_key,op)`**; deferred `winner_fk(scope_id,winning_c_key) REFERENCES binding(scope_id,c_key)`; deferred `object_fk(scope_id,object_key) REFERENCES binding(scope_id,object_key)`. The two winner FKs must identify the **same** binding, checked by the final validator. |

Every c_key, winning_c_key and nonnull object_key has its own named `<column>_bound CHECK(octet_length BETWEEN 1 AND 1024)`. Every `deferred` FK above is **DEFERRABLE INITIALLY DEFERRED**; PK/UNIQUE and scope/login FKs are NOT DEFERRABLE. This permits binding-before-F and a closed import's staging order without weakening committed integrity. There is no FK to an unspecified operation or to op 1 from binding/stop. No index combines C and O.

All canonical leaf/tuple checks, indexed-key derivations and the R size budget are mandatory server validations, not just CHECK length predicates. API and trigger validation must derive S/C/O from snapshots and compare relational columns. Login/resource validation must decode exactly the §5.3 envelope. Do not rely on a caller-supplied digest, duplicated key or JS validation. A malformed maintenance import is rejected too.

### 6.2 Transition and deferred tuple manifest

Install these triggers on each named table, enabled for normal and replica-role execution (`ENABLE ALWAYS`); runtime cannot alter them:

- `attempt_immutable`: BEFORE INSERT/UPDATE/DELETE, FOR EACH ROW, `immutable_v1()`. Insert must be reserved with no object. On UPDATE immutable scope/C/command must remain byte-identical; the only change permitted is reserved→attributed or reserved→conflicted with nonnull O. DELETE, no-op/terminal updates and all other transitions reject. A closed import inserts reserved shells first, then performs at most that one terminal transition after importing facts; no bypass mode.
- `operation_result_immutable`, `binding_immutable`, `command_stop_immutable`: BEFORE INSERT/UPDATE/DELETE, FOR EACH ROW, the same function. INSERT validates local grammar/key correspondence; every UPDATE/DELETE rejects, including no-op updates.
- `<table>_no_truncate` on those four history tables: BEFORE TRUNCATE, FOR EACH STATEMENT, `deny_truncate_v1()`, always raises a fixed error.
- `<table>_tuple_final` on those four tables: AFTER INSERT/UPDATE/DELETE, FOR EACH ROW, CONSTRAINT TRIGGER **DEFERRABLE INITIALLY DEFERRED**, `tuple_final_v1()`. For every OLD/NEW `(scope_id,C)`, and every OLD/NEW stop's winner C, re-read final stored rows. Also validate every current stop that names an affected C as winner. Never validate only the trigger event's obsolete NEW disposition. Bulk imports use these same triggers.

`validate_attempt_v1` enforces the whole final tuple:

1. Reserved: one immutable R with outcome 0, no F/binding/stop/object.
2. Attributed: R plus exactly one op-2 success with identical O, exactly one same-C/O binding, no stop.
3. Conflicted: R plus exactly one op-2 conflict with identical O, exactly one same-C/O stop, no loser binding; stop's winner C≠loser C has an intact attributed attempt/R/F/binding at that same O and S.
4. No orphan operation, binding or stop; no F without R. Both F Call projections, every typed Result claim and both independent joins to the stored command satisfy §5.3. Raw full input bytes are canonical and unchanged. Historical OriginalBinding is grammar-validated, not required to equal current metadata; that equality is exclusively the new runtime R insertion gate, never an import/history rewrite.

Before publication/import acceptance, `validate_store_v1` scans **all** scopes/attempts/results/bindings/stops and metadata: validates every final tuple, rejects orphan rows even if an attempt is absent, validates scope/command/object derivations and checks resource/mapping grammar. The supervisor separately compares the complete row inventory under §9.3. Deferred checks are not a replacement for either scan/comparison. All normal mutations hold S through outer commit; maintenance imports run closed/drained, with no bypass writer. Owner/superuser can still drop/forge objects; this is not nonrepudiation.

### 6.3 Exact function manifest

No overload, variadic/default argument, implicit API cast or additional executable helper is part of version 1. All use PL/pgSQL, fixed §4 search_path, `PARALLEL UNSAFE`, and explicit null rejection (not silent STRICT/null return). The three API functions **and the three trigger functions** are SECURITY DEFINER, owned by `j_owner`; the other helpers are SECURITY INVOKER. Every non-API function has EXECUTE only for owner/bootstrap, never PUBLIC/runtime/diagnostic. Trigger firing is engine-mediated, not a grant to call the helper. In particular, deferred validation at outer COMMIT must retain definer authority after the API's definer frame has returned; it must not try to read protected tables as the restricted COMMIT caller.

| Qualified function in `j_creation` | Return; volatility; job |
| --- | --- |
| `reserve_v1(envelope bytea, command bytea)` | `bytea`; VOLATILE; §7.2, canonical SQL mutation frame |
| `finalize_v1(envelope bytea, command bytea, finalization_input bytea)` | `bytea`; VOLATILE; §7.2, canonical SQL mutation frame |
| `read_operation_v1(envelope bytea, c_key bytea, op smallint, expected_input bytea)` | `bytea`; STABLE; op exactly 1/2, read-only canonical observation |
| `decode_v1(value bytea, grammar smallint)` | `jsonb`; IMMUTABLE; parse fixed arrays, validate all lexical/leaf/aggregate/canonical rules, including lossless binary64 order and R budget where applicable |
| `encode_v1(value jsonb, grammar smallint)` | `bytea`; IMMUTABLE; encode only the specified grammar; byte-match original during decode, never JSONB equality alone |
| `link_finalization_v1(command bytea, finalization_input bytea)` | `bytea`; IMMUTABLE; independently check both facts against command and one another as specified, return derived O |
| `admit_v1(envelope bytea, method smallint)` | `bigint`; STABLE; method 1=reserve/2=finalize/3=read; session_user, mode, scope/resource/open checks, return mapped scope_id or fixed denial/unavailable error before protected data |
| `validate_attempt_v1(scope_id bigint, c_key bytea)` | `void`; STABLE; complete final tuple and referenced winner validation |
| `validate_store_v1()` | `void`; STABLE; complete closed-store validation above, maintenance only |
| `immutable_v1()`; `deny_truncate_v1()`; `tuple_final_v1()` | Each `trigger`; VOLATILE, SECURITY DEFINER; precisely the events/checks in §6.2, with fixed search_path and no runtime EXECUTE |

Codec grammar selectors are closed: 1 Env, 2 Cmd, 3 F_input, 4 ExpectedR, 5 ExpectedF, 6 S, 7 C, 8 O, 9 I, 10 Q, 11 R_result, 12 F_result, 13 SQL mutation frame, 14 observation, 15 invocation frame (§7.3). No object/general-purpose JSON variant. Re-encoding validates the selector's fixed grammar, not arbitrary strings. Definer errors use fixed messages and codes: `22023` invalid input, `28000` denied, `55000` unavailable/inconsistent state, `23514` invariant violation. Unexpected server errors are errors, not manufactured conflict results; public output omits their raw messages.

### 6.4 Fixed artifact and exact phase-expanded installation

**Fixed identity M.** `resource.manifest_sha256` and Env's Digest(schemaManifest) are SHA-256 of the same reviewed, version-tagged **compact UTF-8 JSON manifest bytes**, with fixed ordered fields/arrays and literal SQL bodies; no whitespace normalization or installation-generated OIDs enter those bytes. M contains the complete §§6.1–6.3 schema/function/trigger definitions, fixed schema/database owners, static role attributes/memberships and ACL/default-ACL rules, fixed server settings, and the exact parameterized role/grant/mapping/HBA/phase-expansion rules below. Include all columns/order/type/nullability/storage/defaults/checks, index keys/opclasses/uniqueness, FK actions/deferrability, trigger enable states and function bodies/arguments/return/volatility/security/parallel/search_path. Generated SQL and these canonical artifact bytes require review before mechanics; **neither an emitted artifact nor its hash exists as evidence here**.

M contains **templates and rules**, not their run-specific values: no root/socket/config paths, system identifier, resource/incarnation/epoch/generation values, generated role names, passwords/SCRAM verifiers, history/mapping rows or temporary fault-overlay instances. Those are not unchecked exclusions. The artifact/toolchain manifest in §2 is a separate preparation identity, not this schema hash. Catalog comparison resolves OIDs to qualified object identities and compares complete normalized definitions, not installation-specific numbers.

**Independent expansion inputs.** Before any phase transition the supervisor freezes its expected record from: (a) M and the approved preparation profile, including the exact PostgreSQL-17.12/initdb built-in role/catalog baseline; (b) owned canonical data/socket/HBA/config paths, device/inodes and cluster system identifier; (c) the allocated or last acknowledged resource/incarnation/epoch, next generation and exhaustive issued-generation inventory, including failed staging; (d) the exact S1/S2 scope IDs/keys, role→scope/mode assignments and private generated verifier values; (e) the authoritative complete history inventory or expected transition; and (f) any separately approved fault overlay's exact definitions, target scope/C/op and installation/removal phase. Do not derive expected values from whichever `resource` row, role pattern or HBA file happens to be present. Secret/verifier comparison stays private; no secrets enter M, Env or public diagnostics. An unrecorded input, generation or overlay prevents attachment.

**Identity transitions are fixed:**

| Event | Retained | Changed |
| --- | --- | --- |
| Initial empty fixture | Fixed M/schema/protocol; approved ownership/profile | Allocate new root/system/resource/incarnation, epoch `"1"` and first unused generation |
| Same-directory clean or crash restart | Exact root/device/inodes, system identifier, resource ID, incarnation, epoch, M/schema/protocol and committed history | Fresh process/backend identities, strictly fresh generation, runtime role names/passwords/envelopes; no epoch/incarnation bump |
| Distinct-root closed copy | M/schema/protocol, all stable scope IDs/S/C/O and complete history bytes, including old OriginalBinding | Independently allocated root/system/resource/incarnation, each distinct from source; epoch is source epoch plus one by canonical arbitrary-precision decimal addition; next unused generation and fresh runtime credentials |

Reject epoch overflow beyond Q's 128 digits or generation exhaustion; never wrap, truncate or reset. Source metadata stays closed at its recorded tuple and source roles stay retired. Destination history does not inherit source role objects or mappings. A same-disk restart of that destination subsequently retains its new tuple. Neither resource nor generation changes C/O.

**Exact dynamic inventory.** Accept only built-in roles from the pinned baseline, the three static fixture roles, the four roles for the planned/current generation when the phase permits them, and the exact previously issued role names for **that root** in the supervisor's inventory. A retired name matching `*_g<g>` is not sufficient. Every retired role is NOLOGIN/NOINHERIT with §4's negative attributes, password NULL, no memberships in either direction, owned objects, per-role settings, default ACLs, parameter grants, database/schema/function/table/sequence grants or `login_scope` row, and no HBA allow. It retains no effective journal access through PUBLIC or another role. Built-in pg_catalog PUBLIC facilities remain the fixed baseline, not additional journal rights. Staged roles have this same powerless shape. `j_diag` stays supervisor-only LOGIN with its fixed §4 grants and root-local password in every phase; closed HBA, not a role/password change, excludes its new connections. Only current published/open roles receive exactly the §4 dynamic grants, with no grant options. Unknown/extra roles, grants, overloads, constraints or settings refuse attachment.

| Verified checkpoint | Resource/history and runtime catalog | Expected HBA / remaining gate |
| --- | --- | --- |
| **Closed** | Admission 0; no mappings; all issued runtime roles retired; complete retained/imported history validated | Bootstrap-only; effective closed witness; no old backend/worker |
| **Staged** | Admission 0; empty mappings; closed roles plus precisely four fresh powerless roles. Same-root metadata retains the last tuple; a new root has its allocated tuple. Candidate publication inputs are frozen separately. Complete import must pass §9.3 before leaving staging. | Bootstrap-only; no worker envelopes or runtime connections |
| **Published** | One acknowledged transaction installs the planned tuple with admission 1, four exact LOGIN/verifier/grant/mapping/envelope entries; all other issued roles remain retired; history unchanged by publication | Still bootstrap-only; independent full published-state comparison, then HBA activation proof |
| **Open** | Published catalog/tuple exactly unchanged; current g only | Exact expanded open allowlist **proved effective**, scoped positives/negatives passed; only now release worker envelopes |

An import transaction's intermediate reserved shells/deferred tuples are not an attachable checkpoint. At closed/staged/published/open compare actual definitions, owners, complete ACLs/default ACLs, roles/mappings/resource, all effective §3.2 settings (including expanded paths), required validated/enabled constraints/triggers and the appropriate complete history inventory/invariants. Repeat on source, destination and every restart. `resource.manifest_sha256 = SHA-256(M)` is an additional equality check, never the comparison's authority. Fault overlays are exact separately inventoried temporary additions; install/remove only closed, then compare the base plus that one overlay, or the base alone after removal.

**Ingress and uncertain publication.** A retained root initially may have the last open/published tuple and role grants with bootstrap-only HBA. Compare that complete recorded catalog before closing/retiring it; do not exempt dynamic differences or call it the verified closed checkpoint. On a lost publication acknowledgment keep bootstrap-only HBA and withhold envelopes, exclude/join the publishing backend and independently read the committed catalog/history. Accept for diagnosis only either the complete prepublication staged state or the complete planned published state, never a mixture. The former means publication did not install: retire/discard that staged generation and fail that attempt. The latter may be recorded as independently recovered publication only after all published-state checks, then follow the normal HBA/open gate without replaying publication. Unknown identity, partial state, incomplete history or an unresolved publisher keeps the resource closed and fails the proof.

**Expected file is not effective HBA.** Check the owned file's exact expanded bytes/path/inode and `SHOW hba_file`; compare every ordered `pg_hba_file_rules` field with the expansion, including zero error rows and no includes/options/extra rules. That view documents the **current file, not the last loaded rules** ([PostgreSQL 17](https://www.postgresql.org/docs/17/view-pg-hba-file-rules.html)). `pg_reload_conf()` success or `pg_conf_load_time()` alone is not proof of a successful HBA load.

The supervisor is the sole config writer, freezes the verified bytes throughout start/reload and witnesses, and records the exact start/reload association. PostgreSQL [loads HBA at startup or SIGHUP](https://www.postgresql.org/docs/17/auth-pg-hba-conf.html). For closed activation require a fresh bootstrap connection on the recorded socket/database and an HBA-class rejection of a fresh `j_diag` connection with its independently verified LOGIN/CONNECT attributes and correct unchanged secret; do this **before** retiring runtime roles so NOLOGIN cannot stand in for HBA closure. For open activation, starting from that proved closed baseline, require a fresh successful `j_diag` SCRAM connection without any intervening role/password/grant change: the closed rules cannot admit it. Then serially prove all four current-generation login/database pairs and their scoped read permissions, plus wrong-database, earlier-generation and cross-scope denials, using supervisor-held envelopes before worker delivery. Reuse the four-client budget; close each probe.

These witnesses, the frozen exact file and the reviewed server's whole-file load behavior together establish the effective phase in this **trusted fixture**; they are not a SQL introspection claim about arbitrary loaded rules. Connection failures from wrong secrets, NOLOGIN, missing CONNECT or transport do not count as HBA rejection. A signalled reload, parsed file, all-denied fixture or elapsed delay alone never opens admission. If mechanics cannot establish the load/identity association or either distinguishing connection witness, retain HBA-closed admission and stop/replan, rather than treating the current-file view as effective state.

No mutable receipt status, TTL, negative-result table or task-list index. Original R stays `reserved` after F: it records the reservation operation, not current attempt disposition.

## 7. Transaction, read and result grammar

### 7.1 Supported connection and transaction path

Use a dedicated `pg.Client` per worker with explicit socket path, database, login/password, port, `ssl:false`, application name, UTF-8 and connection/statement/lock/idle timeouts. Sanitize inherited connection and native-driver environment; no connection string, service/password file, unspecified host/database or implicit user. Query by parameterized fixed SQL with explicit casts and per-client/per-query bytea handling; do not mutate global pg parsers. Domain sequences/times are already encoded bytes, not pg default JSON/date conversions. Core methods are public `connect`, `query`, `end` and error handling; no dependency on private queues/socket fields or transaction-status internals. The [Client documentation](https://node-postgres.com/apis/client) describes ambient defaults; the exact package behavior remains a controlled-proof prerequisite.

One actual invocation owns one transaction and one connection. No pipelining, pool handoff, automatic mutation retry, transparent reconnect or second execution after timeout. Begin **READ COMMITTED**, set/check local durability/timeouts, call exactly one bounded mutation, validate its entire SQL frame, then issue COMMIT on that same connection. A missing/malformed frame forbids COMMIT and takes the rollback/error path. The function response is a **proposal**, not a committed result. Only actual COMMIT-query completion with `result.command === "COMMIT"` acknowledges this transaction; `"ROLLBACK"` is not success. Keep the exact BEGIN/setup/mutation/COMMIT/error/rollback association needed by §7.4. Its one bounded, read-only completion fence after the recognized deferred COMMIT error is not another mutation or a retry; no private pg queues/socket fields or inferred transaction status are used.

Within each mutation function:

1. Resolve the mapped S and its pre-existing guard; missing guard/mapping refuses. Do not create an authority on demand.
2. Execute a **separate** `SELECT … FOR UPDATE` on that guard row. Do not combine guard acquisition with command/object predicates or carry a pre-wait absence/result decision forward.
3. After acquisition, execute separate internal queries to recheck current local resource/envelope/mapping and validate/read R/attempt/F in §7.2's order. Only a genuinely absent new R checks OriginalBinding against admitted current metadata. Historical paths compare the stored original bytes instead. Read a candidate object binding only after the finalization joins and existing-F decision permit a new F. No pre-wait predicate or proposed binding is reused.
4. Perform the bounded transition below, with the guard held through outer COMMIT/ROLLBACK.

A PL/pgSQL `VOLATILE` function obtains a fresh snapshot for each internal query; a STABLE function or one combined pre-wait query would not implement this design. This follows [PostgreSQL 17 volatility semantics](https://www.postgresql.org/docs/17/xfunc-volatility.html) but still requires case 6c on the actual function. Coarse S serialization is intentional; no narrower-lock optimization is in this cut. Nothing here samples a current clock or makes original auth/config/source predicates atomic with commit.

### 7.2 Bounded mutations

All three API paths use the following **first-match validation/decision order**. For mutations, stored-state steps occur only after S acquisition and the separate post-wait admission query; for reads they occur in the one admitted statement snapshot. A fixed error has no partial observation frame.

1. Validate Env's canonical grammar/method, then admit `session_user`, mode, scope and current envelope/resource. Malformed Env raises `22023`; a known admission failure raises `28000`; missing/corrupt fixture metadata raises `55000`. No protected lookup precedes admission. Adapter-only structural preflight can reject before connecting, but supplies no SQL observation.
2. Validate all candidate bytes, leaf/aggregate/coupled budgets and key/op correspondence. For F/ExpectedF, outer C, separately supplied Cmd C and each nested Call's C must agree; each nested Cmd is well-formed; each Result's typed claims must match that Result; the two Results' full association/lifetimes must agree. These are **structural/self-link** checks and raise `22023` even if R is absent or stored input would differ. Equality of full nested Calls to the stored Cmd and Result backend/space/owner/conversion-root joins are the later stored-link step below, not a hidden prelookup predicate.
3. Verify any visible stored tuple is consistent. Partial/orphan/broken state raises `55000`/fixed invariant error without details; never reinterpret it as absent or compare candidate bytes against corrupt history.
4. Apply the ordered table below; only its final transition rows may write.

| Path and first applicable state after steps 1–3 | Mutation decision / comparison | Expected-read behavior |
| --- | --- | --- |
| R: C/attempt/R absent | Join new Cmd OriginalBinding to admitted current metadata under S; mismatch raises `28000`. Match inserts attempt+R, `inserted-reservation` / exact. | Not-recorded / unknown / absent-at-observation; no new-admission binding check |
| R: present, candidate Cmd differs in any byte | Input-conflict; existing R is committed-redacted | Same redacted conflict, visibility withheld |
| R: present, Cmd exact, including after F | Reused / exact immutable R; no current-OriginalBinding comparison | Full immutable R, exact; coherent attempt visibility may already be terminal |
| F: R/attempt absent | Missing-reservation / not-recorded, no write; cannot perform a stored-command join | Not-recorded / unknown / absent-at-observation |
| F: R present, separately supplied/expected Cmd differs from stored Cmd | Input-conflict **before stored-link/F-byte comparison**; redacted F if F exists, otherwise unknown | Same input-conflict and withheld visibility **even when F is absent but R differs**; never disclose R instead |
| F: Cmd exact, either full Call differs from the independently built stored Call, or either Result fails a stored backend/space/expected-owner/conversion-root join | Fixed `22023`, no F/binding/stop, whether or not F already exists | Fixed `22023`, no presence or snapshot detail |
| F: Cmd and all stored links valid; F present but full F_input differs | Input-conflict / committed-redacted; do not revisit O or rewrite a frozen F | Same redacted conflict with withheld visibility |
| F: Cmd and links valid; F present and byte-exact | Reused / exact full success or conflict F | Full original F, exact and coherent terminal visibility |
| F: Cmd and links valid; F absent, consistent reserved tuple | Consult O under S and perform one of the two transitions below | Not-recorded / unknown / reserved; no candidate-O lookup or write |

Thus malformed/self-inconsistent changed F is an invalid-input error, well-formed but wrong stored linkage is an invalid-input error after Cmd equality, and a well-formed, correctly linked **changed frozen F** is redacted input-conflict. Structural errors precede absence; absence precedes joins requiring stored Cmd; Cmd mismatch precedes those joins; joins precede frozen-F equality. Neither matching facts about a different original call nor an echoed C passes. Cases must exercise these combined-fault precedences through mutations and expected reads, not let check order select an oracle.

- A reserved C with free O inserts binding, sets attempt attributed/O and inserts successful F **all or none**.
- A different reserved C with O already bound preserves the winner, sets only the loser to conflict/O, inserts conflict F and command stop, and creates no loser binding, **all or none**.
- An attributed C cannot bind another O; a conflicted C never acquires a binding. No validation/input-conflict/missing-R branch writes or creates a committed object conflict.
- An unexpected unique/constraint error is an execution error, **not** the specified conflict result. Never manufacture success/stop, continue an aborted transaction, or use `ON CONFLICT DO UPDATE`; classify rollback/unknown only by §7.4's evidence.

### 7.3 Coherent exact-key read

`read_operation_v1(envelope, C, op, expectedOriginalInput)` is read-only. The top-level statement runs in a read-only transaction; the STABLE select-only definer reads its mapping/resource, attempt, R/F, binding and stop in the **same statement snapshot**, following §7.2's validation precedence. It never takes the incompatible writer guard. No stitched reads, cache, replica, schema init, mutation reconciliation or hidden retry. Invalid C/op/expected-input correspondence rejects before lookup. A complete validated read frame is evidence of that statement's committed snapshot even if subsequent read-only transaction cleanup fails; loss/error before the complete frame is unavailable, not an empty snapshot.

The whole envelope is admitted at that snapshot or denied before counts/existence/details. Wrong/missing/unknown/closed bindings or inconsistent tuples never return successful empty history. Closure/rebind excludes/drains existing readers before publication; this is not a production revocation-at-response fence.

The canonical result grammar is below. Tags and discriminants are literal strings, nested values use §5; no optional slots, nulls, booleans or arbitrary error objects:

```text
R_result = ["board-desk-creation-reserve-result/1", C_tuple, Cmd, "reserved"]
F_result = ["board-desk-creation-finalize-result/1", C_tuple, Cmd, F_input, F_outcome]
F_outcome = ["attributed", O_tuple]
          | ["attribution-conflict", O_tuple, winning_C_tuple, "object-already-attributed"]
Comparison = ["exact"] | ["input-conflict"] | ["not-recorded"] | ["not-compared"]
Keyed = ["committed", R_result | F_result] | ["committed-redacted"] | ["unknown"]
Visibility = ["absent-at-observation"] | ["reserved"]
           | ["attributed", O_tuple]
           | ["attribution-conflict", O_tuple, winning_C_tuple]
           | ["withheld"] | ["not-observed"]
Observation = ["board-desk-creation-observation/1", Key, ["observed", Env],
               Comparison, Keyed, Visibility]
            | ["board-desk-creation-observation/1", ["denied"]]
            | ["board-desk-creation-observation/1", ["unavailable"]]
SQL_mutation = ["board-desk-creation-sql-mutation/1", Key, Decision,
                Comparison, PriorKeyed, Proposed]
Decision = ["inserted-reservation"] | ["inserted-attribution"] | ["inserted-stop"]
         | ["reused"] | ["input-conflict"] | ["missing-reservation"]
Proposed = ["none"] | ["new", R_result | F_result]
Invocation = ["board-desk-creation-invocation/1", Key | ["unkeyed"],
              Submission, Transaction, Effect, Observation]
Submission = ["not-submitted"] | ["submitted"] | ["may-have-submitted"]
Transaction = ["not-started"] | ["commit-acknowledged"] | ["rolled-back"]
            | ["terminal-rejection"] | ["unknown"]
Effect = ["new-result"] | ["history-only"] | ["no-write"] | ["unknown"]
```

The following is the **complete allowed SQL frame relation**; any other combination, wrong Key/op/result kind or noncanonical/oversized frame is a protocol error. `PriorKeyed` refers only to committed history read under S, never this transaction's inserted rows.

| Decision | Comparison | PriorKeyed | Proposed |
| --- | --- | --- | --- |
| Inserted-reservation | exact | unknown | new matching R_result |
| Inserted-attribution / inserted-stop | exact | unknown | new matching F_result with attributed / attribution-conflict respectively |
| Reused | exact | committed, full byte-exact result for the requested op | none |
| Input-conflict | input-conflict | committed-redacted iff that **requested** R/F result exists, otherwise unknown | none |
| Missing-reservation (F only) | not-recorded | unknown | none |

Invalid/denied/unavailable SQL calls emit fixed errors, not incomplete frames. Validation must finish before any field is retained as evidence; no partial decoding or unrelated earlier query supplies PriorKeyed. SQL's exact comparison on an insert binds its proposal to the candidate, not to a durable result.

**Invocation Observation selection, in order:** a complete validated SQL frame is retained across subsequent COMMIT/rollback/fence errors and maps below; otherwise use denied only for an identified admission/authentication/permission refusal at its recorded phase, and unavailable for structural validation, bad frame, statement/invariant error, timeout, transport or lost association. A known fixed `28000` at admission/new-R binding, or an identified connection/EXECUTE permission refusal, is denial; an unexplained error code is not. There is no implicit readback to replace missing evidence. A denied/unavailable Observation has no Key, Env, comparison, keyed presence or visibility slots.

| Retained SQL frame / transaction outcome | Observed Comparison / Keyed / Visibility |
| --- | --- |
| Insert, actual acknowledged COMMIT | exact / committed Proposed / not-observed |
| Insert, any other outcome (rollback, terminal rejection or unknown) | not-compared / unknown / not-observed; never promote Proposed |
| Reused, any transaction outcome | exact / committed PriorKeyed / not-observed |
| Input-conflict, any transaction outcome | input-conflict / the same redacted-or-unknown PriorKeyed / **withheld** |
| Missing-reservation, any transaction outcome | not-recorded / unknown / not-observed |

An observed mutation frame uses the admitted caller Key/Env at its original function observation, not a claim of current permission at return. **Withheld overrides not-observed on every mismatch**, even if COMMIT is unknown or rolls back. Every other mutation-derived observation has not-observed visibility; staged or committed Proposed does not supply a coherent postcommit attempt snapshot.

**Read Observation selection:** no complete valid frame yields denied/unavailable by the same rule. After admission, validation/inconsistent-state errors take precedence over disclosure; then input-conflict always gives caller Key/Env, committed-redacted iff the exact requested result exists (unknown otherwise), and withheld. For remaining valid inputs:

| Coherent snapshot, after §7.2 comparisons/joins | Comparison / Keyed / Visibility |
| --- | --- |
| Attempt/R absent | not-recorded / unknown / absent-at-observation |
| R requested, exact Cmd and R present | exact / full committed R / reserved or the actual coherent attributed/conflict visibility |
| F requested, R/Cmd exact and joined candidate valid, F absent | not-recorded / unknown / reserved |
| F requested, Cmd/F exact and F present | exact / full committed F / the corresponding coherent terminal visibility |

No other stored-state combination is valid. In particular, R after F still returns R's original `reserved` operation result, not an updated R; an F read with differing Cmd never returns R payload or reserved visibility. Reads never use not-observed/not-compared, never invent F, and never infer settled noncommit.

**Mismatch disclosure is deliberately minimal:** no original actor/session, command, field-level diff, O, winner C, receipt, stop or original result bytes. Full history requires an exact original-input lookup. Structural invalidity has no presence frame. No generic Boolean `success`, `authorized`, `notSent` or `creatorVerified`. An Invocation uses Key only if the caller's complete structural input supplied a valid derived key, otherwise unkeyed; its outer key is not database evidence. Local preflight has denied/unavailable Observation, never empty history. SQL error detail remains private/redacted per §3.2.

### 7.4 Invocation, durable result and visibility are separate

The following three tables compose the **exhaustive Invocation mapping**, including failed setup and incomplete observations. They classify this one invocation, never every execution of its key.

**Submission boundary:** not-submitted means proven no handoff of the **mutation query** to `client.query`, even if connect/BEGIN/setup ran. Submitted means the recorded mutation `client.query(...)` handoff occurred; it is deliberately conservative about whether bytes reached the server. May-have-submitted means that exact handoff boundary was lost/ambiguous. A retained valid function frame proves submitted. BEGIN/setup handoff alone never means mutation submission, and a local throw after entering the mutation-query call is not retroactively proved non-submission.

| Exact retained transaction evidence (first applicable rule) | Transaction |
| --- | --- |
| No BEGIN handoff; mutation never handed off (preflight/connect failure included) | not-started |
| BEGIN/setup or mutation path ended before any possible COMMIT handoff; completed same-session cleanup `ROLLBACK` result | rolled-back |
| The associated actual COMMIT query completes with `result.command === "COMMIT"` | commit-acknowledged |
| The associated actual COMMIT query completes with `result.command === "ROLLBACK"` | rolled-back; not commit acknowledgment |
| Known deferred COMMIT fault **and the complete same-session fence below** | terminal-rejection |
| Everything else: BEGIN/setup failure after possible BEGIN without completed cleanup, unresolved precommit/statement failure, timeout/transport/phase loss, missing/wrong tag, unknown COMMIT or failed fence | unknown |

Cleanup ROLLBACK after **possible COMMIT dispatch** is not the pre-COMMIT rollback rule: it cannot decide whether COMMIT already succeeded. A successful fence after an unclassified/lost COMMIT also cannot decide that. A known deferred-error rejection without the fence remains unknown. Read-only lookup is not a mutation Invocation.

| Submission / transaction / validated SQL decision (first applicable rule) | Effect |
| --- | --- |
| Not-submitted, including BEGIN/setup failure with transaction unknown | no-write |
| Any submission, transaction rolled-back or terminal-rejection | no-write; retained historical observations still follow §7.3 |
| Submitted, commit-acknowledged, insert | new-result |
| Submitted, commit-acknowledged **or unknown**, reused | history-only; this known branch staged no DML |
| Submitted, commit-acknowledged **or unknown**, input-conflict/missing-reservation | no-write; this known branch staged no DML |
| All remaining submitted/may-have-submitted cases, including insert with unknown COMMIT or no validated SQL frame | unknown |

Not-started with submitted/may-have-submitted, a retained frame with may-have-submitted, or new-result without an insert plus actual COMMIT acknowledgment are forbidden combinations. The supported adapter never issues COMMIT without a validated frame. If a damaged observation retains the real associated COMMIT acknowledgment but loses the frame, transaction may still be commit-acknowledged while effect is unknown and Observation unavailable; this is a proof failure, not fabricated success. For statement/validation failures before any complete frame, even acknowledged rollback supplies no snapshot: Observation stays denied/unavailable. For errors after a valid frame, §7.3 preserves only the prior committed evidence or redacted mismatch/no-R observation, never a rolled-back proposal.

**Public same-session deferred-COMMIT completion witness.** A rejected Promise with `code="23514"` and `constraint="j_fixture_commit_abort"` is necessary for this named fault but **insufficient**. Use only documented [`Client.query`](https://node-postgres.com/apis/client#clientquery) Promise results/errors and [`Result.command`/rows](https://node-postgres.com/apis/result); do not inspect `client.connection`, sockets, queues, protocol events, private transaction status or driver source internals.

1. Bind the dedicated live client to its recorded backend PID/start identity and invocation. The real function has returned a fully valid insert proposal, constraints remain deferred, and no other query is pending. Dispatch exactly one plain `client.query("COMMIT")`, retaining that particular Promise's outcome. Require its recognized fault's server code/constraint identity, no COMMIT tag, no transport/error/end event or timeout that loses association, and the verified exact deferred overlay from §9.3.
2. Only **after that specific rejection**, without intervening ROLLBACK, BEGIN, reconnect, retry or other query, issue one bounded parameterized `client.query` on the **same Client**:

   ```sql
   SELECT pg_catalog.pg_backend_pid() AS pid,
          a.backend_start::pg_catalog.text AS started,
          $1::pg_catalog.text AS witness
   FROM pg_catalog.pg_stat_activity AS a
   WHERE a.pid = pg_catalog.pg_backend_pid()
   ```

   The parameter is a private fresh nonsensitive per-invocation fence token, not an operation ID or provider input. Require the fulfilled Promise's `command === "SELECT"`, exactly one row, the exact token and the same PID/start text captured before BEGIN; no Date coercion. No row/result is synthesized. Restricted access to this own-backend observation must itself pass mechanics.
3. Successful execution/completion of this later serial query witnesses that the backend finished the preceding failed COMMIT cycle and can execute the next command. PostgreSQL documents the [error/completion and subsequent-query ordering](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-SIMPLE-QUERY). **Only together** with the query-bound known deferred rejection and verified phase/overlay does that establish terminal-rejection/no-write for this transaction. The SELECT alone, an arbitrary `23514`, a later `25P02`, idle status, lock release or later cleanup ROLLBACK is not such evidence.

This public fence is the proposed supported observation, **not an executed or version-pinned proof**. Current public documentation does not by itself establish exact `pg@8.23.1` error association/fence behavior. Mechanics must demonstrate it on the verified package/server with all three inserts, plus actual COMMIT `ROLLBACK`-tag behavior. If the supported API cannot retain that association, produce the same-session completion result or expose the necessary query-bound error fields, leave transaction/effect unknown for the new proposal and stop/replan the completion oracle before implementation; never reach into private internals, weaken case 7 or upgrade error rejection alone to terminality.

**No durable keyed negative oracle is shipped.** No lookup produces not-submitted or settled-noncommit. One invocation's completed rejection/rollback cannot exclude all executions of the original key. §9.1's sealed/drained cohort is private live proof only; transaction IDs, `pg_xact_status`, lock release, cancellation or restart are not all-executions settlement authorities.

Unknown R/F closes dependent activity. Reconcile only with the read function under the original key and full original input. No new submission/operation ID, replay, send, creator grant, stop clearance or refreshed window. Recovered R after actor removal permits no fresh send; recovered F is conditional history, not current access.

## 8. Private deterministic harness and actual wait proof

W1 and W2 are **independent Node processes** using their own real `pg.Client` connections to the same cluster. Record actual `pg_backend_pid()` and backend start identity, bind them to each one-shot invocation and keep those sessions alive. The reader and diagnostic client are separate connections. IPC coordinates phases only; it holds no substitute journal and supplies no lock/commit evidence by itself.

The private support layer may wrap the real Client to stop **before dispatching the actual COMMIT**, after the real SQL function has returned, or observe completion of that actual COMMIT before application-result delivery. It must forward real SQL/results/errors unchanged, cannot synthesize rows/commit tags, and cannot reconnect/retry. No branch in the installed SQL API accepts a fault flag. A lost parent result does not cancel/kill the original worker unless that scenario explicitly tests termination. Publication fault points use supervisor-installed private SQL triggers while closed; they raise real errors after the named DML, not a fake driver rejection. Remove the trigger while closed before its matched positive.

### 8.1 Case 6c: same invocation must actually wait

Run three separate scenarios: changed same-C reserve, exact same-C reserve reuse, and distinct reserved C finalizing W1's O. In each:

1. W1 invokes the real bounded operation, obtains the S guard and stages the winning change. Its private precommit barrier is reached only after the real function returns. W1 holds the guard and transaction; no other statements/lock-taking jobs run on W1 during the witness interval.
2. Submit W2's **one real operation invocation** on the same S. No `NOWAIT`, failed-acquisition/retry, second call or application mutex. Its backend executes the actual function's guard SELECT.
3. Before releasing W1, the diagnostic connection must observe **W1's PID in `pg_blocking_pids(W2)`**, with the same live backend identities and W2 active in the operation query with `wait_event_type='Lock'`. Corroborate the ungranted request via `pg_locks`; the waiter can be waiting on the holder's transaction ID, not necessarily a visible tuple lock. The known sessions have no other work, so the observed blocker relation is causally attached to this guard path. Observe through separate autocommit diagnostic statements, not a stale statistics snapshot.
4. A bounded diagnostic loop may yield between queries, but **only the actual blocker observation releases W1**. One-second witness expiry, unexpected blocker/session exit or a lock timeout fails the scenario. Elapsed time, pending promise, IPC “started”, pre-BEGIN marker or scheduler activity is never sufficient.
5. W1 then actually commits. The **same W2 invocation** acquires the guard and executes the separate post-acquisition queries inside the VOLATILE function. It must see W1's committed record state before deciding its result.
6. Assert the result that depends on that newly committed state: changed reserve is no-write input conflict; exact reuse returns the immutable original R without another attempt/result; distinct C's F commits its own conflict/result/stop and no binding. Independent coherent readback must preserve the winner and both uniqueness directions. A uniqueness exception does not pass the third scenario.

[Native waiter/blocker documentation](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-INFO-SESSION) and [pg_locks](https://www.postgresql.org/docs/17/view-pg-locks.html) identify the proposed observation boundary. The diagnostic permission and precise function snapshot behavior are still J.pg-mechanics obligations. An unreliable witness leaves 6c and implementation held; do not change engines or weaken the case.

### 8.2 Case 5: original still can commit

For R and F separately (F success **and** F object-conflict variants), pause the original after all real predicates/DML and before COMMIT. Abandon its application caller outcome while retaining the worker's independent control channel. Another client must read the last committed snapshot:

- R: absent attempt/R; keyed operation unknown.
- Successful F: original reservation/R still visible, no binding/F; F unknown.
- Conflict F: losing attempt still reserved with no stop/F; winner unchanged; F unknown.

This MVCC read is deliberately non-locking so the observable absence/incomplete counterexample is exercised. If an exceptional bounded read fails, its result is unavailable/unknown, **not** noncommit; that does not waive the required ordinary absent/incomplete scenario. Release the **original** worker to perform real COMMIT and recover the exact original result through read-only lookup, without another mutation or ID. No provisional SQL result is a creator grant.

## 9. Failure, lost ACK, restart and closed rebind

### 9.1 Case 6a: non-submission and terminal coverage

Contrast three separately named observations:

1. Fail structural validation or a closed local admission envelope **before any mutation is queued/dispatched**, with the private cohort showing no earlier execution of that key. Invocation is not submitted. A connection error after possible dispatch is not this case.
2. One real operation transaction is rejected/rolled back, its ROLLBACK completes, and the fixture seals its submission boundary, inventories every registered/queued/active invocation of that key, joins/drains them and excludes reconnect/retry. Only with every actual execution terminal and no delayed copy can the live fixture conclude **cohort-settled noncommit**. Do not expose that volatile inventory as durable authority. A raw driver error or successful rollback of one transaction alone cannot supply it.
3. Register and submit an identical W2 copy **before uncertainty**, witness W2 waiting on W1, then actually roll W1 back. W2 acquires the guard and pauses precommit after its own real DML. An independent read sees absence/incomplete while W2 can still commit. The first rollback therefore leaves the keyed operation unknown. Release this already-submitted W2 and recover its positive commit. Do not submit a recovery mutation to manufacture the counterexample's resolution.

A fixture cohort is sealed before classification and accounts for its IPC queues as well as SQL dispatch. No omitted worker, future callback or automatic retry is allowed. If coverage, terminal outcome or exclusion is uncertain, the result remains unknown. Destroying/restarting the supervisor loses this narrow proof; an absent row afterward does not recreate it. Recent transaction status may diagnose one execution but is not a durable mapping from R/F to all executions.

### 9.2 Case 6b: durable COMMIT, then lost application ACK

Run R, successful F and conflict F separately. Let the actual adapter COMMIT complete under the effective durability settings; verify its COMMIT result in the worker's private control channel. **Only after that real commit**, drop/withhold the parent-facing application result or terminate the worker before that result is delivered. This is lost application ACK outside the real commit, not a mocked COMMIT, a precommit crash or an assertion of a particular wire-packet loss location.

An independent reader recovers the exact original result and associated state. A fresh application process, with no old clients/caches/closures, must recover it too. No reseeding, mutation reconciliation or second submission. Positive readback remains the oracle even if the parent did not observe the commit phase. A test that cannot establish its intended postcommit phase fails the phase proof; it does not relabel the uncertain execution committed.

Then exercise both actual server lifecycles on the **same retained data directory**:

- **Clean restart:** close/drain/join applications, stop the recorded cluster with the matching `pg_ctl -m fast -w`, observe exit, restart that data directory and create fresh application workers. Retain R/successful F/conflict F and original subjects, windows, receipts, keys and stops.
- **Immediate shutdown/crash recovery:** run **three separate staged cases: R, successful F, conflict F**. Each retains known earlier committed R/success/conflict lost-ACK outcomes, then pauses the named new real invocation after its SQL return and before COMMIT dispatch. Use `pg_ctl -m immediate -w` on the owned cluster, join old applications, observe recorded postmaster/backend exits, restart the same directory/system identifier and observe actual crash recovery. Independently verify every earlier committed outcome survives and no staged-only attempt/R, binding/success-F or conflict-F/stop survives; a staged F leaves its earlier reservation and winner intact. Record SQL-return/COMMIT/ACK phase boundaries and recovery evidence. Missing keyed state remains unknown after cohort loss, **not** durable noncommit.

Fresh connections to a continuously running server are only application restart. Re-running initdb, recreating/reseeding a database, copying only selected expected rows or merely disconnecting a client is not database restart. The immediate case proves only this process-crash envelope, not power failure, backup/failover safety or underlying storage honesty. PostgreSQL's [WAL/synchronous_commit contract](https://www.postgresql.org/docs/17/runtime-config-wal.html#GUC-SYNCHRONOUS-COMMIT) is not a measured power-loss test.

On server reattachment follow §§3.3/6.4 in full: bootstrap-only effective HBA before runtime, observed old-client/backend exclusion, exact retained root/system/**resource/incarnation/epoch** and catalog/history verification, closed metadata and retired old logins, then fresh generation/passwords/envelopes and verified staged→published→open admission. A persisted open bit never reopens runtime. Old credentials **and** old envelopes must fail; a fresh allowed reader must recover known-good history, exact reuse must preserve old bytes, and an old reserved C must still finalize without rewriting OriginalBinding. This demonstrates fixture lifecycle exclusion, not production old-worker fencing.

### 9.3 Case 7: statement failure, deferred COMMIT failure and closed rebind

**Statement/publication errors:** while closed, install private ordinary AFTER-row abort triggers at each real publication boundary: R insertion; binding insertion; terminal disposition update; successful F insertion; and loser conflict disposition/F/stop insertion. A fixed, payload-free real error aborts that mutation statement/transaction. Readback must show the preceding committed state only, never a torn tuple or rewritten winner. Remove each fault while closed and require its otherwise-valid matched transition to commit. These errors **do not prove COMMIT rejection**.

**Separate genuine deferred-COMMIT oracle, for R, successful F and conflict F:**

1. While closed, install one inventoried private `AFTER INSERT ... FOR EACH ROW` **CONSTRAINT TRIGGER, DEFERRABLE INITIALLY DEFERRED** on `operation_result`, selecting only the fixture's exact scope/C/op. Its owner-owned SECURITY DEFINER trigger function has the fixed safe search_path, qualified references and no runtime EXECUTE; it raises fixed SQLSTATE `23514` with fixed constraint identity `j_fixture_commit_abort`, without payload in the error. The supported transaction leaves constraints deferred—no `SET CONSTRAINTS ... IMMEDIATE` and no fault branch in a production API.
2. Observe successful return of the **real mutation function** and its complete provisional SQL frame. Observe the same worker dispatch the actual COMMIT. The fault must first fire during that COMMIT command, not in the mutation query or a fabricated driver rejection.
3. Retain the actual COMMIT Promise's query-bound `23514`/`j_fixture_commit_abort` error and absence of a COMMIT tag, then require §7.4's **same Client, no intervening cleanup, successful SELECT fence with matching backend PID/start and token**. Only that complete public-API boundary permits terminal-rejection/no-write. The error object alone, a later cleanup ROLLBACK or a fresh connection fails the oracle. Missing fields, transport/phase loss or unavailable fence leaves unknown and is a mechanics stop/replan, not a substitute pass.
4. A different admitted reader observes no new R for the R case, or the prior reserved attempt/R and intact winner for the two F cases; no new F/binding/stop survives. Keyed absence is still unknown, not settled-noncommit. Seal/drain the fixture cohort separately if asserting the narrow §9.1 cohort conclusion.
5. Close/drain, remove the deferred overlay and verify the exact closed base-artifact expansion again. A matched fresh fixture command with the same structural inputs must return provisionally and receive a real COMMIT tag, then be recovered independently. This is a separate authorized test invocation, not a recovery replay of an unknown execution.

Mechanics must also produce an actual COMMIT-query **`result.command === "ROLLBACK"`** on the same connection after a real statement-aborted transaction, with no intervening cleanup ROLLBACK, and apply §7.4's rolled-back/no-write mapping. This deliberate mechanics probe does not authorize the normal adapter to COMMIT after a failed mutation. No idle/reconnected-session inference or mocked tag. Cover pre-mutation connect/BEGIN/setup failures, pre-COMMIT rollback, each SQL decision with acknowledged and unknown COMMIT, retained-frame versus no-frame errors and the §7.2 validation precedence/disclosure combinations. The three oracles—statement rejection, deferred COMMIT rejection with completion fence, and commit-then-lost-application-ACK—remain distinct.

**Same-schema carry-forward/attachment:**

1. Follow §3.3 closure/drain; verify the exact **closed source expansion**, retired-role inventory, effective closed HBA and complete tuple invariants. From one coherent source snapshot export **all** scopes and all attempt/result/binding/stop rows, including R and success/conflict F, original bytes and stops. Preserve internal scope IDs as well as S/C/R/F/O. The supervisor's source inventory contains counts and complete canonical row bytes/digests sorted by unsigned bytea lexicographic order (explicitly verify byte order, not locale/text collation), plus source root/system/resource/incarnation/epoch/generation and fixed M identity; no selective expected-row export or latest-state-only projection.
2. Close the source snapshot/client and stop that source cluster; retain its distinct disk closed. Allocate a separate approved destination root/system/resource/incarnation and source-epoch-plus-one under §6.4, with the **same fixed M but its own exact closed/staged expansion**, next unused generation and effective bootstrap-only HBA. Source role objects, login mappings, passwords and open bit are **not copied**. Source remains separately identified and closed.
3. In one maintenance transaction import all scopes, insert reserved attempt shells with exact original command bytes, import all R/F/binding/stop facts, then apply the permitted terminal attempt transitions. Deferred scoped FKs/triggers stay enabled. Force `SET CONSTRAINTS ALL IMMEDIATE` only **after complete staging**, run the whole-store validator, and compare every final history row/key/association to the complete source inventory before commit. The invariant check is stricter than byte counts/digest equality; a self-consistent but incomplete export fails the authoritative fixture inventory too.
4. Only after acknowledged import COMMIT, independently revalidate the destination's exact closed/staged catalog, effective HBA, full tuple inventory and recorded source/destination identity pairing. Then separately publish the already planned destination tuple, fresh generation/roles/mappings/envelopes, verify the published expansion, and prove effective open HBA before worker delivery. Stable history—including every original command journal binding—remains byte-identical; current metadata is outside C/O.
5. Interrupt copy **and** metadata publication separately. Failed/ambiguous staging or incomplete/contradictory inventory cannot publish; uncertain publication follows §6.4's whole staged-or-published classification while HBA stays closed. Test a missing R/F, missing stop, orphan/mismatched op-2 reference, wrong winner/O and malformed imported codec as well as an older export missing a known command. No trigger disabling, partial-history fresh-start fallback, dynamic-catalog exemption or copied open bit.
6. Verify old source and earlier-generation logins/envelopes fail on destination/restart without protected detail. A fresh correctly scoped login/envelope must read and exactly reuse preserved R and both F outcomes and still refuse competing attribution. Finalize a source-reserved unfinished C with its unchanged original Cmd under the destination Env; separately refuse a genuinely new C naming that source/stale binding and admit its matched current-binding variant. An all-denied destination or rewriting old OriginalBinding is not passing carry-forward.

This is **same-schema closed copy/rebind**, not an old deployed schema upgrade. Unknown/older/future versions refuse attachment; no downgrade/automatic migration. The fixture's complete source inventory is a conditional supervisor-trusted premise, not independent A/G or a way to discover post-backup operations. Real old backups missing independently current carry-forward/deletion/operation evidence remain closed under J.restore. No production restore/migration/erasure credit.

## 10. Required contract cases — no dropped case

Every refusal has an otherwise-valid conditional positive. Each numbered family must execute nonzero named real-engine scenarios; 6a–6c refine case 6, not alternatives to it.

| Protected-plan case | Required assertions and observing client |
| --- | --- |
| **1 — C/R contention** | Independent workers; one immutable reservation/result for exact C. Exact reuse recovers history, including after F and under fresh Env. Vary actor, session, body, privacy, target, source/deployment, frozen writer/profile/handle, original admission/link/windows independently: conflict without overwrite. Keep a valid same-S alternate **observation** route/profile positive distinct from changing frozen Writer. Actual distinct S/kinds remain isolated; changed route/resource/epoch does not create a submission namespace. |
| **2 — both uniqueness directions** | Two reserved C race for one O: one complete attributed tuple, one committed conflict/F/stop and no binding. Two O against one C: at most one binding; changed F is no-write input conflict, not a second attribution/stop. Exact **success and conflict** reuse recovers history without new durable results. A separate coherent reader sees complete old/new state, never loser payload as creator. Distinguish invocation acknowledgment from old keyed result and snapshot visibility. |
| **3 — original receipt linkage** | Exact stored Cmd plus independently frozen original Result and matching Receipt succeeds. Receipt-only source/principal/profile/handle/payload/privacy/task/root/thread/owner/lifetime/association/correlation negatives refuse. Also name missing-correlation, ambiguous-alias and reused-ID-without-established-incarnation negatives; alias/lifetime truth is an input premise, not SQL-discovered authority. Otherwise-valid Assertion/Receipt pairs agreeing with one another but both naming the wrong reserved call, destination or expected owner refuse with no F/binding/stop under §7.2's pinned precedence. Typed references bind exact claims; alternate evidence references/observation routes do not change O. Same canonical C/O remains unique through admitted rebind. No URL/text/owner-only substitute or task→root/thread invention. |
| **4 — domains and sizes** | Execute §5.5 canonical vectors through adapter **and raw restricted SQL**: NUL/case/whitespace/composition/non-BMP and identity lone surrogates, exact large sequences, finite negative/fractional/subnormal/signed-zero order and invalid windows/NaN/infinity. Reject alternate encodings, malformed grammar and over-bound inputs before writes. Attainable maximal S/C/O and noncompressible indexes, unsigned bytea equality/order, explicit S=753/backend=56/space=42 **reserve-only coupled-O negative** with otherwise valid leaves/C/Cmd, and the S=765 minimal-backend/space positive. Exact one-MiB conversion Cmd/max-wire R→F→COMMIT→readback, first attainable over-bound Cmd/keys, maximal admitted result/reference fields. No admitted reserve-only edge, fake padded maximum, JS-only bound, normalization or int8/number rounding. |
| **5 — precommit uncertainty** | R and F independently, with F success/conflict variants: real staged state, abandoned outcome, second-client absent/incomplete read plus unknown, then original real COMMIT and read-only recovery. Non-locking ordinary absence must actually be exercised. |
| **6a — non-submission/rollback** | Proved no enqueue/transport versus exact execution rollback; sealed/drained all-executions fixture proof; already-submitted duplicate counterexample. Missing lifetime coverage stays unknown after loss/restart. |
| **6b — COMMIT/lost ACK/restart** | Real durable R and both F outcomes, then lost application ACK; independent reads and fresh application processes; actual clean server restart and three immediate-shutdown cases (staged R/success-F/conflict-F) on retained disk/system identity. Assert all earlier committed outcomes survive, every staged-only tuple disappears and old logins/envelopes fail before fresh admitted history succeeds. Record actual phases/exits/recovery. No new IDs/reseed/mutation lookup or durable negative conclusion from absence. |
| **6c — real post-wait comparison** | Witness actual W2→W1 blocking before release, same invocation resumes: changed reserve no-write conflict, exact reserve history, distinct-C F committed conflict/stop. Separate post-lock queries; no retries/time-based substitute/constraint-error “pass”. |
| **7 — partial failure/binding** | Distinct real statement faults and deferred COMMIT failures after successful provisional function returns, with the documented same-session completion fence, actual COMMIT ROLLBACK-tag path, matched valid commit/readback and no torn tuple/winner rewrite. Exercise all §7.2 validation precedences and §§7.3–7.4 frame/phase/disclosure mappings, including absent F with differing R, setup before mutation dispatch and unknown/terminal outcomes. Prove role positives/bypass negatives, fixed-M versus phase-expanded catalog, exact retired roles and **effective** closed/open HBA before envelope delivery. Missing/unknown/closed/wrong current binding denies, never empty success. A genuinely new R with wrong/stale OriginalBinding refuses; fresh-Env old R/F read/reuse and reserved-before-rebind F preserve original bytes. Closed full-inventory import uses strict codecs, op-2 FKs and final validators; separately interrupt copy/publication, refuse incomplete history/old admission, then recover exact history and refuse duplicate attribution with good fresh binding. |
| **8 — read-only historical recovery** | A different permitted fixture reader after simulated original actor removal/window expiry obtains unchanged original subject, session correlation, keys, original authorization, receipt and stops. Its identity/current envelope never replaces history. Surround reads with durable before/after inventories and observe consumer results: no new attempt/result/binding/stop or mutation intent. No Board client exists in the harness; this is conditional history, not a source-text “no method” test or provider-call proof. |

Do not report these as complete EV families. In particular, no EV18.creator, EV02.creators, EV19.create, live I3c/I4, auth continuity, hosted receipt, current usability or product release credit follows.

## 11. Cleanup, bounded resources and proof failure

One fixture stage, serial scenarios, no browser/Electron/emulator/provider/application server. Settings above bound the intended small workload but are not a total-memory guarantee. Any future preparation or command expected above approximately 2 GiB must run through `~/.omp/bin/heavy-gate` with its default 6 GiB cap; finite gated calls are asynchronous with timeout zero, never wrapped in `timeout`. Stop if isolation is unavailable. Before separately approved fan-out, check free memory and gate holders; no project-local substitute. Build preparation is not timed as a seconds-scale test. No runtime/probe is authorized now.

Teardown is installed before allocation and runs in `finally` for assertion failure, setup failure, timeout, cancellation, worker death and success:

Exercise teardown on success and injected setup failure, timeout and worker loss, including after actual restart and with both source/destination roots retained. Inventory all roots, sessions and owned process start identities across those paths; no per-cluster accounting that hides the second root or fifth connection.

1. Seal submission/read admission; stop new IPC work. Release or abort owned private barriers deliberately. Collect actual transaction outcomes where available, close clients and join workers; an unknown outcome remains unknown, not “rolled back for cleanup”.
2. Stop only the recorded cluster with its matching control binary/data path, normally fast shutdown; observe postmaster/backends exit. Immediate shutdown is deliberate only in its named crash case or explicitly reported owned cleanup escalation. Identify descendants by recorded ownership/process start identity, not just a reused PID, executable name or shared port.
3. Do not delete data/socket/auth/log/export paths or open another resource until all owned processes that can use them are gone. Never kill a global `postgres`, remove a shared socket, run a broad pkill, delete the supplied parent or adopt an existing cluster. Resolve/check recorded run-root identity before removing only that run's children. Partial bootstrap still owns cleanup obligations.
4. Remove all synthetic fixture secrets, payload exports and run directories. Keep only redacted proof output and any separately approved immutable preparation cache. A cleanup timeout/leak/ownership ambiguity is a **gate failure**, with the remaining owned resource identified for authorized cleanup; not a skip, pass or permission to reopen elsewhere.

Deleting a synthetic namespace after its workers are excluded is not production erasure/replay-retention proof. No pilot retention policy, backup key custody or current deletion manifest is selected here.

## 12. Prospective verification and evidence ceiling

After all prerequisite gates, independent review and explicit implementation approval, and **after the final authorized source edit**, run the protected plan's focused command against the prepared private fixture:

```sh
npm run typecheck && npm run lint && npm run build:core &&
node --test --test-concurrency=1 dist/tests/contract/creation-journal.test.js
```

This command is **prospective and unrun**. The committed manifest defines those static checks; `tsconfig.core.json` includes `tests/**/*.ts` under `rootDir: "."` and emits to `dist`. The existing `test:contract` wildcard already includes the future file. The direct focused file must exist and execute all named families; unavailable preparation, missing witness, skipped case, fallback, phase loss or cleanup failure fails. No whole suite/browser/provider run is justified by this unwired cut. If a separately approved footprint adds callers, include their output assertions/tests; do not widen integration silently.

A passing file would establish only exercised local **conditional record, SQL-permission, uniqueness, atomicity, uncertainty and disk-reopen semantics**. It would not prove:

- Authentication, durable session identity or an independently current original-actor/config/source/writer/clock boundary.
- Fresh reservation admission or current historical-record permission at the irreversible transition. **Both** later boundaries still owe post-lock-wait and post-final-predicate/precommit revocation/deadline proofs. A DB time sample, timer margin, lock witness or delayed acknowledgment after commit is not that proof.
- Production original-call/result authenticity, canonical provider lifetime/alias contracts, current creator rights, Board effects or safe resend. Historical recording may preserve a genuinely proved originally authorized action after actor removal, but its reconciler must independently be current.
- Exact proposal/hold association, decision issuance/one-use/winner, durable provider handoff versus cutoff, enabled-but-empty cancellation participation, independent A/G, post-backup correlation, old-provider-call exclusion, hosted enforcement or production migration/restore/retention.
- Any Q5 release path. First, delayed, retry, manual, recovery and rollback release sends all remain zero.

**Static revision scope:** the mappings below identify the documentation changes, **not executed checks, proof or independent approval**.

| Rereview correction | Pinned contract and retained oracle |
| --- | --- |
| Fixed artifact versus phase/generation state | §§3.3–4 and 6.4 define M's bytes/exclusions, independent expansion inputs, exact staged/current/retired roles and grants, root/restart/copy tuple transitions, every checkpoint and publication uncertainty; actual HBA load witnesses precede worker envelopes |
| New-R original binding versus immutable history | §§5.3/7.1–7.2 join new OriginalBinding to admitted Env/resource under S only on absent R; §§9.2–9.3/10 pair stale-binding new-R refusal with fresh-Env history/reuse and reserved-before-rebind finalization without rewriting bytes |
| Exhaustive frames/precedence/COMMIT completion | §§7.2–7.4 order structural/absence/Cmd/link/F decisions, enumerate SQL/read/Invocation combinations, preserve only valid prior evidence after errors and give mismatch visibility precedence; §9.3 requires the query-bound deferred error plus public same-session SELECT fence and actual COMMIT ROLLBACK tag, otherwise unknown/stop-replan |
| Coupled-O reserve negative | §§5.5/10 isolate `47+753+56+42+128=1026` at reserve through adapter and raw SQL, preserving the admitted S=765/O=1024 positive and aggregate edge R→F→COMMIT→readback |

The four initial review corrections remain: full independent Cmd/Call/Result/Contracts linkage, lossless coupled limits and attainable edges, concrete scoped op-2 schema/deferred final-state invariants with full validated carry-forward, and separate invocation/keyed/visibility/uncertainty oracles. Cases 1–8 and all statement/deferred/lost-ACK distinctions are retained, not replaced by the added negatives.

Cases **1–8, including 6a/6b/6c**, remain required. D22/D23, Board-only task authority, Q5 zero sends, enabled-but-empty cancel cutoff and both later live-admission proof boundaries are unchanged. J.pg-preparation and J.pg-mechanics remain separate approvals; exact artifacts/owner/lock and empirical mechanics are still missing, not asserted available. Only this plan is revised. No application edits, installations, executable checks/tests, credentials, runtime/provider actions, ledger/LC.files changes, commits or delegation were performed. Leave uncommitted for independent rereview.
