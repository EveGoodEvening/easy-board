# SQLite normal lifecycle spike

**Result:** On this machine, the selected `node:sqlite` connection retained an actual SQLite lock after a committed clean→running write, without an open SQL transaction, across a synthetic serving phase and a held socket drain. Separate processes were refused by SQLite, not by a listener collision. Clean close released the lock and exposed the exact narrower fixture value. Killing a different, owned process after its dirty commit released the lock but left a `running` head, which the fixture explicitly denied. This is a storage lifecycle spike, not Desk activation or product acceptance.

## Isolation and binary

- Node executable `/root/.nvm/versions/node/v24.22.3/bin/node`, `v24.22.3`; public `DatabaseSync` from `node:sqlite`, no installed package. SQLite `3.54.1`, `sqlite_source_id()` = `2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`. Node's SQLite API is release-candidate, not a stable API guarantee.
- Actual process UID/GID `0:0`; no privilege elevation or system permission changes. These same-UID results do **not** prove non-root service operation or principal separation.
- Unique scratch directory `/var/tmp/desk-sqlite-spike.9vF6VXK8`, created with `umask 077`, mode `0700`, contained the script, new fixture DB, its transient journal and a private Unix socket. `df -T /var/tmp` showed `/dev/sda1`, `ext4`; `findmnt` reported root mount `/dev/sda1`, `ext4`, `rw,relatime,discard,errors=remount-ro,commit=30`. This is local disk, not `/tmp`'s tmpfs. No app, existing DB, project data, credential, external service or public listener was used. The owned child, socket and DB handles were closed; the enclosing shell's EXIT trap removed the scratch directory. No fixture survives.
- Selected compile observations from `PRAGMA compile_options`: `COMPILER=gcc-12.2.1 20221121 (Red Hat 12.2.1-7)`, `THREADSAFE=1`, `MUTEX_PTHREADS`, `DEFAULT_SYNCHRONOUS=2`, `DEFAULT_WAL_SYNCHRONOUS=2`, `DEFAULT_PAGE_SIZE=4096`, `TEMP_STORE=1`, `ENABLE_PREUPDATE_HOOK`, `ENABLE_SESSION`, `ENABLE_COLUMN_METADATA`. These are the running binary's reported options, not inferred from Node source.
- Effective per-connection pragmas: `journal_mode=delete`, `synchronous=3` (EXTRA), `locking_mode=exclusive`, `busy_timeout=0`, `trusted_schema=0`, `foreign_keys=1`. Options included `timeout: 0`, foreign keys enabled and double-quoted string literals disabled. DELETE and EXTRA were set explicitly, not assumed from compile defaults. Zero timeout is not a disk-latency bound.

## Reproduction and observations

Run only in a freshly created private local-disk directory, using the exact Node version. Each DB connection used `new DatabaseSync(path, { timeout: 0, enableForeignKeyConstraints: true, enableDoubleQuotedStringLiterals: false })`, followed by:

```sql
PRAGMA journal_mode=DELETE;
PRAGMA synchronous=EXTRA;
PRAGMA locking_mode=EXCLUSIVE;
PRAGMA trusted_schema=OFF;
CREATE TABLE head(id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL,
                  revision INTEGER NOT NULL, payload TEXT NOT NULL) STRICT;
INSERT INTO head VALUES(1,'clean',1,'[["issuer-A","admin"],["issuer-A","member"]]');
BEGIN EXCLUSIVE;
UPDATE head SET state='running',revision=revision+1 WHERE id=1 AND state='clean';
COMMIT;
SELECT state,revision,payload FROM head WHERE id=1;
```

The same long-lived connection produced `running`, revision `2`, original two-tuple payload after the COMMIT; no subsequent transaction was opened during the contention phases. The fixture did not inspect a transaction-state API; its SQL sequence contains no `BEGIN` after that COMMIT until after both probes. It bound a private Unix socket, accepted one local connection, and launched a separate Node process with the same path and SQLite settings. The process constructed its own `DatabaseSync`, applied the pragmas, selected the head, then attempted `BEGIN EXCLUSIVE; ROLLBACK`. The complete probe path was caught as one unit, so the particular statement that raised was not identified. It reported SQLite `ERR_SQLITE_ERROR`, `errcode: 5`, `database is locked` while serving. The database lock, not a port bind, caused refusal; the contender never opened a listener.

The owner then called `server.close()` while retaining the accepted socket. The server close callback had not fired (`drained: false`, accepted connection still open). A second independent Node probe followed the same SQL path and returned the same real `database is locked` / code 5. Closing both socket ends completed the synthetic drain. This is a socket lifecycle demonstration, not the real Desk serving, retirement or owned-work drain path. No contention elapsed-time measurement was recorded; `timeout=0` and the observed error do not prove a strict wall-clock deadline.

For a tiny representative sample, the owner executed 12 serial `BEGIN IMMEDIATE; UPDATE head SET revision=revision+1 WHERE id=1; COMMIT` transactions, timing each with `process.hrtime.bigint()`. Milliseconds: `16.304, 4.409, 4.268, 4.963, 4.083, 3.347, 5.650, 3.890, 3.445, 3.622, 3.201, 7.297`. These include synchronous work on this machine at that moment; they are not a throughput, tail-latency, power-loss or deadline guarantee.

Next the owner began a transaction, bound `precommit-fault` as a payload update, threw a synthetic JavaScript fault before COMMIT, and explicitly executed `ROLLBACK`. Readback was still `running`, revision `14`, with the original two tuples. This is a precommit application-fault/rollback demonstration, not an actual SQLite I/O failure or ambiguous commit. Then a bound update set the exact narrower payload `[["issuer-A","admin"]]`, incremented the revision, and committed. Readback was `running`, revision `15`, with that payload; the fixture deliberately emitted no success receipt. This illustrates a committed result with withheld receipt, not a real HTTP response loss.

After `BEGIN IMMEDIATE; UPDATE head SET state='clean' WHERE id=1 AND state='running'; COMMIT`, the owner observed `clean`, revision `15`, the exact narrower payload and closed the connection. An independently spawned probe then selected that exact row and successfully ran `BEGIN EXCLUSIVE; ROLLBACK`. The probe's successful acquisition after clean close is distinct from the previous lock failures.

Finally a newly spawned owned Node process opened the same file, set the same pragmas, committed `UPDATE head SET state='running',revision=revision+1 WHERE id=1 AND state='clean'` in an exclusive transaction, and sent its postcommit row over IPC. It reported PID `1811495`, `running`, revision `16`, and the narrower payload. The parent sent **that PID only** `SIGKILL` and observed `signal: SIGKILL`. A fresh independent probe acquired the SQLite lock and read the same `running`, revision `16`, narrower payload. A separate fixture check explicitly classified any non-`clean` row as `DENIED_DIRTY`. SQLite itself does not enforce that application admission rule. This demonstrates process death, not lost power or an actual Desk restart.

## Meaning and remaining gates

The candidate ordering remains an early, synchronously authorized atomic **in-memory denial**, followed by a later system-owned restriction checkpoint and only then a receipt. This spike exercises the later storage mechanics only; it did not execute or prove that in-memory switch, authority checks, receipt logic, Desk routes, session invalidation, or protected-data retirement. A precommit rollback after an already-applied local restriction must not be described as no effect: the live restriction stays, admission closes, and the dirty state prevents ordinary restart. A committed restriction with a withheld receipt likewise must not be undone or presented as an acknowledged success.

`COMMIT` does not supply a human-authority deadline at irreversible disk commit: scheduling and sync can occur after any earlier authority/time check. No SQLite SQL-time predicate, zero busy timeout or later receipt check establishes the missing indivisible timing primitive. The bounded reduction-retention profile must not be presented as the full I2h durable-authorized writer.

The test does not prove exact schema/binding/codec validation, role or audience nesting, bigint boundary handling, conditional update conflict handling, corruption/missing-file refusal, real storage faults, commit ambiguity, real Desk composition/drain, current independent approval, or authorization by a different OS principal. It does not prove filesystem or device behavior under power loss. No copied or rolled-back file was tested or classified as authorized. An old matching clean copy cannot authenticate its own recency; ordinary attachment requires the separately enforced no-rewind/no-replacement and independently current authority boundaries described in the [judgment](board-desk-roster-config-judgment.md) and [embedded proposal](board-desk-roster-config-embedded-proposal.md). Same-path cooperative locking does not fence another inode, host, privileged actor or arbitrary same-UID code. The private synthetic socket is not an application lifecycle proof.
