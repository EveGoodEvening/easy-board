# Board Desk approval journal: architecture evidence and proposal

Date: 2026-11-28. Status: **PROPOSE; not implemented or runtime-verified.**

Scope: independent design from [provider evidence](board-desk-provider-evidence.md), [PRD](../../research/fable-5.2-max/board-desk/prd.md) sections C/F/H, its key flows and architecture, and the published Board package sources cited below. No other proposal was consulted. No application, test, deployment, browser, or credentialed integration was run. Only this evidence file was written; no ledger or implementation was changed.

Evidence labels: **Static evidence** means published documentation/declarations inspected, not observed hosted behavior. **Proposal** means a design choice. **Unverified gate** means evidence required before claiming the requirement works. Claims about security properties below are conditional on the stated threat assumptions.

## 1. Recommendation and hard limits

**Proposal:** one independently protected, transactional Desk decision journal; an outbox in the same database; an authenticated online authority query; and a trusted, narrowly scoped actuator that checks that authority before performing a protected external operation. Board remains the sole authority for task existence, ownership, state, claims, dependencies, and completion. Board and Slack approval messages are projections of a decision, never authorization credentials.

The journal answers **who authorized exactly what, and whether that authorization can still be used**. Board answers **what task exists and where it stands**. The target system answers **whether the external effect occurred**. None substitutes for another.

Three non-negotiable limitations:

1. A verified Vercel login does not create a Board human principal. An agent can hold a Board credential, potentially even the same underlying project principal as an apparent Desk author. A project-authored block, profile, label, reaction, or Board inbox event cannot alone prove human authorization.
2. A journal cannot constrain an agent that already possesses independent production deployment, merge, publishing, database, or equivalent administrator credentials. Remove or constrain those capabilities at the target, or describe Desk approvals as advisory for that agent. An instruction to the model to check approval is not enforcement.
3. Published `@vercel/board@0.57.0` exposes `tasks.unblock(id)` without an expected hold generation, revision, or idempotency argument. Therefore a local transaction/outbox cannot make `reply` plus `unblock` atomic or guarantee generation-safe unblock under arbitrary direct-CLI concurrency. It can recover the decision and reply, expose ambiguity, and preserve protected-action safety. It must not claim fully automatic, exactly-once task resumption.

The last limitation is material to C-2/C-3, not a reason to hide them or declare them complete. A strict guarantee that an old resume can never lift a newer hold requires an upstream conditional task transition, or an explicitly accepted restriction that all relevant writers are mediated. The PRD currently permits independent CLI agents; this proposal does not silently remove that ability.

## 2. Pinned SDK evidence

**Candidate pin:** `@vercel/board` **0.57.0**, not `^0.57.0`, with lockfile integrity when implemented. Its [published package manifest](https://unpkg.com/@vercel/board@0.57.0/package.json) requires Node `>=22.18`. This differs from the provider evidence's 0.50.0 web-reference contract; do not combine their signatures indiscriminately. A complete Slack/Connect dependency lockfile has not been selected or tested here.

| Inspected 0.57.0 contract | Consequence for this design |
| --- | --- |
| [Client declarations](https://unpkg.com/@vercel/board@0.57.0/dist/client-B0DGOt7P.d.mts): `reply(thread, { text, labels?, noSync?, id?, after? })`; `posted(id)` | Give each decision projection a persistent client ID. Recover a lost response by retrieving/retrying that same write, not by scanning text for an approval. |
| [Packaged messages documentation](https://unpkg.com/@vercel/board@0.57.0/docs/01-board/04-messages.md): identical ID/write returns the original; changed write gives `duplicate_id`; handle IDs are principal-scoped | Keep the posting principal and exact payload stable across retries and deployments. Someone with that same principal remains inside this collision/tampering boundary; compare the recovered payload with the journal. |
| Client declarations: `reply.after` fences only the newest message; `edit`/`delete` take message `revision`; `label` takes conditional values | None atomically fences a subsequent `unblock`. A label compare-and-set followed by unblock is still two operations. |
| Client declarations: `tasks.unblock(id)`; [packaged tasks documentation](https://unpkg.com/@vercel/board@0.57.0/docs/01-board/11-tasks.md) shows a repeat on an unblocked task doing nothing | This is not idempotency across a later block of the same task: an old retry can lift that new block. No public expected-generation argument was found in this inspected signature. |
| Task documentation: owner/channel manager controls unblock/cancel/reopen; profiles own their own tasks, while the unprofiled principal can act on its profiles' tasks | Use one stable, unprofiled Desk task owner. Preserve human provenance separately. Do not depend on per-human profiles for mutation authority. |
| Tasks have claim epochs/tokens; claim-bound writes fail after claim loss; hosted claims cap at five minutes | Use Board leases, not a Desk work queue. A claim fence is not a fence for owner `unblock`, or for external provider effects. Message revisions change on edits/deletes, not on all task changes. |
| `tasks.create({ re: threadId }, input?)` converts an existing thread; unblock can yield `waiting` rather than `ready` while dependencies remain | Explicitly convert authorized Slack roots under Desk ownership. Render the actual Board result, not an assumed ready state. |
| [Packaged Slack declarations](https://unpkg.com/@vercel/board@0.57.0/dist/sync-slack.d.mts) expose reaction `author`, `message`, `emoji`, `added`, `id`, `key`, `raw` | Actor data is available in this release's type contract. It is not itself proof of an authenticated Slack delivery. |
| [Packaged sync documentation](https://unpkg.com/@vercel/board@0.57.0/docs/02-sync/02-functions.md): stable event ID; custom side effects need their own idempotency; top-level custom routing retains all app events | Deduplicate decisions independently; preserve authenticated ingress provenance outside Board. Restrict inbox admission and current mappings, including already-synced threads. |
| Client declarations expose `inboxPush` and `syncImport` as well as normal message APIs | Do not infer Slack authenticity from the presence of a raw event in Board. Effective permission checks matter, and an agent may have `sync` under existing broad grants. |
| Client declarations: `createGrants` is atomic for its batch; grant writes have lockout checks; `explain` for others requires `manage` at `*` | Reuse provider anti-lockout capabilities for F-4, but verify effective permissions and recovery identity. Do not confuse these grant transactions with task/reply transactions. |

These are **static compatibility observations**, not a passing SDK integration test. Hosted idempotency retention/tombstones, production task ownership, actual connector provenance, and remote side-effect recovery still need the tests in section 13.

## 3. Threat assumptions and trust boundaries

### Attacker capabilities in scope

Assume an agent, malicious Board writer, or compromised Slack participant can:

- Read, post, label, react, edit its own messages, and exercise whatever task/sync rights its real Board credential grants; spoof display names and project-mediated human profiles.
- Copy authentic approval text to another task, replay event IDs or old decisions, edit an action after review, race approve against deny, and inject instructions into threads, attachments, or question answers.
- Trigger duplicate, delayed, reordered, or missing deliveries; disconnect clients; exploit a worker crash before or after every remote call.
- Possess a valid Desk session but lack approval rights, retain a session after role removal, or participate in a Slack Connect/shared channel without Desk membership.
- Bypass Desk to change Board task state. The journal must not convert those changes into authorization.

### Trusted computing base and exclusions

Trust the configured human identity provider, the verified Slack/Connect ingress boundary, Desk's deployed server code and production operators, the authority database, its credential/backup administration, the actuator, and the target provider's authenticated API. Trust Board to enforce its own protocol, not to identify the human behind project-mediated writes.

A compromise of Desk's decision-writing identity, production deploy permissions, database administrator, or actuator credentials can forge or execute approvals. Online queries and signatures made by that same compromised authority do not repair this. A valid click by a compromised human account is also outside a claim of human intent. Stronger insider/nonrepudiation requirements would need a different trust model, not cosmetic signatures.

Protected resource credentials must be inaccessible to agent tools, subprocess environments, sandboxes, build logs, repository contents, previews, and user browsers. If co-location in one Vercel project cannot enforce that separation, use a separate trusted actuator workload/project. That is a credential boundary, not a second task orchestrator. Merely naming an `as()` profile differently is never separation.

### Secret placement

| Material | Location and rule |
| --- | --- |
| Sign-in client secret, session encryption/signing keys | Production server secret storage. Browser receives a scoped, expiring Secure/HttpOnly session cookie; validate login state/nonce/PKCE as applicable, issuer/audience/expiry, CSRF and origin. Never log bearer material. |
| Board deployment credential | Trusted server or enforcing sandbox proxy only. Agents may have separate Board credentials, but no access to the journal or actuator follows from them. Preview/development must not inherit production authorization. |
| Slack signing secret, or Connect token-resolution credentials | Verified ingress only, according to the chosen installation mode. Validate the actual source, destination project/environment/audience, freshness and authenticated payload path; do not accept a generic project identity merely because it can call Board. |
| Journal database credentials | Separate roles for decision insertion, outbox delivery, read-only authority queries, migrations and backup administration. Outbox workers cannot manufacture human decisions. Immutable decision rows cannot be edited/deleted by runtime roles. |
| Actuator provider credentials | Trusted actuator only; least privilege per target/environment/action. Workers request a typed operation; they never receive the secret. |
| Audit/backup keys and recovery access | Managed secret/KMS and recovery administration outside agent-accessible deployments. No signing private key is embedded in Board/Slack. |

Every HTTP route, attachment, subscription and authority lookup rechecks tenant/space membership. Cache entries and event cursors are not access grants. Unknown, stale where freshness is required, or revoked identity/link/role fails closed.

## 4. Who authorizes what

- **Owner:** binds this installation to a team/Board, establishes the first Desk administrator, approves the initial Board grants and external audiences, sets per-space approvers, and controls recovery. This is not inferred from the first successful login.
- **Desk administrator:** manages the invited Desk roster and delegated policy within the owner's grant. Administrative status does not silently bypass a space's approval policy. Record policy changes as security events.
- **Approver:** an active Desk subject explicitly allowed for that space and action class at decision time, with required confirmation strength. A Board `post`/`label`/`manage` grant is not itself this entitlement.
- **Question respondent:** a subject allowed to answer that request, normally its authenticated creator or designated respondents. An answer is information, not authorization to perform a protected operation.
- **Creator/administrator for C-5:** may request cancellation with a nonempty reason. Establish creator identity from an authenticated creation receipt, never from a spoofable Board profile or display name.
- **Worker/agent:** may propose work and claim Board tasks within its real grant. It cannot approve itself through a Board write. A scoped worker identity may request execution of an already-approved exact operation, but that identity cannot record human decisions.
- **Actuator:** makes the final machine authorization check and performs the exact typed action. The worker is not the final enforcement point.

The permission intersection is: Desk subject policy **and** Desk's actual Board ability **and**, for actuation, the target provider's grant and current preconditions. Giving Desk access must not silently become guest access to every signed-in person. F-6 needs an explicit owner-enabled, space-scoped guest policy; default is deny.

Desk role revocations are effective through the authoritative database, not session expiry. Vercel login tokens do not establish current team membership. Until an actual directory/revocation integration is verified, Vercel team removal and Desk removal are separate operator actions; do not promise immediate cross-system revocation. If policy demands fresh upstream membership, require a bounded, verified entitlement lease and fail closed when it cannot be refreshed. A manually curated roster must be disclosed as such.

## 5. Minimal durable data, and why it is not another task store

**Proposal:** one managed transactional SQL database, using the same database for security configuration, decisions and outbox insertion. No new workflow engine, task queue, Redis authority, or model-decided approval store. A database-backed outbox worker plus a durable scheduled reconciliation trigger is enough; correctness must not depend on a single serverless invocation or watcher remaining alive.

Logical records can share tables; these are durability requirements, not a prescribed schema:

| Record | Minimum durable information |
| --- | --- |
| Installation/security configuration | Installation UUID, fixed team/Board identity, production environment, approved space mappings, owner/admin subjects, memberships/roles, policy revisions and revocation epochs; verified Slack workspace/install/user links and their revocations. |
| Authenticated creation provenance | Board task ID and original Desk subject/source receipt needed for creator-only operations. Not a copy of task state. |
| Decision request | Opaque request ID and generation; team/Board/channel/task/root identity; question or typed action; immutable canonical payload/digest; relevant source message IDs/revisions; expiry; risk classification; policy/handler versions. A per-task active authorization pointer prevents two Desk-controlled requests occupying the same decision slot. |
| Decision/security events | Immutable decision ID; request ID/generation/digest; approve/deny/answer; authenticated subject and identity origin; answer/reason as needed; server acceptance time; entitlement/confirmation evidence; scoped idempotency key and request digest; append-only supersession/revocation events. |
| Verified ingress receipt | Installation/workspace/event key, event/body digest, verified actor and target, verification mode/time, mapping/link revision and durable processing disposition. Retain enough evidence for audit without retaining unnecessary tokens or full raw payloads. |
| Outbox and delivery receipts | Unique decision/destination/operation key; exact immutable payload or reference; stable remote idempotency ID; dependency on reply delivery; attempts/backoff/last error; lease/fence; known/unknown remote result; Board message IDs and Slack message timestamps. |
| Protected effect record | Decision/action digest, stable effect ID, target resource/preconditions, dispatch authorization/revocation boundary, remote operation ID, reconciliation and verification evidence. No scheduling or ownership of Board work. |

The journal may retain a reviewed action/question snapshot and an answer because later Board edits must not change what the human saw or answered. That bounded security evidence is intentionally durable and may contain sensitive data: encrypt it, restrict access, document retention, and minimize projected content.

**Not stored authoritatively:** task state, task owner, worker assignment, lease expiry, dependency completion, task result, or a shadow list of tasks to execute. Board's read model remains disposable and reconstructible from Board. An outbox `pending` means a delivery is pending, not that a Board task is pending. An effect `verified` means a particular external operation was verified, not that the whole Board task completed.

Deleting the read cache is recoverable from Board. Deleting the decision journal is **not**: Board messages cannot reconstitute trusted human intent. After journal loss, existing tasks still exist in Board, but protected execution stops and unresolved approvals require recovery or new human decisions. This is a necessary amendment to the PRD's “only configuration and cache” architecture, not an attempt to call security records a cache.

For audit integrity, use append-only runtime permissions plus managed audit export/checkpoints into retention-protected storage under separate recovery administration. A hash chain stored only beside the rows can be rewritten with them; it is not independent tamper evidence. If that external audit anchoring is absent, describe the journal as access-controlled, not tamper-proof. Backups and checkpoints do not serve online approval decisions.

Retain consumed IDs/revocation tombstones for the full lifetime in which an old operation could be accepted. Expired approvals never become usable merely because their deduplication record aged out. Retention and database-restore procedures must preserve that property.

## 6. Decision protocol for Desk

### Bind what is being decided

An agent's proposal is untrusted input, whether supplied by Board reply or a scoped Desk proposal endpoint. The trusted controller validates and freezes a decision request. For an action, its canonical, versioned payload includes:

- Installation/team/Board/channel/task and request generation.
- Typed operation and exact resource IDs, repository/commit or artifact digest, environment, arguments, expected target version, and any destination/audience.
- Policy/action-handler version, risk class and expiry. Secret references identify an immutable version or permitted target; secrets themselves are not embedded.

Use a specified canonical encoding and digest, not free-text equivalence. Render the confirmation summary from that same typed payload. A changed commit, target, environment, argument, question, or relevant source revision requires a new generation and new decision. No approval of “whatever the agent decides next.” The action handler, not agent prose, determines whether an operation is protected.

For a question, bind the exact question and question version; an answer cannot later be cast as an action approval. Board root/reply edits, task cancellation/deletion, policy changes, or explicit request supersession invalidate use as appropriate. The server rereads relevant Board data before accepting a decision; it does not authorize from the event-fed UI cache.

A request becomes actionable only after its corresponding Board hold is observed. Include its opaque request ID in the request presentation/hold correlation. Persist observed Board epoch/block data and source revisions as evidence where available, but never claim they are an atomic Board hold-generation precondition. If registration or blocking crashes halfway, show the actual Board state and repair the missing request presentation; do not fabricate a hold in Desk.

### Commit a human decision

1. Authenticate the session and check CSRF/origin, current membership, space/action policy and request version. Derive subject/tenant from server state, not submitted author fields.
2. For C-7 and other configured protected operations, require a fresh **Desk-only** confirmation challenge bound to subject, session, request digest and expiry. The first click opens a concrete impact summary; the second consumes the single-use challenge. A stale page cannot confirm a changed action. This is two-step confirmation, not a claim of two-person approval or MFA.
3. In one database transaction, lock/compare the active request and relevant membership/policy revision; insert the immutable decision, idempotency receipt and required outbox jobs. Approval, denial, and answer compete on the same request-generation uniqueness constraint.
4. The first valid committed decision wins. An identical retry returns that decision. A conflicting body with the same key is rejected; a second different decision returns a conflict with the authoritative outcome. Do not resolve by Slack arrival timestamp or last-write-wins.
5. Return the persisted decision ID and delivery status. “Decision recorded; Board resume pending” is distinct from “Board is ready.” After a lost HTTP response, the client looks up the same authenticated submission/request, not invents a fresh decision.

Decision immutability does not mean permanent execution entitlement. Revocation/supersession is a new security event. Changing one's mind before dispatch invalidates the old authorization and requires a new request/decision for a different action; it does not edit history. No action already dispatched is represented as undone.

### Approve, deny and answer differ

- **Approve:** may authorize only the frozen action. Requeueing is not execution permission by itself.
- **Deny:** permanently denies this action generation. Publish the reason/outcome and resume the task for explanation, replanning or other non-denied work, as C-2 requires. Do not cancel the entire task unless separately authorized under C-5. Replanning needs a new approval before the denied effect can be attempted.
- **Answer:** record the exact question and answer, then resume as C-3 requires. Publish enough durable question/answer context for a successor worker; do not unblock first and hope the answer arrives later. Sensitive answers respect the approved Board/Slack audiences.

A structured record should carry schema version, decision ID, request ID/generation, action/question digest, authenticated Desk subject, origin, decision and server time, plus a fixed-origin Desk verification link. Render the actual project-mediated Board author separately. A registered Board schema improves parsing/validation but does not authenticate the human; registering it requires the documented privileged bootstrap. Never confer authority on a JSON fence alone.

## 7. Outbox ordering, crashes and separate reply/unblock

For each decision, the transaction creates an ordered **Board decision reply → task resume intent**. Slack acknowledgment/status projection is independently retryable and cannot grant permission. Unblocking waits for a recovered/verified Board reply receipt. Do not hold a database transaction open during network calls.

A worker lease and fencing counter serialize this outbox's own attempts. They cannot stop a stale worker's already-sent request at Board, because Board does not consume that fence. State this explicitly in recovery logic.

| Failure point | Required recovery and observable behavior |
| --- | --- |
| Before decision commit | No accepted decision/outbox exists. Retry with the same scoped submission key. UI does not claim approval. |
| Commit succeeded, response lost | Authenticated lookup/retry returns the same decision ID and disposition. Never ask the human to approve again merely to discover the outcome. |
| Decision committed, reply not yet sent | Outbox sends the frozen payload with its original principal and client ID. Board unavailability does not erase the decision. |
| Reply accepted, response/worker lost | Recover using `posted(id)` or the identical idempotent reply; compare binding/content with the journal. `duplicate_id`, an unexpected payload, or a deleted/altered projection is an integrity incident, not proof of approval. |
| Reply durable, crash before resume attempt | Fresh-read Board and the active request. If still the same eligible hold and no earlier ambiguous attempt exists, send the resume once; otherwise reconcile or mark stale. |
| Resume returns success, receipt not committed | Read current Board state and available task events. Record what is observed; do not assume another unblock is harmless. A later/new hold must not be treated as the old hold. |
| Resume outcome unknown, Board currently not blocked | No retry is needed to achieve the old wakeup. Record observed reconciliation without claiming this particular request caused the state. Respect terminal states and dependencies. |
| Resume outcome unknown, Board blocked | Could be the original hold or a new hold after the first unblock succeeded. Do not blindly retry. Show “decision recorded; resume outcome unknown,” preserve the audit trail, and require contextual reconciliation. |
| Decision/request superseded, membership revoked, or task changed before resume | Do not send the stale resume. Preserve the historical decision, publish a factual invalidation where authorized, and reevaluate the current Board task. |
| Slack publication or status update fails | Board decision and authority remain unchanged. Display projection failure and repair using the existing message identity; never manufacture another approval. |

### The ABA race cannot be repaired by SQL alone

Example: worker A sends unblock for request R1; Board applies it; the response is lost; a worker claims and blocks the same task for R2; A retries `unblock(taskId)` and releases R2. A read immediately before the retry, a Board label lock, `reply.after`, or a task-epoch observation does not make the check and unblock atomic. Even an original delayed request can arrive after another writer has advanced the task.

Serialize Desk-controlled request generations and outstanding deliveries to reduce races. Suspend automatic replay of ambiguous non-idempotent resumes. Never apply an old decision to R2. But direct CLI owners/managers and claim holders remain outside that serialization. A recovery operator cannot prove a timed-out remote write never happened merely by seeing a blocked task now.

Consequently, distinguish two guarantees:

- **Protected-effect safety:** holds despite an accidental/malicious unblock, because the actuator requires the currently valid exact authorization independently.
- **Perfect task-resume semantics:** not established with this SDK and unrestricted competing writers. Expose the discrepancy; do not quietly mark the PRD acceptance green. A recovery UI can inspect Board, the journal and remote evidence and issue an explicitly fresh resume of the current hold, but cannot retroactively cancel an unbounded old request. Stronger semantics need provider fencing or an accepted writer restriction.

The resumed worker reads the complete Board thread and can query authenticated decision status. If the journal is unavailable, it may continue only work that does not require that authorization. Never treat “task became ready” as “human approved.”

## 8. Authenticated authority query, actuation and verification

### Online authority, not a transferable approval token

Provide a fixed-origin authority API for authenticated Desk clients and scoped worker/actuator identities. A Board credential, Board author, link possession or decision UUID is not authentication. Authorize each lookup to its tenant/space; do not reveal other teams' approval existence or answer contents.

A query by exact request/decision ID and digest reports separately:

- The immutable historical decision, authenticated subject/origin and reviewed object.
- Whether it is currently eligible: active generation, unexpired, unrevoked, matching policy/entitlement and required confirmation.
- Board projection/resume observations and protected-effect receipts, with `unknown` distinguished from failure.

The read response is not a bearer capability and is never cached as sufficient execution authority. Ignore any verification URL supplied by agent text; callers use their configured Desk origin. Unavailable or mismatched authority is a hard stop for protected effects.

### The enforcement point

Use server-owned handlers for explicit operation classes, not arbitrary shell commands or arbitrary agent-selected URLs. Each handler knows how to validate the intended resource, apply provider preconditions, execute once or reconcile uncertainty, and verify the resulting state. Examples are merge a fixed commit, deploy a fixed artifact to a named environment, or publish a fixed package digest/version.

Immediately before execution, the trusted actuator:

1. Authenticates the caller/workload; loads the current authority directly, not a worker-provided “approved” boolean.
2. Revalidates current membership/policy/link revocation where relevant, request/action digest, expiry and Desk-only confirmation for protected actions.
3. Reads relevant live Board state and current request binding. Refuses canceled/deleted/changed work and stale claims where a claim is required. Board's lease remains the scheduling authority; journal rows do not allocate agents.
4. Revalidates the provider resource/version and immutable artifact. An approved branch name is not permission to deploy a subsequently changed commit. Where supported, use the provider's own atomic expected-version condition.
5. Transactionally reserves the one stable effect ID. The final dispatch-authorization transition serializes against membership/policy revocation in the same database. Only the trusted actuator can advance it.
6. Calls the provider with that stable effect ID/idempotency key and exact payload, then persists the operation ID and verifies the target through authenticated readback or trustworthy provider events bound to the same object.

A reservation alone does not permit a worker to execute later without rechecking. Revocation before the dispatch-authorization transition wins and prevents dispatch. After that transition, an external request may already be in flight: revocation stops new dispatches/retries capable of causing a new effect, but cannot promise cancellation of the in-flight operation. Show that boundary to the operator.

No transaction spans SQL, Board and the target provider. Cancellation or lease loss after a live Board read can race an external operation. Safety relies on exact reviewed content, target-side conditions and idempotency, not an invented cross-system atomic transaction. If policy requires atomic task cancellation versus external dispatch, that guarantee is not established here.

### Lost execution responses and successor workers

An execution timeout means **unknown**, not failed. A successor claims the Board task normally but inherits the same effect ID and first reconciles it. It cannot run the operation again under a new ID just because its Board claim epoch changed.

Where the provider offers durable idempotency and operation lookup, recover the existing result and verify the expected effect. After revocation, use read-only reconciliation; do not send a retry that might start an effect that never happened. Where idempotency/lookup is absent or its retention has expired, do not claim exactly-once execution: stop automatic execution/replay and require evidence-based operator recovery. A handler without an adequate recovery contract cannot be enabled as a safely automated protected operation.

“Provider accepted,” “effect verified,” and “Board task completed” are different facts. Verification checks, for example, the merged commit, deployed artifact/environment, or published version/digest, not an agent's success sentence. Publish those receipts to Board with stable IDs. Task completion still uses Board and the current valid claim; a journal success does not complete it privately. Conversely, an agent can potentially mark Board completed without the intended effect: show “Board completed; protected effect unverified/mismatched,” not a fabricated verification badge.

## 9. Slack protocol: authenticated decisions, questions and status

### Preserve authenticity before Board

Choose one explicit ingress mode per installation:

- **Vercel Connect:** rely on the verified Connect-to-adapter delivery contract only after inspecting/testing the selected adapter's real checks and callback boundary. Verify source and destination claims/freshness, not just a project name.
- **Direct Slack app:** validate Slack's signature over the original raw body and timestamp before parsing; use the installation's expected workspace/app identity.

The [provider evidence](board-desk-provider-evidence.md#slack-bridge-mapping-callbacks-and-identity) documents the modes and their sources. Do not combine them into an endpoint that accepts either weakly.

**Critical design choice:** create the verified ingress receipt in trusted Desk storage at the authenticated boundary, before treating a Board-stored event as approval input. Match subsequent sync processing to that receipt's exact actor/target/payload digest. A Board inbox event, including a perfectly shaped `SlackEvent`, is insufficient: imported provenance can be project-mediated, and a sufficiently privileged Board client can submit platform-shaped data.

If the packaged Connect/Board integration cannot expose an authenticated ingress boundary with durable correlation, H-3 is **not yet established**. Do not substitute trust in `sync.event.author`. Resolve that integration explicitly or select and approve a direct authenticated app mode; this is a release gate, not an assumed feature.

Deduplication keys include Desk installation, Slack workspace/installation and stable source event ID. A new connector installation or mapping revision must not reuse an old authorization namespace. Verify the expected original event freshness as well as transport freshness so replay of an old event in a new envelope does not create a current decision.

### Link identities and authorize again

Link `(workspace, Slack user ID)` to the stable Desk subject using proof of control of both accounts and a one-time, expiring, session-bound linking flow. Confirm the resolved accounts; never match email/display name alone. Revoke links explicitly on unlink/removal/reinstallation as appropriate. Unknown users, bots, wrong workspaces, unapproved guests and unrelated shared-channel members cannot approve merely because they can react.

At decision commit, use the current Desk membership and per-space/action policy, the verified link, and the current approved channel/thread mapping. Queueing an event while someone was authorized is not permission to process it after revocation. Channel counts are disclosure aids, not authorization proofs; unavailable counts are “unknown,” not zero.

### Reactions and buttons

- H-3 reactions target one **immutable, app-issued approval prompt for one request generation**. Persist its exact workspace/channel/thread/message identity. A reaction on the root, an arbitrary reply, a lookalike prompt, a mutable status message or an old generation is not an approval.
- Keep H-2's single mutable status message separate. Never edit an old approval prompt into a new request: existing reactions would otherwise authorize changed work. A new generation gets a new prompt.
- Normalize only the configured approve/deny emojis. Use the reacting actor, never the original message author (`item_user`). Verify origin receipt and target before interpretation.
- Accepted add events enter the same decision transaction as Desk clicks. Two authorized reactors and a simultaneous Desk click have one winner; everyone receives the actual outcome. Reaction removals do not erase decisions or undo external effects. A user who changes their mind uses explicit revocation/new review.
- **C-7 overrides H-3/H-4:** merge/deploy/publish and other protected classes never accept Slack reactions or Slack buttons as final approval. Slack directs the human to a fresh Desk confirmation. Enforcement is server-side even if an old Slack prompt still shows controls.
- H-4 buttons/modals must validate their own authenticated interaction delivery and carry request/generation binding. A hidden field or `action_id` is not proof. They reuse the same journal and conflicts, not a second approval path.

For questions, a Slack answer must identify the exact open question: a prompt-bound interaction, or an explicit `answer <request-id>: <text>` syntax in the mapped thread with a verified actor. An ambiguous “yes” in a thread is conversation, not approval or an automatically selected answer. Edits/deletes of an accepted answer do not rewrite the consumed decision; corrections are explicit and versioned. The full accepted question/answer is written to Board before resume.

### Projection, privacy and H-1/H-2 recovery

H-1 creates a task only from an authorized, deduplicated request in an allowed mapping; a Slack root is not automatically a task. Convert the imported root with the stable Desk owner and preserve the authenticated creation receipt. A channel participant without Desk request rights gets onboarding/denial, not automatic delegation.

For H-2, persist the canonical app-owned status message identity and update it from observed Board state. A lost initial Slack post response must be reconciled using trustworthy app/message metadata and the thread, not retried as a new post by default. If the installed API cannot deduplicate creation or unambiguously find its result, retain an unknown publication state; “exactly one status message” is not proven by an outbox alone. Status update retries are tied to the stored message and rendering version so an old worker cannot overwrite newer state unnoticed.

Only approved audience-safe fields are projected. Internal notes and sensitive answers remain no-sync as required. Mapping removal stops future authorized forwarding in both directions, including previously synced threads; helper behavior alone does not detach them. Tightening Board grants does not retract Slack history. Record that residual disclosure and require owner confirmation before expanding audiences. Avoid top-level custom routing that stores unrelated app events without explicit privacy acceptance.

## 10. Is signed bridge proof essential?

**Default: no.** Co-locate authenticated ingress and decision processing in the trusted Desk boundary, persist ingress receipts and decisions transactionally, and have consumers query the authenticated authority. TLS/workload authentication and database access controls protect the live path. A signed Board approval adds key distribution, rotation and revocation complexity without stopping a Board writer from replaying a genuine old approval, or stopping a credentialed agent from bypassing the actuator.

A separate bridge can forward directly over an authenticated service channel to the journal; a per-message public signature is still not inherently required. The bridge is trusted to assert Slack actors only after verifying source deliveries.

A signed envelope becomes justified only when a genuinely required architecture carries verified evidence through an untrusted durable carrier, such as Board, and the receiving service cannot correlate it to an independently stored ingress receipt. Then bind issuer, audience, installation/team, workspace/event/actor, exact target, request generation/action digest, issued/expiry times, nonce and key ID; hold the signing key outside agent credentials; pin trusted issuers and enforce durable replay protection. Verify current entitlement and revocation online before effect dispatch anyway.

Such an envelope proves what the trusted bridge asserted, not that Board authenticated a human, and not that authorization remains current. Do not introduce it to avoid resolving the ingress hook, current-role query, lost-response recovery, or target credential isolation. Offline signature-only approval is rejected for protected execution in this threat model.

## 11. Owner/operator bootstrap and operating burden

### Bootstrap sequence

1. Provision the production Desk installation, durable database, audit/backup policy and secret access before accepting decisions. Bind the team/Board/environment through trusted deployment configuration, never caller-supplied IDs. Keep previews nonauthoritative and without production actuator secrets.
2. Establish a named owner through an out-of-band operator-controlled enrollment or a verified existing owner authorization channel. Then bind that owner's authenticated Desk subject. “First visitor wins” and “OIDC login implies team owner” are forbidden.
3. Have an actual Board-authorized operator inspect effective grants, preserve their own `manage` and an independent recovery path, and grant the production Desk task identity only the needed channels. Evaluate all matching rules/environments; the initial broad all-project grant can defeat apparent preview isolation. Verify reads/posts/claims and denies using the real identities.
4. Use the stable unprofiled Desk owner for created/converted tasks. Register the structured decision schema through the authorized one-time setup if Board-native blocks are used. Neither task ownership nor schema registration is provided by human login alone.
5. Establish invited Desk members, approvers and creator rules. Prove the recovery operator can repair the installation without depending on Desk being healthy. Ordinary team-member approvers need no browser-held Board token.
6. Install/link Slack, establish verified ingress and account links, disclose audiences, verify reaction delivery and immutable prompt targeting. Do not enable H-3 before its authenticity gate passes.
7. Provision each target actuator with constrained permissions, prohibit agent bypass, and verify its idempotency/readback/revocation behavior. Enable only tested operation classes.
8. For F-2/F-3/F-5, request explicit owner-approved `manage` only where needed. Listing/explaining other principals requires broader privilege than task operations. Keep grant mutations in a tightly authorized administrative path. Use atomic grant batches and provider lockout checks where applicable; preserve the human operator, not merely the Desk service principal. Intentional self-removal needs fresh confirmation and a functioning alternate recovery identity.

The PRD's zero-terminal journey is **unverified**. A Deploy button does not provision owner authority, trusted audit storage, Slack identity links or target credentials. Guided dashboard/operator steps may be necessary; count them honestly and do not claim the phase-2 gate until a non-developer completes the actual supported flow without terminal commands.

### Operational cost

The minimum adds a durable SQL service, migrations/backups, an outbox reconciler, production secret separation, membership/link lifecycle, and audit/recovery procedures to the PRD's cache/configuration deployment. It does not require a general message broker or per-task workers outside Board.

Monitor oldest pending outbox age, ambiguous resumes/effects, identity-verification rejects, decision conflicts, revoked attempts, unexpected Board projection changes, Slack mapping failures, and target verification mismatches. Correlate by installation/task/request/decision/effect/event IDs; do not log tokens or unnecessary answer contents. Alert on stalled delivery and ambiguous external effects rather than silently retrying forever. Respect provider backoff; retain durable work beyond the connector's finite retry budget.

An owner/operator must handle expired credentials, membership removal, failed projections, ambiguous remote operations, SDK upgrades and restore drills. No-terminal UI convenience does not remove these trust and operations duties.

## 12. Recovery and rollback

- **Desk process/deployment crash:** database is durable; resume idempotent delivery with the same identities/keys. Worker lease expiry permits another worker, not a new human decision. Ambiguous unfenced operations stay in reconciliation, not blind retry.
- **Board outage:** record a decision only when its required live preconditions can be established; otherwise preserve the user's draft and show unavailable. A previously committed decision survives subsequent outage, with delivery pending. Never synthesize Board task state locally.
- **Journal outage:** stop decisions and protected dispatch; read-only Board work may continue subject to its own permissions. Do not fall back to a Board approval label.
- **Revoked Board grant/Slack installation:** retain unsent jobs and explain the denied capability. Reauthorize explicitly; do not obtain broader credentials automatically or move the job to a different tenant/installation.
- **Lost journal or restore from an older backup:** freeze dispatch first. Validate retained audit checkpoints and downstream receipts; use a recovery generation outside the rolled-back database to invalidate outstanding sessions/permits. Treat all restored unresolved approvals as unusable until reconciled. Never replay the restored outbox wholesale: an external effect may have succeeded after the backup. If authentic decisions/receipts are unrecoverable, require new review against current target state, not reconstruction from Board messages.
- **Emergency stop:** disable actuator dispatch and approval ingress through owner-controlled configuration, revoke exposed credentials if needed, preserve the journal and distinguish already-in-flight effects. Board tasks and history remain available under their real grants.
- **Application rollback:** freeze dispatch, drain/reconcile in-flight attempts, then deploy a compatible reader/writer version. Keep append-only records and stable idempotency IDs; unknown schema/handler versions fail closed. Never roll back to code that treats Board authorship as approval while protected credentials remain enabled.
- **Operation rollback:** an executed merge/deployment/publication may not be reversible. Any compensating operation needs its own exact authorization or a documented, audited emergency operator procedure. Removing a reaction or deleting the approval projection is not rollback.

Restore and rollback must preserve historical decisions even when current use is invalidated. SQL backup success alone is not evidence that target-side duplicate execution is prevented.

## 13. Required hostile and partial-failure tests

**All tests below are proposed and unrun.** Run against the exact pinned package and a locked dependency graph; local protocol tests are not substitutes for hosted identity/permissions or real Slack/target behavior. Each test must expose decision IDs, actual Board state, delivery receipts and provider effects, not only handler return codes.

| Scenario | Observable pass condition |
| --- | --- |
| Agent forges a project/profile-authored approval block and matching labels | Authority returns no valid decision; actuator makes no provider call; UI does not show a verified human badge from Board alone. |
| Agent copies a genuine decision to another team, channel, task, generation or action digest | Exact binding rejects; original authorization is neither broadened nor consumed for the wrong object. |
| Agent pushes a Slack-shaped reaction into Board inbox or imports a spoofed Slack author | No matching trusted ingress receipt, so no decision; actual permission denial or missing-receipt rejection is recorded. |
| Valid Vercel login with no invited role, wrong issuer/audience/nonce, or a Board credential used as a Desk credential | No session/permission as appropriate; no decision or sensitive authority response. |
| CSRF, replayed confirmation nonce, old browser tab, forged author fields | No new decision; the displayed and recorded subject/object remain server-derived and exact. |
| Target commit/arguments/environment change after first confirmation | Second confirmation rejects as stale; no execution of the changed payload without a new review. |
| Simultaneous approve/deny/answer from Desk and Slack | One committed request-generation outcome; deterministic identical retries, visible conflicts, no second effect authorization. |
| Same idempotency key with changed decision/body | Conflict, not success with a substituted body; original decision remains immutable. |
| Session remains open after Desk role/link removal; delayed Slack event arrives | Acceptance/dispatch after revocation is denied under the defined cutoff; history still records earlier genuine decisions. |
| Revocation races dispatch, including crash immediately after dispatch authorization | Exactly the documented cutoff is observed; post-cutoff uncertainty is shown; no claim that in-flight effects were undone. |
| Wrong workspace, bot, unknown Slack user, same display name, unapproved shared-channel guest | No authorized decision; no accidental identity linking or cross-space disclosure. |
| Reaction targets status/root/lookalike/old prompt; add/remove/readd is reordered | Only the exact current immutable prompt can decide; removal cannot erase a decision; duplicates cannot execute twice. |
| Protected operation sent through reaction or H-4 button with a forged low-risk flag | Server requires Desk confirmation regardless of client flags; provider receives no action from Slack approval alone. |
| Slack question reply lacks request ID, or accepted answer is later edited/deleted | Ambiguous text is not consumed; accepted full question/answer remains auditable; correction is explicit. |
| Crash before/after every SQL commit and HTTP response; mobile reload after lost success | Same submission resolves to one durable decision; UI distinguishes recorded, projected, resumed and unknown. |
| Board accepts reply but response is dropped; replay after deployment | `posted(id)`/identical retry recovers one message under the pinned principal; payload mismatch/tombstone is detected, not treated as permission. |
| Board resume succeeds, response is dropped, then a new claim/hold occurs | No blind retry releases the new hold. Demonstrate the SDK's unfenced ABA limitation rather than hiding it with a mock; protected actuator still rejects the old decision for new work. |
| Stale outbox worker sends after losing its lease | Stable reply/effect IDs prevent duplicate recoverable effects; unfenced task transition ambiguity is visible. No assertion that a SQL fence reached Board. |
| CLI owner cancels/unblocks/reblocks/edits, or agent marks task completed without effect | UI follows Board state; invalidated action cannot dispatch; claimed completion is not presented as verified target success. |
| Dependency remains incomplete after unblock | Actual Board state is `waiting`; Desk does not force ready or create a private execution queue. |
| Agent retains independent target credential | Bypass succeeds or is externally prevented; if it succeeds, fail the enforced-approval release gate rather than merely logging it. |
| Provider performs effect but response is lost; successor has a new Board lease | Same effect ID is reconciled to the actual object; no second execution or fresh ID; absent recovery evidence yields unknown/stop. |
| Provider changes expected resource version or loses idempotency retention | No unreviewed substitution and no automatic replay under a new key; explicit reconciliation/new review. |
| Authority service unavailable or verification URL in thread points elsewhere | No protected call, no signature/text fallback, no credential sent to the attacker-controlled URL. |
| Slack initial status post response is lost; late update arrives after newer state | Reconcile canonical app/message identity; no blind duplicate status creation; stale status cannot silently become the authoritative state. |
| Mapping removed or audience tightened while old synced thread/events remain | Forwarding and decisions fail closed for the removed mapping; existing Slack copies are disclosed as not retracted. |
| Restore database older than a successful effect, then replay old callbacks | Recovery freeze/generation prevents dispatch; audit/provider evidence reconciles; missing decisions are not trusted from Board. |
| Narrow grants with default all-project/preview grant still present | Effective-access test detects exposure; preview cannot read production data or issue authority/actuator requests after remediation. |
| Owner self-removal, failed grant batch, Desk outage during permission changes | Operator/recovery access remains or an explicitly confirmed self-removal has a tested alternate; no reliance on login identity alone. |
| Real non-developer desktop/mobile journey, interrupted connectivity included | User can distinguish deny from cancel, answer from approve, decision from execution, and pending from unknown; completes required setup and flows without terminal assistance before a no-terminal claim. |

For an actual pinned-SDK acceptance run, capture the package/lockfile versions, hosted project/environment and effective principal, Board task ownership/claim results, real forwarded actor and prompt IDs, exact failure-injection cut points, downstream operation receipts, and a completed non-developer usability observation. None is supplied by this design-only review.

## 14. Explicit assessment and PRD consequences

| Dimension | Assessment |
| --- | --- |
| Authenticity | Defensible against Board-only credential holders if trusted ingress, independent journal and actuator isolation hold. Not native Board human attribution; not protection against compromised Desk operators/IdP/human accounts. |
| Recoverability under lost responses | Strong design path for transactional decisions and pinned idempotent Board replies. Conditional on target idempotency/readback for external effects. Unblock and first Slack status creation retain explicit uncertainty; no blanket exactly-once claim. |
| Trust boundaries | Clear separation of identity, approval, task state and external effect. Board/Slack projections and agent text are untrusted evidence. Granting an agent independent actuator capabilities invalidates enforcement. |
| Operating burden | Higher than “configuration and cache”: durable SQL, audited secret separation, outbox reconciliation, backup/restore discipline and membership operations. Lower protocol complexity than adding signed approval artifacts and offline verification. |
| Verified usability with pinned SDK | Published 0.57.0 contract is statically compatible with most of the proposal and exposes the unblock gap. No implementation, hosted test, Slack integration test or usability session has verified the end-to-end claim. |

Required architecture/acceptance corrections:

- **C-2/C-3:** authenticated immutable decision/answer, reply-before-resume, conflict semantics and honest partial-failure states; do not require a false atomicity claim. Treat generation-safe resume under competing CLI writers as an unresolved provider/requirement gate.
- **C-5:** cancellation needs authenticated creator provenance or current administrative authority and a reason; not project-profile attribution.
- **C-7:** enforced typed-operation classification, Desk-only second confirmation and a credential-isolated actuator. User-visible verification is independent of the agent's report.
- **F:** owner bootstrap, membership and approver policy, effective grants/preview isolation, anti-lockout/recovery and explicit guest/audience policy are prerequisites, not inferred from sign-in. Some safety prerequisites must exist before the PRD's phase-3 governance UI.
- **H-1/H-2/H-3/H-4:** authorize creation and account links; authenticate reactions before Board; use immutable request prompts distinct from mutable status; reconcile publication identities; all ingress paths use one decision transaction. C-7 remains authoritative over Slack affordances.
- **Architecture:** add durable security/decision/effect evidence without duplicating Board task state. Amend “only configuration and cache” and “only trust Desk project messages”; retain the genuine single-Board task model.

**Decision:** prefer the transactional journal/outbox plus online authority query. Do not add signed bridge proof by default. Do not declare approval enforcement, automatic recovery, zero-terminal setup or pinned-SDK usability verified until the relevant hostile, partial-failure and live-user gates pass.
