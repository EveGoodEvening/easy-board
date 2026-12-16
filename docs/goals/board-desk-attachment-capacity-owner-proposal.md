# Board Desk — owner-lifetime attachment capacity proposal

**Independent design alternative O; not the coordinator's choice or implementation authorization.** Baseline: `fb5200a58cb2626b26ad0ad12d61a519e7171f3e`. This proposes a finite owner-lifetime budget for **local, page-lifetime attachment composition** and compares feasible earlier reclamation. It does not approve a product quota, waive recovery requirements or select a competing design.

## 1. Evidence boundary

The [attachment composition candidate](board-desk-local-attachment-compose-plan.md) and its [independent review](board-desk-local-attachment-compose-plan-review.md) were read in the coordinator's shared checkout. Neither document is in the supplied baseline commit. The candidate's sections 3–7 supply proposed framing, budgets and continuation semantics; they are not committed behavior. Concurrent candidate amendments are not authority for this proposal.

The independent review's inspected verdict is **repairs required before route activation**. Its bounded disposition permits evaluating eight unreclaimed attempts/80 MiB until trusted retirement, but requires explicit acceptance of the availability consequence. Its lane, observed-disconnect, closed-result and predecessor-gate repairs remain independent obligations. This document does not certify their resolution.

Committed facts were inspected at the exact baseline, not inferred from the changing candidate:

| Committed source | Fact relevant to capacity |
| --- | --- |
| [`LocalRequestPreparation`](../../src/server/board/local-requests.ts), `Attempt`, `#attempts`, `retire` | An attempt strongly retains its immutable draft/private file snapshots and effect observations. The Map has no forget/eviction API. `retire()` sets an irreversible flag; it does not clear the Map or join borrowers. |
| Same source, `captureSelection`, `equalDraft`, `equalBytes` | D19 accepts bounded trusted in-memory byte ranges, not arbitrary Blobs or serialized handles. Local file size is 1–4,194,304 bytes, at most ten files; exact retry comparison includes ordered metadata and bytes, in sequential 65,536-byte windows. Weak capture registration is not a retained-attempt budget. |
| Same source, `routePhase`, `#commandCandidate` | The routed seam is text-only and rejects file attempts. An invocation releases its owned busy reservation before making the result candidate; that candidate still closes over the attempt through later HTTP admission. Therefore `busy === false` is not proof that no invocation borrows the record. |
| Same source, `#advance`, `#receipt`, `#admit` | Upload and message entry are separately recorded. An unknown upload stops advancement; acknowledged descriptors survive. Message confirmation requires original-ID lookup and exact carrying detail, not an upload ACK. Receipt matching uses frozen message intent and acknowledged descriptors; it does not reread attachment payload bytes. |
| [`DeskLocalBoard` and `command`](../../src/server/desk-routes.ts) | Handler/policy replacement retires the command owner. Current POST ingress is bounded JSON; `current()` checks owner/publication, not socket lifetime. The candidate's file parser, leases, disconnect fencing and joined reclamation do not already exist. |
| [Committed compose contract, attachment and recovery sections](board-desk-local-compose-plan.md#attachments), [D19 rereview](board-desk-i3d-attachment-input-code-rereview.md), [I3dr rereview](board-desk-i3d-download-code-rereview.md) | Exact original input, stopped unknown uploads, original-ID receipt reads, independent delivery ownership and local-only recovery limits are retained contracts. Foreground disposal is not D18 settlement, uploaded-object deletion or durable recovery. |
| [PRD](../../research/fable-5.2-max/board-desk/prd.md) | Attachment composition and preservation of user input are product requirements; the deployed 100 MB per-file requirement is not replaced by the local 4 MiB envelope. |

The source links identify files; the facts above refer to their `fb5200a` contents. Numerical capacities below are **proposed local admission parameters**, not observed throughput, measured memory usage or an inherited shipped quota.

## 2. Proposed owner and accounting boundary

**Owner means the server command-owner instance, not a browser document, session, submitter, selected space or individual attempt.** It is the existing `LocalRequestPreparation` associated with the trusted registration. A browser leaving, clearing a form or rotating its cookie does not retire that instance. Disclosure-only republication must not reset its capacity.

Keep one process-wide admission pool shared by all routed-file command owners, including retired owners still draining. Associate each retained lease with its existing attempt record. The pool holds counters and private lease ownership, not a second draft/effect Map, serializable capability, durable journal or provider-resource registry.

| Resource | Proposed bound and charge |
| --- | --- |
| Retained preparations | At most **eight** reserved-or-installed routed attachment attempts in total. One preparation consumes one slot, not one slot per selected file. |
| Original retained file payload | At most **83,886,080 bytes (80 MiB)** reserved-or-installed. Charge the manifest's complete validated positive sum `S`, without discounting confirmed or partly uploaded files. |
| File ingress invocation | **One process-wide lane**, with no waiting queue. It covers the file body, capture/comparison, its foreground command work and owned response/cleanup lifetime. A successor owner cannot acquire a second lane around old work. |
| Native producer and temporary capture | At most one `S`-byte ordinary producer array and one further `S`-byte D19 private capture for that lane; `S <= 41,943,040` (40 MiB). Per-file producer views borrow the array. |
| Metadata/comparison | The proposed frame has a four-byte prefix and at most 128 KiB metadata. Exact comparison retains the current pair of windows, at most 128 KiB of comparison arrays. Eight retained records have bounded text, prerequisite and slot metadata. |
| I3dr delivery | Keep its separate one-delivery/4 MiB owned-buffer reservation and finish/close rules. It neither funds nor borrows attachment-input capacity. |

For retained accounting, let `R` be preparations reserved before insertion and `A` be installed attempts, including draining old owners. Maintain synchronously:

- `count(R) + count(A) <= 8`;
- `sum(S in R) + sum(S in A) <= 83,886,080`;
- a lease is in exactly one of reserved, installed or released state; insertion transfers ownership, not bytes, and does not double-charge it.

A matching **send** needs the transient lane but no second retained slot or byte reservation. Thus a valid same-ID send remains capacity-eligible when the retained pool is full, provided the lane is free and normal authority/attempt predicates allow it. JSON **reconcile** needs no payload lane or new retained capacity. Neither exception creates write or disclosure authority.

The conservative file-payload-reference ceiling is **80 + 40 + 40 = 160 MiB**, plus the named metadata/comparison overhead and I3dr's independent buffer. It is not a bound on RSS, GC latency, browser/native File storage, transport buffers, SDK/base64/backend copies, direct trusted callers, text-only Maps or the concurrency of existing metadata-only requests. Do not describe it as a whole-process memory cap. Never return raw captures/readable Blob facades through the HTTP result; that would introduce unaccounted payload borrowers.

## 3. Reservation and retention rules

### Admission and transfer

1. Register ingress error/disconnect observation and start the elapsed body budget **before awaiting opening authentication**, without flowing or collecting the payload. Require the canonical route, original cookie, URL-selected action CSRF, current read/action rights, publication and live owner before admitting substantial byte storage.
2. Acquire the global file lane without queuing. Read only bounded prefix/metadata, validate the entire manifest/scalar envelope and distinguish prepare from send. For prepare, atomically reserve one retained slot and exact `S` before allocating the payload. A send representation never permits insertion of a new attempt.
3. Recheck current authority before large allocation and around asynchronous acquisition. Consume exactly the bounded declared body with complete EOF; apply D19 capture only to the completed admitted selection. Preparation can perform its required reads but enters no Board upload/create/reply.
4. At the existing attempt-Map insertion, synchronously attach the reserved lease to the new attempt before an ID can be published. A later failed final-auth lookup, suppressed response, disconnected browser or torn wire does not reverse insertion or return retained credit.
5. If preparation never installs an attempt, release its reserved count/bytes only after its owned producer/capture/foreground borrowers have finished and their references are dropped. Failed preparation does not permanently consume owner-lifetime capacity. Installed preparation does, regardless of response delivery.

A capacity refusal must occur before further payload allocation and command SDK work. It is a generic unavailable outcome for a currently authorized request, with current denial taking precedence; do not disclose other submitters' counts, byte usage, filenames or retained IDs. Do not route a parser/native-read failure through the fixed denial response merely to simplify cleanup: that branch clears the browser's original locator under the predecessor contract.

### Retain every installed attempt until joined owner retirement

| Situation | Retained charge and permitted interpretation |
| --- | --- |
| Prepared, no send entered | Keep full `S` and one slot. A later admitted exact send may need every original byte. Mere inactivity is not abandonment. |
| Prepare installed, response lost; browser never admitted its ID | Keep full `S` and one slot: an **orphaned preparation**. This prepare did not upload anything, but delivery loss is not a release signal. Its missing browser locator supplies no addressable release mechanism. |
| One or more uploads acknowledged, later slots untouched | Keep all original bytes, descriptors, per-slot state and the original ID. A separately admitted explicit known-only continuation may use untouched steps; acknowledged slots are not uploaded again. |
| Upload entered, ACK pending/lost/malformed | Keep full charge and accounting. While foreground work is pending, also keep its borrowed lane/ownership. After it settles, the temporary lane can be released, but the installed attempt remains charged. No later upload/message may hide or replace that uncertainty. |
| All uploads acknowledged; message never entered or permanently stopped | Keep full charge. “Message not entered” is not “nothing stored.” A no-write/target-loss/writer-invalidated result is not local or provider erasure. |
| Message entered; response or fresh receipt unavailable | Keep full charge and original-ID evidence. Only explicit eligible checking can acquire receipt reads; no second message or upload. |
| Fresh confirmation, whether delivered completely or torn | Keep full charge. Later checks still use current authorization and a fresh exact receipt, not cached confirmation. Success does not replenish capacity in option O. |
| Receipt contradiction or monotone writer invalidation | Keep full charge but preserve the permanent stop/disclosure restrictions. Retention does not permit reopening after identity restoration. |
| Browser removes a pre-submit selection | Release only browser-owned references. No server attempt was created by selection itself. |
| Browser departs, reloads, clears on denial or installs another context | Clear/cloak browser state as required, but retain installed server accounting. Page privacy cleanup neither proves cancellation nor frees the command owner's budget. |

This policy deliberately keeps payloads even in states where receipt checking alone no longer needs them. It preserves a single live-record representation and exact-input contract rather than claiming every retained byte is logically necessary forever.

## 4. Borrower-safe retirement and lane behavior

Retirement needs **two separate events**: authority ends synchronously; memory/accounting becomes reclaimable only after owned borrowing ends.

1. Irreversibly close the old owner's admission before replacement. Signal its active ingress/invocations to stop next reads, captures and effect entries. Do not import attempts or capabilities into the successor.
2. Keep all old leases charged to the same process pool. Already-acquired upload/message/receipt promises remain owned until actual fulfillment/rejection and effect accounting. A timeout, response close, discarded UI, busy competitor or call to `retire()` is not their settlement.
3. Join every routed borrower, including equality work, command SDK work, result candidates still awaiting closing writer/final auth, and owned response/forwarding cleanup. The old owner's Map may be otherwise unreachable to new requests while a local closure still holds its record or bytes.
4. Drop retired routed attempt/capture references only after those borrowers finish; release each lease exactly once. Finish/close and foreground settlement must both be accounted for where the response owns work. Repeated close/retire must be idempotent.
5. Allow a new authorized admission only against genuinely remaining capacity. No per-handler reset, replacement timer, forced uncharge or reliance on WeakMap/GC finalization may evade an unsettled owner.

The minimal ownership inventory must exist before awaits that can borrow state. The existing attempt `busy` guard is effect exclusion, not this lifetime inventory: it can be clear while a final-response candidate remains alive. No HTTP event can release a sibling's or winner's reservation.

**Observed transport stop must also fence the next effect after clean body EOF.** Request `end`/complete EOF is normal ingestion, not evidence that the response connection died. Observe premature request failure and response/transport loss through foreground completion. A sticky observed stop participates in the synchronous post-auth fence before **each** upload and the message. A late entered upload can still acknowledge and update its slot, but cannot restart later steps or private delivery. This extends the baseline message-only entry-witness use; it is not provider cancellation.

Keeping the lane through the whole framed invocation has a precise contention consequence: a second framed prepare/send is refused generically **before `routePhase`** while that lane is occupied. It cannot promise a private attempt-specific `busy`. An authorized JSON reconcile can reach the original attempt during the hold and disclose an eligible busy/accounting result, with closing writer and final authority protection; it cannot enter effects or release the winner. Such a visibility refresh may supersede the winner's retained space witness and therefore veto its next entry.

A never-settling foreground call can pin the lane and retired capacity indefinitely. This is an accepted failure mode only if the coordinator selects this bounded availability contract. A ten-second ingress/delivery deadline does not prove a ten-second SDK lifetime. Trusted retirement is not a user recovery button, and even joined local promises establish neither D18 transitive settlement nor absence of later upstream effects.

## 5. Torn response and no-replay contract

Capacity accounting follows server-owned insertion and entry state, never the browser's observed success/failure:

- **Torn prepare:** a complete authorized prepared frame is required before the original gesture can send. An installed but undisclosed attempt remains charged. Reclaiming based on failure to deliver that frame would conflate response ownership with record ownership.
- **Torn send:** retain the admitted original ID and permitted native selection. The server may have zero, partial or complete effects. HTTP failure cannot choose among them. No automatic reprepare, new-ID replacement, reupload or message replay follows.
- **Torn confirmed result:** retain the original attempt so a later explicit check can freshly confirm it. Server confirmation does not prove that the browser received its complete, current, bound response.
- **Stale complete result:** a validly emitted snapshot can become obsolete in transit. It grants no new write authority. All same-ID actions must bind owner, issuer/subject, operation, space/root and stored ordered needs, then contend for current state again.

File-aware result currency must cover every slot/descriptor transition, message state, writer latch and reservation transition. Keep the existing post-release candidate and closing writer/original-cookie/current-witness fences; ownership release must not make a stale candidate current. Closed response variants must prevent invoked/uncertain slots from being classified as dispatchable. Neither a raw ACK nor a retained descriptor is an I3dr link or message confirmation.

Retention is not recovery by itself. A lost native File can make exact-input send impossible while an authorized check can still show server accounting. A lost upload ACK has no inspected original-key upload lookup; independent knowledge that bytes exist cannot supply an ID to the attempt. Reload, new clients, process restart and restoration are outside this page-lifetime design. Lost records are not proof of no prior effect and do not authorize replay.

## 6. Availability and cost — derived consequences, not measurements

**[INFERENCE] Ordinary successful use alone can exhaust this local instance.** With one live owner and no draining predecessor, eight installed small preparations use all count capacity even if every message is confirmed. Two 40 MiB selections use all byte capacity with only two attempts. Orphaned preparations, stopped partial uploads and unknown effects compete for exactly the same budget. Several documents/principals share that limit; this is not a per-user allowance or fairness scheme.

**[INFERENCE] Completion does not make progress toward admitting a ninth preparation.** Without retirement, the installed charge is monotone. Same-ID sends can still use the separately bounded transient lane; authorized JSON checks, text-only commands and independent I3dr delivery are not rejected solely because retained attachment capacity is full. Their ordinary authority, backend and owner availability conditions still apply.

The visible local limitation must be explicit before this option is accepted: new file preparations may become unavailable for the remaining lifetime of the command owner, including after all successful work. Generic runtime responses must not expose pool occupancy or promise that waiting/retrying will free it. Keep permitted same-document input without scheduling a phase. Do not present restart/resend, reload, unload or owner rotation as safe recovery for an uncertain effect.

**[INFERENCE] Ownership simplicity is the main benefit.** One existing attempt representation retains exact snapshots, descriptors and effect state; one private pool transfers leases; one owner-retirement drain releases them. There is no per-attempt expiry, compact-record state, browser release protocol or eviction ordering. This still requires real route integration, borrower inventory and synchronous entry/response fences; changing `retire()` to clear the Map is insufficient.

**[INFERENCE] Resource cost is intentionally paid after usefulness declines.** Success, inaccessible orphan IDs and permanently stopped attempts keep full payloads. In the proposed prepare/send transport, a 40 MiB selection crosses browser→Desk twice (80 MiB plus headers); each phase builds a bounded native producer and private capture, and send compares original/candidate bytes. Lease transfer adds no payload copy. Reclamation would not by itself remove the two transfers or exact comparison. No throughput, elapsed-time or RSS result is claimed.

## 7. Feasible earlier reclamation — comparison, not rejection

Earlier reclamation can be safe, but “free on success/close” is not a complete design. Separate **dropping payload bytes**, **releasing an attempt-count slot**, **forgetting effect evidence**, and **releasing transient ingress**. They have different predicates and compatibility costs.

The following are design alternatives, not features included in O. Their expected benefits/costs are **[INFERENCE]** from the inspected contracts.

| Alternative | Feasible release boundary | Benefit versus O | Required cost or remaining limitation |
| --- | --- | --- | --- |
| **E1: terminal, check-only compaction** | Once further upload/message entry is irreversibly forbidden and all payload borrowers have settled, drop original payloads while retaining the original ID, identity/target/writer binding, frozen message intent, ordered descriptors, effect/latch/receipt state and fresh-check capability in the existing record. A narrower version starts only after fresh confirmation. | Reclaims byte capacity after successful work even if the confirmation response was torn; the retained record can still support original-ID receipt checking. | The current exact-byte send comparison and direct retained-draft facade cannot silently operate on missing bytes. Routed compact records must explicitly reject further send/continuation, remain check-only, and not alter trusted direct callers' contract. Keeping the record still consumes a count slot; a separate bounded compact-record population requires its own retention/expiry choice. |
| **E2: explicit per-attempt close** | A freshly authorized, target-bound action closes that exact attempt against all future entry, then joins every already-bound borrower before dropping it. A no-effect-only version permits this only while every slot and the message are never invoked. | Can replenish both count and bytes without retiring unrelated attempts. The no-effect-only version can safely abandon a known unused selection. | Needs a new closed state/protocol and protection against delayed bound sends, comparisons and candidates; `busy === false` alone is insufficient. If entered attempts may be closed, the user must explicitly relinquish original-ID checking without treating that loss as permission to repeat effects. Unaddressable lost-prepare orphans are not reclaimed by a client action. |
| **E3: bounded expiry of never-entered preparations** | A server-owned deadline first irreversibly closes an attempt whose slots/message have never entered; subsequent entry checks must observe that closure, and reclamation waits for all borrowers. | Can reclaim lost-prepare or idle orphans without a browser release message, including both count and bytes. | Adds expiration semantics and races with a valid but delayed original send/prepare response. Original IDs must remain unusable, never recycled or reconstructed; expiry cannot trigger automatic reprepare. It does not reclaim successful or uncertain entered attempts. |
| **E4: earlier transient-lane release** | Drop all producer/comparison-capture references first; separately account and join attempt/SDK/response borrowers, with retained payload leases still charged. | Allows another framed request to reach file-aware attempt/busy admission while prior foreground work continues. | Orthogonal to retained-capacity reclamation: it does not free a retained slot or original bytes. It needs a distinct memory/lifetime argument for overlapping foreground work and cannot release merely on HTTP finish. O instead accepts generic lane-full refusal. |

A useful composite comparison is **E1 after fresh confirmation plus E3 for never-entered orphans**, while keeping unknown uploads and message uncertainty under their original accounting. It improves two common exhaustion paths without pretending an unknown effect is safely replayable. It still needs an explicit bound for retained compact records and does not solve indefinite unknown-effect retention. This is a feasible alternative to evaluate, not the selected policy.

Compaction can technically extend to permanently stopped unknown-upload attempts because no further payload upload is allowed, but it removes server-side original-byte retention and changes retained-input semantics. Keeping only known descriptors does not reconstruct the lost upload ID. Whether page-local native Files are sufficient for that reduced retention promise is a separate contract decision, not an implementation shortcut.

Conversely, deleting a confirmed record after quiescence need not itself create a duplicate write if all later old-ID sends fail closed. Its problem is different: a torn confirmation can leave the browser unable to perform the promised original-attempt check. Preserving a bounded check-only record addresses that problem; treating deletion or generic absence as safe-to-resend does not.

None of these alternatives permits:

- reclaiming an entered/unknown attempt merely because it is old, least recently used, hidden from the browser or associated with a closed socket;
- uncharging while an old invocation can still borrow, classify or enter against that record;
- replacing exact byte comparison with a name/size match, provider search or unreviewed digest identity;
- returning a release credit as authority to replace an uncertain effect under a new ID;
- claiming uploaded-file deletion. The inspected source supplies no attachment-delete operation; releasing local references cannot erase provider objects, carrying messages, downloaded bytes or external copies.

## 8. Inputs reserved for the coordinator's decision

Option O is complete as a **finite local ownership policy** only with explicit acceptance of all three consequences:

1. **Lifetime throughput:** installed preparations consume eight/80 MiB capacity until trusted retirement, including success and orphaned prepare responses. This is not a steady-state service budget.
2. **Failure availability:** unsettled foreground borrowing can hold the one file lane and old-owner credits indefinitely; neither replacement nor a deadline bypasses it.
3. **Retention scope:** full local bytes/effect records stay with the owner, but browser navigation and owner/process loss do not gain durable recovery, cancellation or erasure guarantees.

If those consequences are unacceptable, the decision is not simply a larger number. Select explicit earlier-release predicates and define which original-ID/input guarantees survive, how compact records are bounded, and how delayed borrowers are fenced. The comparisons above leave that choice open.

Neither option changes the separate deployed 100 MB/X1/X2, hosted ownership/ACL/issued-URL, external privacy, requested-assistant, LC.reload, Q6/restore/old-worker, D18 settlement or deletion/erasure obligations. `EV04.files`, `EV05.files`, `EV10.files`, `EV19.files` and `EV19.create` remain held; this proposal supplies no runtime, selector or rollout pass.

**Work performed:** static document/source inspection and this proposal only. No code/test/ledger changes, executable checks, browser/provider operations, commits or delegation.
