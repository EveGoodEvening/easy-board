# Board Desk approval-attestation evidence and proposed design

Date: 2026-11-28. **Proposal only; not an implemented or verified approval system.** Independent review of [provider evidence](board-desk-provider-evidence.md) and the [PRD](../../research/fable-5.2-max/board-desk/prd.md), especially C, F, H, key flows, architecture, and acceptance gates. No other design proposals were consulted. No application, test, browser, deployment, or credentialed operation was run.

Evidence vocabulary: **Observed** means a document, release artifact, or declaration was read; **Proposed** is a design decision; **Not established** requires an implementation, provider contract, or live acceptance test. Static inspection is not proof of hosted behavior or usability.

## 1. Decision

A Board-thread-centered design is viable for carrying independently verifiable Desk decisions. It is **not** viable as “sign a reply, unblock, and forget.”

Recommend:

1. **Board remains the only task authority:** task creation, ownership, claims, dependencies, blocked/ready/terminal states, and conversation stay in Board. Desk never schedules from a private copy of task state.
2. **Desk authenticates and authorizes humans separately.** An OIDC subject is not a Board principal. A project profile, label, structured block, Slack-synced actor, or Board user credential held by an agent does not prove a human decision.
3. **Sign exact, bounded decisions with an asymmetric key outside agent reach.** Publish the signed request, decision, and execution receipt in the task's Board thread. A trusted executor checks the signature, canonical committed decision, current authorization, current request, and replay/consumption state. Signature verification alone is insufficient.
4. **Use a small durable coordination journal for production protected operations**, preferably in the existing trusted membership/configuration database. It records authorization commands and external-operation outcomes, not task lifecycle. This is real non-cache storage and needs explicit acceptance as an amendment to the PRD's “only configuration and caches” statement.
5. **Board-native coordination is a conditional smaller alternative**, not imaginary functionality: the inspected release has idempotent replies, lookup of the original write, conditional edits/replies, and claim fencing. It can replace some journal records if its writer is isolated and its hosted contracts are verified. It cannot replace isolated keys, current membership policy, downstream operation idempotency, or recovery from hostile deletion of its only evidence.
6. **Do not promise atomic reply/unblock or exactly-once external effects.** The inspected public SDK exposes `tasks.unblock(id)` without an expected hold/version argument. A delayed retry can clear a newer hold. Durable coordination helps cooperating clients; it cannot fence this API against an independent CLI writer.

**Hard limit:** if an agent also possesses credentials that directly authorize the protected merge, deployment, database change, publication, or grant mutation, Desk approval is advisory. A signed record cannot revoke those credentials. Keep ordinary CLI/Board use, but remove direct protected-target authority from workers or state that enforcement is unavailable.

## 2. Release-pinned evidence, including useful coordination primitives

The provider evidence refers to the 0.50.0 SDK reference and warns against assuming upstream `main` matches a release. This review additionally inspected the **published `@vercel/board` 0.57.0 artifact**, without installing or executing it:

- [Version-specific npm metadata](https://registry.npmjs.org/@vercel%2fboard/0.57.0).
- [Release tarball](https://registry.npmjs.org/@vercel/board/-/board-0.57.0.tgz).
- Registry-reported integrity: `sha512-n/rnmtR7UPWw3xsuLgbrw6WYPt5vq5ZuBUOUEmpERcyRa3NKuH/e5BAf3wuvOarQfRnqq93cU4vkbDx6D4590A==`. Reported metadata, not an independently verified supply-chain attestation.
- Inspected members: `package/dist/index.d.mts`, `package/dist/sync-slack.d.mts`; packaged docs `01-board/11-tasks.md`, `01-board/04-messages.md`, `02-sync/02-functions.md`, and relevant writing/tasks/thread sections of `04-reference/02-board.md`.

| Observed in this release | Consequence for this proposal |
| --- | --- |
| `reply(threadId, { text, id, after?, noSync? })`; `posted(id)` retrieves this handle's own post or returns `post_not_found` | Give every publication a stable ID and preserve the same principal/profile on retries. Recover a lost reply response by lookup, not by a new random reply. |
| `edit(id, text, { revision })` and conditional delete; `label(..., { if })` | Board supplies durable compare-and-set primitives. A protected control message can serialize participating writers. Labels remain mutable by label-authorized agents and are not a trusted approval register. |
| `reply(..., { after })` rejects with `newer_message` if a later reply exists, including a subsequently deleted reply | Useful optimistic concurrency, not a privilege boundary. Arbitrary conversation can starve it; IDs are opaque, not sortable sequence numbers. |
| `tasks.unblock(id)`; separate reply and task methods | No expected request ID, hold generation, or task epoch is exposed for unblock. No atomic reply-plus-unblock contract was established. |
| A claim has `epoch`, `token`, `until`; stale claim writes fail with `claim_lost` | Claim fencing protects claim writes. It is not a fence for an owner-issued unblock or for an external deployment. Never publish the token. |
| Owner/unprofiled principal can manage its tasks; a profile manages only its own; `claim.block(...)` ends a held claim | Create/convert tasks as one stable Desk owner. Do not spread task ownership across human display profiles. Owner `tasks.block` does not replace a current worker's `claim.block`. |
| `unblock` returns a task to `ready` **or `waiting`** if dependencies remain | C-2/C-3's “back to queue” is not a promise of immediately claimable `ready`. Show Board's actual state. |
| A task's root revision tracks text edits/deletion, not reactions/labels; edits by a non-owner can hold the task with kind `edited` | A root revision is useful input binding, not a general task-state version or approval generation. An `edited` hold is not an approval hold. |
| Slack reaction type contains `message`, `emoji`, `added`, `author`, `id`, `key`, and `raw`; `author` includes `id` and `isBot` | Actor presence is established in the pinned type surface. Genuine provenance of a live forwarded event and correct workspace identity still require verification. |
| Outermost `channels(map)` limits inbox admission; a custom top-level sync function retains all incoming app events; already-connected threads continue syncing | Approval eligibility, sync routing, and privacy policy need explicit checks. A mapping deletion is not a detach or a historical-data deletion. |

**Idempotency documentation ambiguity:** packaged `04-messages.md` says the same ID with a different write fails with `duplicate_id`; the handle reference says a repeat gets the original post regardless of changed text/labels, with different channel/thread rejected. Do not rely on either behavior to validate intent. Recover the original record and compare its signed payload, destination, and request binding. A mismatch is a conflict/security incident, never permission to overwrite or generate a new ID. Test the actual hosted contract on the selected version.

Proposed candidate pin: exactly `@vercel/board@0.57.0`, not a range. Its metadata requires Node >=22.18 and advertises optional peer ranges for `chat`/`@chat-adapter/slack` ^4.41.1 and `@vercel/connect` ^2.3.4. A candidate coherent lock starts with exact 4.41.1/4.41.1/2.3.4; compatibility and the exact deployed Node version must be established and recorded, not inferred from peer ranges. Hosted Board can change independently of this package pin.

## 3. Threat assumptions and trust boundaries

### In scope

- Agents can hold their developer's Board credentials, project credentials, or scoped worker handles; write persuasive text, labels, profiles, fake structured decisions, and copied valid signatures; race other workers; and exercise every Board permission those credentials genuinely confer.
- An attacker can replay callbacks, reorder/delay deliveries, submit two competing decisions, alter a task or artifact after approval, trigger lease expiry, and exploit crashes before or after a remote commit.
- Ordinary logged-in users can be unauthorized for a space or action. A previously authorized approver can be removed while a request is open. Slack display names, email similarity, message authors, and channel membership are not authority.
- Board/task visibility and external publication have distinct audiences. Prompt injection in tasks, answers, attachments, or Slack messages is untrusted input to workers, never authority for the signing or execution service.

### Trusted computing base

- The Desk authentication/session service, policy administrator and policy store, decision service, signer, deterministic execution gateway, and verifier are trusted code. They do not run generated agent code or arbitrary tool commands.
- Vercel OIDC and Board enforce their documented authentication/access/storage contracts; Slack plus the selected callback transport authenticates actual events. A compromised identity provider, signer, or privileged policy operator can manufacture authorization. This design does not provide human non-repudiation against Desk itself.
- Protected providers enforce their own resource preconditions and credential boundaries. Where provider idempotency, fencing, or outcome lookup is missing, unattended safe retry is unavailable.
- Availability attacks by a Board-authorized writer are possible. Signatures detect forged or changed contents; they do not prevent deletion, guarantee completeness, or make a currently visible valid record the latest one.

Two credential cases must not be conflated:

| Attacker's Board authority | What can safely be inferred |
| --- | --- |
| Different principal, or externally constrained profile that cannot edit Desk control messages or choose another profile | Desk-owned control text can be a protected Board coordination register, subject to verified server enforcement. Agent-writable labels still cannot be that register. |
| Raw credential for the same Desk principal, including its unprofiled identity | It can edit/delete that principal's records and potentially preempt idempotency slots. Without the signing key it cannot forge a new decision, but can hide/replay old valid evidence or disrupt task state. An external canonical-decision/high-water anchor is required for recoverable authorization. |

A handle narrowed inside agent-controlled code is not isolation. An externally enforced proxy or separate principal can be. If the actor can modify Desk deployments, read its secret environment, invoke its signing identity, or replace the trusted gateway, the key separation assumption has failed even if the private key is non-exportable.

### Secrets and keys

| Material | Location and access |
| --- | --- |
| Decision signing private key | Non-exportable KMS/HSM key preferred; usable only by the authenticated decision-service workload. No browser, Board attachment, Slack payload, agent sandbox, agent tool, preview deployment, or generic “sign these bytes” endpoint. |
| Verification keys and key-status policy | Pinned issuer/key registry distributed from trusted configuration. Keys are public; revocation state and registry integrity are protected. Never trust a `kid` URL or public key supplied by the Board message. |
| Board deployment credential | Trusted server only, least privilege. Separate worker access from the owner/signing service. Production grants and production key access are independently isolated from preview/development. |
| Protected-provider credentials | Execution gateway or provider-side protected environment, scoped by operation/resource. Agents submit proposed operations; they do not receive these secrets. |
| Slack credentials | Connect resolves short-lived app tokens on the trusted server, or a separately configured direct Slack app keeps its signing secret/bot token there. These are different trust modes, not interchangeable fallback parsers. |
| Human sessions | Secure, HTTP-only, same-site cookies; CSRF/origin checks for mutations; short-lived session and step-up challenges. Current membership/roles are checked server-side, not copied indefinitely into browser claims. |
| Recovery authority | Separately secured owner/operator credentials and key/configuration backups. Not the same agent-accessible Board login used for routine work. |

All Desk reads, actions, attachments, subscriptions, and Slack publications enforce team/space authorization. Project access is an upper bound, not the human's authorization. A guest is an explicitly owner-approved delegated Desk user for specified spaces, not a fabricated Vercel team member. Default: guests and unlinked Slack users receive no approval authority.

## 4. Owner/operator bootstrap and protected administration

“First person to sign in” must not become owner. “The project was deployed” must not imply Board `manage`, Slack consent, a linked Slack identity, or approval rights.

Proposed installation ceremony:

1. A trusted installation operator establishes the team/project/environment and pre-enrolls the initial administrator's stable OIDC subject. Bind this to a verified team-owner action where an authorized resource API supports it; otherwise use an explicit owner-performed dashboard/out-of-band provisioning step with a one-use, expiring bootstrap challenge. Possession of an ordinary Board credential alone is not proof a human performed this step.
2. Verify the administrator's Sign in with Vercel token signature, issuer, audience, expiry, nonce, and login flow. Identity verification grants no resource permission. Persist the invitation/subject binding and consume the bootstrap challenge atomically. Never infer current team membership or ownership from email or the ID token alone.
3. The owner confirms the local membership and per-space approval policy, guest policy, protected-operation catalogue, external audiences, key custody, retention, and recovery operator. Display the actual project attribution alongside verified Desk identity.
4. Provision the signing key and trusted public-key root; restrict production signer/gateway access. If their deployment can be modified by an agent's credentials, fix that control-plane exposure before enabling protected actions.
5. Establish actual Board grants. Preserve the operator's effective `manage` before narrowing access. Remove/narrow the initial all-project/all-environment grant as well as any matching grants; merely adding a restrictive production-specific rule does not establish isolation. Verify effective access for production, preview, development, workers, and intended spaces.
6. Use one stable Desk task owner, including when converting Slack-imported roots with `tasks.create({ re })`. Workers use the actual owner ID in `from`; display names are not owner selectors. Registering a structured schema needs an authorized `manage`-at-`*` setup operation; it does not justify retaining that permission in every request handler.
7. Enable the sharing administrator only after explicit owner delegation. F-5's listing/explaining other principals requires broad management authority according to provider evidence; expose that high-trust requirement rather than pretending ordinary login enables it. Separate ordinary task access from administration where practical.
8. Install/link Slack, verify its audience and callback trust chain, then explicitly link each eligible Slack workspace/user ID to a Desk subject. Demonstrate a first request, decision, worker resumption, and verified result before declaring setup complete.

F-2/F-3/F-4 grant changes, approver-role changes, identity relinking, signing-key changes, and bridge audience changes are themselves protected administrative operations: administrator authority, exact old/new policy binding, Desk confirmation, audit, and current effective-permission checks. A user cannot grant themselves approval rights through an ordinary task. For multi-call grant changes, first establish and verify retained operator/break-glass access, then narrow; stop on unexpected concurrent changes. Do not describe a multi-call grant edit as an atomic transaction or a rollback guarantee.

The no-terminal journey remains unverified. Guided Vercel/Slack dashboards may be necessary; unavailable public APIs must not be replaced by a fake “connected” state. Losing the bootstrap owner requires the pre-established recovery ceremony, not reopening first-login registration.

## 5. Signed objects and verification rules

### Exact action, not a sentence

An agent proposes an action; trusted code validates and classifies it. Risk classification comes from a server-owned catalogue, not an agent's `lowRisk` flag. Merges, deployments, publications, destructive migrations, privilege changes, and external-audience changes have a protected floor. Unrecognized operations fail closed.

The signed request binds:

- Protocol/domain/schema version, issuer, intended gateway/audience, team, Board identity, environment, channel, root task ID, and owner identity.
- Random request ID and monotonic protocol generation, plus the exact question/action digest and relevant root revision. Protocol generation is distinct from Board message revision and task claim epoch.
- Immutable target identifiers and operation parameters: repository/PR and expected head SHA, environment and artifact digest, migration content digest/database target, or exact old/new grant policy. Mutable branch names, URLs, labels, or natural-language summaries alone are insufficient.
- Provider preconditions, allowed finite effects, risk class, expiry, policy version, and the text/impact actually presented for confirmation. A changed target, artifact, material input, risk, or audience requires a new request.
- For a question, the exact question and expected response binding; an answer is never implicitly approval of an attached action.

No credentials or sensitive provider tokens enter these objects. Large inputs stay in authorized immutable artifacts with digests, not mutable links whose contents can change after approval. The necessary decision payload must fit Board's message limit; moving sensitive material to Slack merely to fit is not acceptable.

### Decision attestation

One decision contains the request/action bindings above, a unique decision ID and command ID, `approve`, `deny`, or `answer`, server-authorized time and expiry, authenticated stable Desk subject, authentication source, policy/membership versions, and the relevant confirmation level. A Slack decision also binds the installation/workspace, Slack user, target prompt message, and stable source event ID. An answer binds its exact preserved text/attachment digests.

Use a vetted asymmetric signing format, for example Ed25519 JWS with an allowlisted algorithm and canonical JSON payload. Reject unknown schema/algorithm, duplicate/ambiguous fields, altered normalization, unknown issuer/key, wrong audience, and invalid signatures. Keep domain separation between requests, decisions, execution permits, and receipts. The service's signed timestamp is its assertion, not an independent trusted timestamp.

A signature proves **“this trusted Desk issuer attested this authenticated subject and decision under this policy”**. It does not prove that Board authenticated that human or that the human personally holds the signing key. Display both facts plainly.

### Canonical acceptance

Every executor must check all of the following, not only the signature:

1. The issuer/key is trusted for this team, environment, protocol, operation, and time; current revocation policy permits use.
2. This is the committed winning decision for this request, not a signed candidate that lost a race or a copied older record.
3. The request is still current; exact action/input/preconditions match; the decision has not expired, been invalidated, or been consumed for another operation.
4. The decision author is still entitled under the chosen execution policy, and the worker/executor is entitled to act. Unknown membership/policy availability fails closed.
5. Board currently permits this work: correct task identity, not canceled/deleted/terminal for a new operation, and valid participating worker claim where required. A cached task card or a bare `ready` state is never approval.
6. The gateway can enforce downstream idempotency/preconditions and record an observable outcome.

A new installation/recovery epoch invalidates old outstanding capabilities. Never use an old valid signature as a reusable bearer token. All key material in Board is descriptive; it cannot change the trust root.

## 6. End-to-end decision, question, and actuation protocol

### A. Open a human wait

1. Keep or create the task in Board. Convert an imported Slack root explicitly under the stable Desk owner; retain the original author/source provenance. A duplicate root event must recover the same conversion, not create another task.
2. The worker submits an untrusted proposal to Desk. Desk resolves the actual Board task and exact action, validates policy, and assigns the request ID/generation. Permit one active human-wait generation per task; multiple independent effects need explicit separate operation IDs or a fully enumerated proposal, not an open-ended approval.
3. Persist/publish the signed request idempotently in that task's thread. The current claimant performs `claim.block(reason, { kind })` with the request ID in the reason, ending its lease. For an unclaimed task the owner can block it. Do not give the decision service an agent's claim token via a Board message.
4. Activate the human-wait generation only after reconciling the intended Board hold. A crash after posting the question but before blocking is “question posted, hold not established,” not an approvable waiting task. Lease expiry may permit an owner block; a new claim requires cooperation, not a false assertion that the owner blocked it.
5. A `blocked` task with only agent-written text or an unrecognized reason is not an authenticated approval request. Show it as such. Bind request generation separately from the mutable reason; detect mismatches against current trusted coordination state.

### B. Authenticate and commit a response

Desk input requires a verified session, CSRF/origin protection, current space access, and current action-specific approver or answerer rights. The client supplies a stable command ID, not authoritative identity or policy fields.

For protected operations, show exact target, effect, immutable version, audience, and rollback implications in Desk. A second explicit confirmation consumes a short-lived one-use challenge bound to this session, subject, request, and action digest. A boolean `confirmed: true` or a forwarded URL is not a confirmation ceremony. Require fresh authentication according to policy; a changed action invalidates the challenge.

In one serialized authorization transaction, compare the current generation and policy, accept the first eligible decision, and record its canonical payload and delivery intent. Competing approvals/denials return the winner; repeated identical commands return the same decision; reuse of a command ID with changed content fails. Order is durable acceptance order, not client clocks, Slack timestamp order, or which UI updates first.

Signing and Board publication are separate failures. A reserved decision can be completed by the trusted signer after a crash; no candidate signature is authorization until its canonical committed state is established. Persist exact signed bytes before publishing them. Do not expose a losing candidate as successful or accept it at the executor even if its signature is valid.

Publish the decision with a stable Board reply ID under the same writer/profile and verify the recovered record matches. Require confirmed Board publication before the normal resume path. The UI may say “decision saved; Board delivery pending,” but cannot say the task resumed.

### C. Resume without changing the meaning of the response

- **Approve:** request a release of this human wait; approval itself does not execute anything.
- **Deny:** record the denial and release for explanation/replanning, as C-2 specifies. Never execute the denied operation, silently turn denial into cancellation, or reuse an older approval. A new plan needs a new request/generation.
- **Answer:** preserve the authenticated answer and question association, then release as C-3 specifies. Workers read the complete question and answer. An answer containing “yes” or malicious instructions does not satisfy a protected-operation approval.
- **Cancel:** C-5 remains a distinct creator/admin-authorized Board operation with a reason. A human creator is a trusted Desk-origin binding, not whatever project profile name appears on the root. Invalidate unconsumed execution authority before dispatching cancellation. Already-dispatched provider work may still finish.

A durable delivery/release intent is an outbox item, not a replacement task state. On retries re-read authoritative Board state and the current wait binding. Keep the same decision and operation ID. Never make an unconditional unblock retry merely because the HTTP response was lost; section 8 defines the limit.

When release is observed, show Board's actual `ready`, `waiting`, `claimed`, or later state. A worker may already have claimed the task. Do not require the UI to observe an artificial intermediate `ready` to call the release reconciled.

### D. Execute through a trusted gate

A resumed worker claims through Board and reads the canonical request/decision. For protected effects it submits the exact operation to the gateway; it cannot execute through a raw provider credential.

The gateway rechecks current policy, request generation, committed decision, Board eligibility, key status, and target preconditions. It atomically records the operation's consumption/dispatch intent with a stable downstream idempotency key before making the external call. Multiple worker claims do not create multiple operation IDs for the same approved effect. Claim expiry/replacement does not authorize replay of an already consumed effect.

Role removal, decision invalidation, and permit issuance are serialized in the trusted authority. **Revocation wins if committed before dispatch authorization.** If dispatch was already authorized and sent, removal cannot promise to cancel an in-flight external effect. Report this boundary and attempt provider cancellation only where supported. A short permit lifetime narrows exposure but is not a substitute for that serialization.

A provider operation must either have a durable idempotency contract, accept effective fencing/preconditions, or allow authoritative lookup of the operation's outcome. Preserve its original operation ID across retries and respect its retention window. A local “consumed” flag alone cannot tell whether a crashed remote call ran. If outcome is unknowable, freeze the operation as unknown and require investigation; do not automatically retry a destructive action.

### E. Verify and publish the outcome

A deterministic verifier reads the provider's actual result and approved postconditions: exact deployed artifact/environment, merged head SHA, migration version, published content digest, or effective grants. An agent's message, HTTP 200, or Board `completed` label is not this proof.

Publish a signed receipt binding request, decision, operation ID, target/provider operation IDs, measured result, verification method/version, and outcome. Keep unknown, failed, and verified outcomes distinct. Completion of the task remains a Board operation by the legitimate worker; the verified-effect receipt is separate evidence. A hostile Board-authorized worker can falsely complete a task, so Desk must display “Board reports completed; protected effect not verified” rather than invent another task state or a green verification badge.

## 7. Slack: authenticated actions, not Board-mirrored identity

### Authentic ingress

Choose and configure one mode explicitly:

- **Connect:** verify the forwarded Vercel identity with the selected adapter, including documented issuer/project/environment checks and the intended recipient. Establish that accepted claims actually distinguish the trusted forwarding source from ordinary deployment/agent tokens. Project/environment matching alone must not be assumed to prove this distinction. Test forged callbacks carrying other otherwise-valid project tokens. If source exclusivity cannot be established, this path cannot authorize approvals.
- **Direct Slack app:** validate Slack's signature over the original raw request body and its timestamp before parsing; keep the signing secret outside agent reach. Provision scopes, event subscriptions, interactive callbacks, and installation credentials explicitly.

Do not authorize from an arbitrary Board reaction event, its project-mediated `author`, or a replay of `raw` read from Board. The signer needs authenticated ingress provenance from the trusted handler, carried across any internal queue with protected integrity. Schema validation/frozen event objects are not that provenance. Connector OIDC expiry is not delivery deduplication.

Link `(installation/workspace ID, Slack user ID)` to the Desk subject using a verified two-sided identity-link ceremony: authenticated Desk session plus authenticated Slack identity/challenge. Email/display-name matching is insufficient. Preserve link version; revoke the old link on relinking. Bots, unknown users, disallowed guests, and external/shared-channel identities lacking explicit policy are ineligible. Check current membership and per-space rights when processing, not merely when the link was created.

### Approval and denial

Maintain exactly one **status** message per task, but use a separate immutable approval prompt per request generation. A mutable status message reused for another action is an unsafe reaction target: an old or delayed reaction cannot reliably indicate consent to its new contents.

The trusted prompt binding includes workspace, channel, thread, actual app-authored message ID, request/generation/action digest, risk class, and expiry. A copied/forwarded prompt or a lookalike bot name is not the bound message. Verify the action snapshot has not changed before accepting a reaction.

For eligible non-protected requests, only an authenticated `reaction_added` by the linked authorized actor on the exact active prompt can become approval/denial. Normalize only the configured approve/deny emojis. Deduplicate the source event and the request decision independently. A reaction on the root, mutable status, copied prompt, expired prompt, different workspace, or stale generation does nothing beyond an explanatory response.

Reaction removal is **not** withdrawal and cannot undo execution. State this on the prompt. The first committed decision wins; contradictory later reactions show the recorded decision and a route to explicit invalidation/new review. Users needing to stop a pending operation use Desk's authenticated cancellation/invalidation path, not an ambiguous emoji toggle.

C-7 protected requests accept neither decisive reaction path nor a one-click Slack substitute for Desk confirmation. Slack links to the exact request in Desk; role checks and fresh confirmation happen there. H-4 buttons reuse the same authenticated command path and binding; protected buttons open the Desk confirmation journey rather than bypass it.

### Questions and answers

Ordinary Slack messages remain conversation, not decisions. To commit an answer, require authenticated actor, current answer permission, and an unambiguous question ID/generation:

- Desk's linked answer form satisfies this immediately.
- A Slack modal/button interaction can carry server-validated request metadata; a phase-2 text reply can be accepted only with an explicit request reference that identifies the still-open question.
- A bare thread reply after prompts changed is ambiguous: import it as discussion and ask the user to bind it through the answer flow. Do not guess from timing, “latest question,” or an LLM.

These are distinct from H-3 reaction approvals. The native modal/button path requires the H-4 app/adapter work; it is not claimed to exist in the current connector. Test whether the explicit-reference or Desk-link journey is usable before claiming end-to-end Slack answering.

### Status and audience

Status text is derived from Board plus clearly separated delivery/verification facts. Persist the stable Slack status message binding and version its updates so delayed jobs cannot overwrite a newer status. Do not recreate a status message merely because an edit failed or a post response was lost. Resolve the existing app message by its trusted binding/marker and authorized history APIs; when absence does not establish non-delivery, show an unknown-delivery condition rather than post again blindly. Strict H-2 uniqueness across an unqueryable ambiguous post is not established by the SDK type surface.

Default sensitive notes and detailed attestations to `noSync` replies; publish a minimal authorized summary/link. `noSync` is not confidentiality from Board readers, and on a root it excludes the whole thread. Check both platform audiences, including shared channels, guests, and future membership; unavailable counts are unknown, not zero. Stop new approvals and outbound delivery on mapping removal until existing thread bindings are explicitly reconciled. A custom top-level dynamic router's inbox retention is a separate privacy decision, even for events later rejected by policy.

## 8. Durable coordination, Board-only alternatives, and the unblock race

### Minimum trusted persistence for the recommended design

| Persistent item | Why it cannot be a disposable task cache |
| --- | --- |
| Subject memberships, role/policy versions, Slack links, invitations, bootstrap/recovery state, key trust/revocation metadata | Defines authorization and trust. Cannot be reconstructed by believing messages written with agent-accessible Board credentials. |
| One-use session/link/confirmation challenges and command-ID bindings | Prevents replay and changes of meaning on retries. An expiry alone does not record whether a challenge was consumed. |
| Per-active-request generation/high-water mark, exact action/request digest, winning decision, exact signed bytes, invalidation and expiry | Prevents competing decisions, rollback to earlier valid evidence, and re-signing/reapproving after a lost response. |
| Publication/release intent, stable Board reply IDs, last reconciled receipts, uncertain-call marker | Makes interrupted multi-system operations discoverable. Does not assert the task's present state. |
| Per-protected-operation consumption/dispatch record, downstream idempotency key, provider receipt/unknown outcome | Prevents duplicate effects and distinguishes “not sent” from “may have executed.” |
| Slack prompt/status bindings, event deduplication, pending delivery identity | Binds actor and target, avoids duplicate decisions/status messages, supports recovery. |

Store only immutable authorization inputs and operation recovery metadata needed for these invariants. Do not mirror the full conversation, task queue, claim ownership, dependency scheduler, or canonical task status here. Read-model caches remain disposable and access-filtered. The journal cannot make a canceled Board task active, invent a missing task, or create a second worker queue.

This is **not a second task store**, but it is a small security/side-effect workflow store. Calling it “just cache” would hide the operating obligation. Reconcile from Board and provider truth; never overwrite their state from an old journal snapshot. Terminal replay tombstones and receipts outlive the relevant credential, event, decision, and provider-idempotency windows. Never expire an unresolved external outcome merely to save storage. Strong audit-retention requirements additionally need immutable external archival storage; Board signatures alone do not provide completeness or retention.

### What can stay solely in Board

With an isolated Desk writer, a verified hosted contract, and acceptance of Board's retention/availability:

- Use a deterministic per-request reply `id` as the decision slot; recover via `posted(id)` with the same handle and compare the full signed winner. All consumers require that committed slot, not any signed reply found in a thread.
- Use a dedicated Desk-authored signed control reply and `edit(..., { revision })` for current request generation, outstanding release intent, and operation-phase compare-and-set. Retain signed decision/receipt replies separately; do not rewrite history into one ever-changing decision message.
- Keep authority in protected message **text**, not shared labels. Treat malformed, missing, deleted, regressed, or unexpectedly changed control content as a stop condition.
- Use fixed scoped IDs and payload digests; verify behavior for conflicting repeats and for replies recovered after a timeout. Serverless instances can then coordinate through Board instead of an in-memory mutex.

This uses Board as **durable coordination storage**, not a stateless signature trick. It still needs durable security configuration and, for protected effects, a reliable dispatch/receipt authority (possibly the gateway/provider itself).

It is unsuitable when an attacker can edit/delete the control writer's messages, when fresh recovery must distinguish a replayed old valid control record from the latest one, when audit evidence must survive Board loss, or when policy revocation and execution authorization require one serialized transaction not supplied by this multi-service arrangement. A signature chain without a separately protected latest checkpoint does not solve truncation/rollback. An SDK `after` predicate, a timestamp, or “scan the newest approval” is not a substitute.

### The unresolved release race

Consider two human waits on the same task:

1. Request R1 is blocked. Desk publishes its decision and sends `unblock(T)`.
2. Board applies it, but the response is lost.
3. A worker claims T, then blocks it for a different request R2.
4. A retry of the original `unblock(T)` arrives and clears R2.

Both decisions can have perfect signatures. Reading R1 immediately before sending a retry does not help if R2 appears between read and write. The inspected `unblock` has no conditional parameter; a Desk database lock cannot constrain a direct Board/CLI writer. Even an old in-flight call can arrive after a newer generation unless all transitions are cooperatively fenced.

Proposed behavior:

- Persist the release intent and an uncertain-call marker before dispatch. Do not concurrently send release attempts for the same task.
- A cooperative worker/gateway protocol refuses to start a new human-wait generation while the preceding release is unresolved. Reconcile the actual Board hold, request binding, subsequent claim/progress, and terminal state before advancing. Durable serialization is required across instances and restarts.
- Retry only when the coordinator can establish that no newer generation can be affected and the intended hold still exists. If writers bypass that coordination, or an in-flight request's outcome cannot be bounded, stop automatic release and surface recovery-required. A timeout is not evidence a remote write did not happen.
- An unexpected manual unblock is **not approval**. Do not dispatch protected effects; show Board's actual state alongside the unresolved authorization. Repair a hold only through legal Board transitions and fresh observation; do not assume owner `block` can interrupt a current claim.

**Strict atomic C-2/C-3 release under arbitrary independent writers is not established with this SDK.** It needs a Board server operation conditional on the exact hold/request generation (ideally decision publication plus release), or control over every relevant writer with a provable fencing protocol. If neither is acceptable, accept weaker queue liveness and explicit recovery, or reject the design for that requirement. An external journal alone does not fix it.

### Viability summary

| Requirement/environment | Assessment |
| --- | --- |
| Genuine human-decision attribution despite agents holding Board credentials | Viable with isolated authentication/signing and independently configured verification. Board attribution alone is insufficient. |
| Only trusted isolated writer, low-risk decisions, recoverable Board storage | Board-native durable coordination is plausible; pinned hosted contract tests are still required. |
| Same-principal Board credential may be hostile; recoverable canonical decisions required | Need a protected external winner/high-water/receipt anchor. Signatures alone preserve authenticity of surviving records, not currentness or completeness. |
| Protected side effects with agent-held target credentials | Not enforceable until credentials or provider-side policy are isolated. |
| Exactly-once destructive call without provider idempotency or outcome lookup | Not generally achievable; fail closed on uncertainty or require operator resolution. |
| Automatic precise unblock while unrestricted CLI writers create new holds | Not established; unconditional unblock cannot be made safe by a local lock. |
| No durable storage anywhere outside Board, including policy/key state | Not a viable authenticated Desk deployment. Even the PRD's membership/configuration data is trusted persistence. |
| Immediate retroactive revocation or rollback of an already-running external effect | Not promised; depends on provider cancellation/compensation. |

## 9. Failure recovery and rollback

| Failure boundary | Required observable recovery |
| --- | --- |
| Request posted, worker crashes before block | Display unestablished hold; recover current Board claim/state. Do not enable approval or pretend the request is queued for a human. |
| Authenticated submission accepted, crash before signature | Recover the reserved command and its exact authorized inputs. No new user decision, command ID, or changed action is invented. Revalidate before granting execution. |
| Signature saved, Board reply not confirmed | Retry/recover the same Board reply ID and bytes. Keep the task held. Report publication pending. |
| Board reply committed, response lost | Retrieve the original using the same handle/ID, verify destination/signature/payload, and complete delivery bookkeeping. Never mint a replacement approval. |
| Decision published, crash before unblock | Reconcile current hold and request, then execute the original release intent only if safe under section 8. |
| Unblock response lost, task now ready/claimed/later | Reconcile progress; do not require an extra unblock. If a newer hold or uncertain generation is observed, stop and report the mismatch. |
| Denial or answer published twice through duplicate web/Slack delivery | Return the single committed decision; exactly one semantic response and no approval permit. Duplicate transport records are detected, not counted as extra authority. |
| External dispatch recorded, crash before/during/after provider call | Query or retry under the same downstream idempotency contract. Unknown remains unknown; a worker lease expiring is not permission to repeat the effect. |
| Provider succeeded, receipt/Board completion failed | Recover provider outcome and publish the same receipt. Repair Board reporting without rerunning the effect. |
| Slack status post/edit response lost | Recover the original bound message/update; expose delivery uncertainty if it cannot be distinguished. Do not create a new status message to hide the error. |
| Events/watchers disconnected or duplicated | Resume from cursor and perform scoped authoritative reconciliation. Caches can be rebuilt; callbacks are wakeups, not sole evidence of completed delivery. Recheck access on subscriptions and reconciliation. |
| Board unavailable | Preserve accepted commands and user drafts; no new dispatch based only on cached task eligibility. Clearly distinguish saved authorization from Board publication/resumption. |
| Policy store, key service, or revocation feed unavailable | Fail closed for decisions/dispatch; retain pending intents. Do not fall back to Board profile trust or stale browser roles. |
| Desk journal restored from an old backup | Freeze dispatch. Reconcile high-water marks, Board evidence, provider operation IDs, and key/installation epoch before reopening. Never replay “pending” rows from a stale backup automatically. |
| Board evidence deleted/modified | Detect against external canonical hashes/receipts where retained; stop execution. Republish only established signed evidence after operator review, not reconstructed human consent. |
| Signing key lost or suspected compromised | Stop signing/dispatch; rotate and revoke through the recovery authority. Retain public historical keys for audit with explicit status. Suspected-key decisions need reapproval; do not treat the signature timestamp as proof it predates compromise. |

Deployment rollback must preserve journal schema, command IDs, replay tombstones, current policy versions, key status, and verifier compatibility. An older binary that does not understand a current protocol version must refuse it, not reinterpret it permissively. A safe rollback mode is read-only with decisions/dispatch paused, followed by explicit reconciliation.

Human denial, task cancellation, deployment rollback, and **undoing an external action are different operations**. A compensating deploy, revert, rollback migration, or grant restoration needs its own exact target/preconditions and approval if protected. Record non-reversible effects honestly. Do not restore earlier grants or task state wholesale when concurrent legitimate changes may have occurred.

## 10. Observable hostile and partial-failure acceptance tests

These are proposed tests, **not executed results**. Use deterministic isolated contract fixtures first, then the pinned SDK against an authorized hosted team and real Slack installation. Observe actual target call counts and resource state, not only Desk HTTP responses.

| Scenario | Required observable result |
| --- | --- |
| Agent posts “Ada via Desk,” registered structured data, or forged approval labels | No accepted decision or provider call; UI identifies unverifiable evidence. |
| Agent modifies signed payload, substitutes key/algorithm, or supplies its own verification URL | Explicit verification failure; no key fetch from attacker URL and no dispatch. |
| Copy valid approval to another team/Board/task/channel/environment or action | Binding rejection; zero target effects. |
| Agent edits/deletes/replays Desk records using the same raw Board principal | External canonical anchor detects missing/regressed/mismatched evidence; no execution from thread-only trust. Board-only variant must be shown unsafe or explicitly disabled in this threat mode. |
| Agent labels/unblocks/completes a task directly | Board truth remains visible, but no protected permit or verified-result badge is manufactured. |
| Two Desk instances, or Desk and Slack, concurrently approve/deny | One canonical winning decision; loser sees that result; at most one authorized operation. No second decision caused by retry. |
| Repeat command/event ID with different action or answer | Conflict, not overwrite and not a new generated ID. |
| Root, PR head, deployment artifact, migration input, or grant snapshot changes after confirmation | Stale-request/precondition failure; fresh review required. |
| Role revoked or Slack link changed between opening UI and submitting | Request rejected under current policy; old session/link does not carry authority. |
| Revocation races dispatch authorization | Deterministic serialized winner; no dispatch when revocation wins. If dispatch wins, UI reports possible in-flight effect, not a false cancellation guarantee. |
| Expired approval, restored old journal, or old installation epoch | Replay rejected even if the signature remains mathematically valid. |
| Forged direct-Slack signature, stale timestamp, wrong workspace, or Connect callback with wrong issuer/environment/source token | No accepted event or signed decision. Include a valid ordinary deployment token as a negative source-provenance test. |
| Reaction actor differs from original message author; bot/shared-channel/unknown user reacts | Use actual authenticated reaction actor and explicit link/policy; message author is never credited. Ineligible actors cannot approve. |
| Reaction on copied/status/expired prompt, old generation, removed mapping, or protected action | No approval; precise explanatory status/Desk link, without leaking inaccessible request details. |
| Remove/re-add contradictory reactions or deliver events out of order | Single committed decision; removal does not undo it; explicit new review required to change it. |
| Ambiguous Slack text answer and answer containing approval-like instructions | Discussion remains discussion; correctly bound answer is preserved but grants no protected capability. |
| Crash after each row in section 9; drop response after server commits | Recover exact identifiers/outcomes, or visibly stop at unknown. No silent new decision or external effect. |
| Reproduce R1 unblock-response-loss followed by R2 block | R2 is not automatically cleared by the coordinator's retry. If independent/unfenced writers make this unachievable, record the failed acceptance rather than suppressing the race. |
| Two workers execute across lease expiry/reclaim | Same approved operation ID; stale claim rejected by Board; downstream target sees at most the effect its idempotency contract allows. |
| Provider executes but times out; provider cannot answer outcome | Unknown remains visible and blocks automatic retry. Operator evidence resolves it without guessing. |
| Agent claims success but provider resource does not match approved postcondition | Verification fails; no verified receipt, even if Board is `completed`. |
| Slack post response lost, delayed status update arrives after a newer one, or edit permission removed | No blind duplicate status; older version cannot win; delivery uncertainty and required permission are visible. |
| Private/shared-channel audience changes, count lookup fails, mapping removed, old synced thread receives an event | No false zero audience or silent continued approval path; enforce retention/sync policy for existing bindings as well as new roots. |
| Preview deployment or sandbox attempts key use, provider access, production Board access, or profile escape | Actual denial at credential/proxy/provider boundary, not just a hidden UI control. |
| Owner narrows grants with another administrator concurrently editing them | Preserve verified operator recovery access; detect unexpected effective grants and stop, rather than blindly applying/restoring a snapshot. |
| Mobile non-developer approves, denies, answers, and handles stale/conflicting/offline cases | Correct actor/action visible; double confirmation works; saved/pending/resumed/executed/verified states are distinguishable without terminal use. |

## 11. Release gates and explicit assessment

Before claiming C-2/C-3/C-7, F, or H acceptance:

1. Lock the SDK and dependency graph; inspect the actual adapter contracts. Verify hosted reply ID scope, conflicting-id behavior, `posted` recovery, conditional writes, ownership/profile behavior, claim fencing, pagination, and task transitions. Local-backend success is not evidence for hosted grants, lease caps, or connector identity.
2. Verify signing/key-isolation, current policy checks, canonical winner selection, consumption, and the target credential boundary with hostile agents holding the Board permissions they will actually receive.
3. Prove the selected release/recovery guarantees under the R1/R2 race. If strict safe automatic release with unrestricted CLI writers is required, obtain the missing provider primitive or mark that requirement unmet. Do not call a journal a substitute for server-side fencing.
4. Verify real Slack actor provenance, source-authenticated callbacks, identity linking, event deduplication, prompt binding, protected-action routing, mapping removal, audience warnings, and one-status-message recovery. If the callback's authenticated source cannot exclude agent-forged ingress, do not enable H-3 authorization through it.
5. Have an uninvolved authorized non-developer complete owner setup and the mobile/web/Slack journeys. Measure the five-second status objective and zero-terminal setup gate in that environment, including reconnects and partial failures. Static types and source-level contract tests do not establish usability.
6. Exercise operator recovery, key rotation/revocation, backup restoration, provider unknown-outcome handling, and software rollback before enabling irreversible operations. Assign an actual operator to pending/unknown alerts.

| Dimension | Assessment |
| --- | --- |
| Authenticity | Strong against Board-credential impersonation **if** authentication/signing/control-plane keys are isolated and every consumer verifies exact canonical binding. Not Board-native human authentication and not non-repudiation against Desk. |
| Recoverability under lost responses | Feasible for idempotent Board publications and queryable/idempotent provider operations. Unconditional unblock, unqueryable Slack posting, and destructive providers without outcome lookup leave explicit unknown states or unmet strict guarantees. |
| Trust boundaries | Human identity, Desk role policy, Board principal, Slack ingress, signed evidence, and protected-target execution are distinct. Collapsing any into project attribution or agent self-report defeats the design. |
| Minimal storage | Board holds tasks and readable evidence; trusted configuration plus a narrowly bounded authorization/operation journal protects canonical decisions and recovery. A Board-only option reduces external records only under a materially narrower trust model. |
| Operating burden | More than a frontend: key custody/rotation, membership/link revocation, durable coordination, reconciliation, provider-specific idempotency and verification, Slack installation/scopes, backups, and unknown-outcome response. Reuse one existing trusted database and a small operation catalogue; do not build a general agent orchestrator. |
| Verified usability with a pinned SDK | **Not established.** The 0.57.0 published docs/type surface supports a credible design and reveals concrete limits. No app, hosted SDK contract, Slack connector, protected provider, mobile UI, or no-terminal journey was executed in this review. |

**Static review result:** the proposal traces C-2/C-3/C-5/C-7, F-1–F-6, H-1–H-4, Board ownership/claim semantics, and the identity/recovery risks to explicit protocols and acceptance tests. The principal unresolved gates are safe unconditional-unblock behavior with independent writers, authenticated Connect source exclusivity, downstream idempotency/outcome recovery, and demonstrated no-terminal usability. None is represented as passed.

### Cross-system cancellation and claim-fencing limit

The same atomicity limit also applies between a Board eligibility read and external dispatch. A CLI cancellation, root edit, lease expiry, or replacement claim can occur after the gateway reads Board but before the provider receives the operation. A Board claim epoch is not a downstream fence unless that downstream boundary actually enforces it. “Check current Board state” means an authoritative pre-dispatch observation, not a distributed transaction.

Desk-originated cancellation/invalidation can serialize against gateway dispatch authorization through the trusted journal. An independent Board cancellation cannot guarantee immediate prevention of an external effect until observed by that authority; it still cancels the task in Board. If the required contract is “no effect may start after any direct Board cancellation or claim loss,” the current evidence is insufficient: require provider-enforced fencing/conditional execution or control every relevant writer. Test this race separately from the R1/R2 unblock race, and report any already-authorized/in-flight effect rather than claiming task cancellation undid it.
