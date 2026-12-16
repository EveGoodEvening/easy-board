# I7a eve release evidence

Research date: 2026-11-29. Static public metadata and release-file research following [I7a runtime dependency evidence](board-desk-i7a-runtime-dependency-evidence.md). No install, package execution, credentials, worker or provider operation, or runtime selection. The public declaration comments below are API descriptions, not proof of deployment enforcement or a support commitment.

## Identity and source correspondence

- [npm `eve@0.84.1`](https://registry.npmjs.org/eve/0.84.1) declares Apache-2.0, Node `>=24`, an ESM package with typed exports including `eve/client`, `eve/sessions`, `eve/channels`, `eve/sandbox` and `eve/vercel`. Its [tarball](https://registry.npmjs.org/eve/-/eve-0.84.1.tgz) has registry integrity `sha512-CeoQ5+OLP73IbQQVMU4gIqoZHCoRvDBHFe0JmqvHyKTLLPpgsiMGwrzg5RM2Rt03R6EviENwM8QTUU7DgXat1g==`, 4,368 files and 27,584,410 unpacked bytes. These are registry claims; the archive digest was not independently verified.
- The registry's [SLSA provenance bundle](https://registry.npmjs.org/-/npm/v1/attestations/eve@0.84.1) has a decoded statement naming this package and SHA-512 subject, GitHub Actions release workflow on `vercel/eve` main, and resolved commit [`f5b2c47f231602877a251094aebceb4b8a8da101`](https://github.com/vercel/eve/tree/f5b2c47f231602877a251094aebceb4b8a8da101). Its pinned [`packages/eve/package.json`](https://github.com/vercel/eve/blob/f5b2c47f231602877a251094aebceb4b8a8da101/packages/eve/package.json) says version `0.84.1` and names the same package and license. This is claimed build/source correspondence, not an independently verified signature, reproducible build, or file-by-file comparison. The queried GitHub `v0.84.1` release and tag endpoints returned 404; that does not rule out another tag name.

## Packaged license and notices

[Version-addressed package files](https://unpkg.com/eve@0.84.1/?meta) expose a root [LICENSE](https://unpkg.com/eve@0.84.1/LICENSE), containing Apache License 2.0, and [NOTICE](https://unpkg.com/eve@0.84.1/NOTICE), copyright 2026 Vercel and contributors. NOTICE identifies bundled `run` as Apache-2.0 and embeds MIT notices for devalue 5.8.2, quickjs-wasi 3.6.0 and QuickJS. The file listing also contains numerous nested compiled dependency LICENSE files; the root metadata license is not a complete third-party license inventory. Apache section 4 and the included MIT notices specify redistribution conditions; applicable notices, modifications, dependencies and distribution form require review. This is not legal clearance. These files were read through the versioned public CDN, not independently compared byte-for-byte to the registry tarball.

## Documented lifecycle surface and limits

- [`eve/client` declarations](https://unpkg.com/eve@0.84.1/dist/src/client/index.d.ts) export `Client`, `ClientSessions`, `ClientSession`, health-related types and errors. [`ClientSessions`](https://unpkg.com/eve@0.84.1/dist/src/client/sessions.d.ts) documents creating a session with a first turn or idle, and attaching an ID-addressed handle without I/O.
- [`ClientSession`](https://unpkg.com/eve@0.84.1/dist/src/client/session.d.ts) documents snapshot, send, respond, prewarm, stream and child-session following. `cancel` **requests cooperative cancellation of the active turn**; `reset` terminally retires the exact session ID; `clear` queues removal of durable model-message history and `compact` queues compaction. These descriptions do not say that cancel fences new claims, revokes credentials, stops all in-flight work, or that reset preserves history. No such behavior is inferred.
- [`eve/sessions`](https://unpkg.com/eve@0.84.1/dist/src/public/sessions/index.d.ts) exports a `Session` interface. Its [declaration](https://unpkg.com/eve@0.84.1/dist/src/channel/session.d.ts) exposes send/respond, cancel, prewarm, clear, compact, reset and stream; delivery idempotency is documented only within a session's **recent-key window**. The stream comment distinguishes recorded history from following a stranded owner. Neither a type signature nor a bounded deduplication window establishes a global ordering fence or durable exactly-once claims.

## Desk comparison and unresolved evidence

Desk's [manifest](../../package.json) pins Node `24.22.3` and `@vercel/board@0.57.0`; [Board 0.57.0 metadata](https://registry.npmjs.org/@vercel%2fboard/0.57.0) requires Node `>=22.18`. Desk's Node pin meets both declared engine floors; this is not a compatibility test. The [pinned factory manifest](https://github.com/vercel/board/blob/a8311d07c5e25f8a9967bc685af44e3be054c53c/templates/factory/package.json) pairs eve `0.84.1` with Board `0.54.0`, not Desk's `0.57.0`. No evidence here establishes compatibility of the Desk combination, provider/runtime versions or hosted behavior.

Still needed before any selection or activation:

1. Independently verify the tarball digest and provenance signatures and identity, build correspondence, release support/security lifecycle, complete bundled and resolved dependency licenses and redistribution obligations.
2. Establish a supported version-specific lifecycle and control contract, including cancellation acknowledgement, accepted/in-flight calls, retries, restart, session retirement and history semantics; demonstrate an ordering boundary fencing every claim/dispatch path during pause, removal and scope narrowing. Cooperative cancellation is not that boundary.
3. Verify actual hosted principals, human ownership and task claimant, exact Board and repository authorization, credentials and alternate access paths, isolation, scope refresh, and enforceable budget; sample configuration is not proof.
4. Verify Desk's exact Board/runtime/sandbox integration and truthful independent current work, presence, health, recovery, access-loss and rollback observations under authorized conditions. The [prior evidence](board-desk-i7a-runtime-dependency-evidence.md#independent-evidence-before-i7bx7-activation) specifies the remaining hosted acceptance evidence.

This release remains a research candidate, not an adopted runtime or evidence that I7a/I7b, X7 or hosted acceptance is complete.
