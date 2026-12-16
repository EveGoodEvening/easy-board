# G-1 / A-2 — remove one Desk membership

**Reviewed local cut: `RM.remove`, opt-in.** A pre-provisioned administrator removes **another person's Desk membership**; that person's already-valid session loses Desk access without changing their Vercel membership, Board grants or login credential. This is partial G-1.a/c and A-2.b. The [independent handoff corrections](board-desk-roster-management-plan-review.md) are part of the implementation contract, not evidence of execution or approval for production.

Design source: the supplied verified integration `3b3a70dc3d`, `/root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f`. Static inspection only; no application, test, browser or provider operation was run for this plan.

## 1. Short user handoff

1. 已预先登记的管理员从首页打开「成员与角色」。
2. 选择另一位成员，确认「仅移除此 Desk 的访问；不会移出 Vercel 团队，也不会修改 Board 权限」。
3. 确认成功后，点击「重新读取成员名单」；该成员不再列出。
4. 被移除者用原来的登录状态重新打开 `/entry`，看到「当前无法进入此 Desk」；原空间和请求链接返回原有通用不可访问页。另一位未移除成员仍能访问原来的空间。

The page must say **「本地验证：名单更改仅在当前运行期间有效，重启不保留。」** There is no supported production start/deploy composition in the manifest. Do not offer this process-local implementation as a durable team administration service.

## 2. What already exists; what is actually missing

| Inspected source | Consequence for this cut |
| --- | --- |
| [`config.ts`](../../src/server/config.ts), `AccessConfig` | One installation/Board, exact `(issuer, subject)` roster, admin/member roles, canonical space audience and approvers. Current trusted snapshot only; no writer or persistent configuration owner. |
| [`access.ts`](../../src/server/access.ts), `authorizeMembershipEdit` | Current independently eligible administrator, exact installation and target; removal of the final roster administrator is denied. Its comment explicitly requires atomic application against the checked roster. It is not an HTTP mutation or a recovery mechanism. |
| `authorizeInvitationAcceptance` | Checks an independently verified, active, exact-recipient offer and current inviter role. No issuer, invitation storage, consumption transaction, delivery or bootstrap exists here. Do not turn this predicate into an invitation feature. |
| [`auth.ts`](../../src/server/auth.ts), `createConfigAuthenticator` | Already recognizes `member.remove`, supplies scoped action-CSRF/session contexts and exact lifecycle-binding observations. Contexts are observations, not commit authority. `authenticateMutation` alone cannot fence a session revoked after its asynchronous read. |
| [`space-settings.ts`](../../src/server/space-settings.ts), `Options.sessions` and `stageAdmission` | Existing local precedent for resolving the original `StoredSessionContext` synchronously through `inspectCurrentSession`, checking exact binding, current policy and deadlines at effect. Its rows are space display/template settings, **not** a roster store. |
| [`desk-routes.ts`](../../src/server/desk-routes.ts), `DeskLocalBoard` | `registerPolicy` owns a copy of config; active publication selects that policy plus independently registered source/rights/display/disclosures. Ordinary reads, entry and command composition consume it. Historical `readAuthority(token)` is not an active-owner check. |
| `DeskLocalBoard.publish`, `bindCommandHandler`, `bindSettingsHandler` | Plain `publish(nextPolicy)` defaults integrations/agents to empty and retires the command owner. The current command publication is captured once. Settings require **the identical** `policy.config` object. A second roster Map, mutating seed config, or calling `publish` alone cannot meet this handoff. |
| [`tests/support/desk-loopback.ts`](../../tests/support/desk-loopback.ts), `replacePolicy` / `publishSettings` | Test controls, not an end-user writer. `replacePolicy` drops disclosure families; `publishSettings` rebuilds eligibility/right proofs. Neither is an acceptable removal implementation. `removeReaderMembership` removes independent team eligibility, not the Desk roster. |
| [`desk-html.ts`](../../src/server/desk-html.ts) | Existing protected shell, escaped text, private/no-store responses, same-origin mutation-script pattern, generic denial and native-history conceal/reload. The navigation explicitly says 「按页读取 · 不实时更新」. |

[First entry](board-desk-first-entry-plan.md#verified-local-behavior), [browser sign-in](board-desk-browser-sign-in-plan.md#verified-local-behavior), [signing-key rotation](board-desk-signing-key-rotation-plan.md#verified-local-behavior) and [strict current-team admission](board-desk-team-eligibility-plan.md#verified-local-behavior) are already delivered locally. Reuse them; do not propose another entry page, login flow, key adapter or truthiness fix. D25 remains the controlling [writer/admission decision](board-desk.md#d25).

**[INFERENCE] Feasibility:** one-process removal is viable, but only with a small canonical-configuration/publication owner included in the same cut. No provider lookup is needed to remove an existing Desk grant. A production directory, durable writer and bootstrap remain absent; local fixtures cannot supply those proofs.

## 3. Scope and UI

| Scope | This handoff |
| --- | --- |
| Removal | Another existing member or administrator, from this installation only. Remove the exact roster row and that identity's audience/approver entries atomically. Do not delete the spaces. |
| Self-removal / roles | No self-removal or role editor in this first cut; enforce this server-side, not merely by hiding a button. The current actor therefore remains an independently eligible administrator after a permitted removal. Last-admin policy still runs at effect. Full G-1 recovery/self-removal remains open. |
| Invitations | No invitation button, email box, acceptance link, implicit re-add or guest toggle. Issuance/expiry/revocation/one-use acceptance and exact identity verification need their separate writer contract. |
| Per-space audience | Removal cleans only the removed identity's existing entries. It cannot add audiences, edit approvers generally, change Board ACLs or make an administrator an all-space reader. |
| Bootstrap | Consume independently pre-provisioned administration. Empty roster stays empty. No first-login promotion, deploy-button inference, recovery secret or automatic enrollment. |

Add one admin-only Home link **「成员与角色」**, only when the opt-in writer is registered and the final current-admin fence passes. Keep `/entry`'s existing destinations unchanged. Literal **`GET /members`** is an installation-admin page: it needs no arbitrary space entitlement or Board `manage` permission and performs no Board acquisition. Render only Desk identity and Desk role, plus removal controls. Without a separately sourced name, show escaped issuer and subject as selectable technical identity; do not invent email, Vercel role, activity or directory verification.

The page uses the existing protected shell with a Home link, generic document title, and no space inventory. The administrator's own row has no removal button. Other rows open a native confirmation dialog with the exact selected identity, 「取消」 and 「确认移除」; Escape cancels and returns focus. Copy:

> 仅移除此 Desk 的访问，不更改 Vercel 团队成员或 Board 权限。此人的后续 Desk 访问和操作将被拒绝；已查看的内容和已发送的操作不会撤回。

Use a membership-specific script/CSP facet following the settings mutation pattern, not its settings writer. No browser storage, credentials in URLs, automatic POST retry or client-only row deletion.

## 4. One canonical transition, not a second roster

Put the local ownership change beside `DeskLocalBoard` in `desk-routes.ts`; do not introduce a general configuration database or generic transaction framework.

1. **One root.** The opt-in composition uses the Board owner's active publication as its sole canonical configuration pointer. Its `currentAuthority` is an owner-derived getter, not a separately maintained `let authority` mirror. Metadata for owner incarnation and expected revision belongs beside the immutable config, not inside identity/session claims. Initial provisioning copies once; requests never mutate caller-owned seed objects. All opt-in fixture policy controls must read this current root, not an earlier `policy` variable.
2. **Stage the successor before effect.** Starting from the exact current policy, build one immutable successor: unchanged tenant/installation/Board, only the target roster row removed, and only that same exact identity filtered from each audience/approver list. Preserve other identities byte-for-byte; do not trim, normalize case or match by subject alone. Use length-safe tuple encoding for form authentication, not delimiter concatenation.
3. **Preserve the rest of the publication.** Retain the exact Board revision/source and its rights, canonical paths, display records, creators and reply observations; retain both owned integration and agent disclosure families. Removal must not recreate channels, settings rows, templates, bindings, task/history facts or attribution. A historical creator remains a historical creator after removal.
4. **Settings share this config, not a copy.** The opt-in settings authority view must derive `config` from the same canonical policy. Its independently supplied owner/binding/eligibility/right/initial/catalog evidence remains unchanged, including expiry and any withdrawal. Advance its authority revision so old contexts fail; keep the existing store and every row ID/revision/value. Do not call the fixture's proof-regenerating `publishSettings`, reseed rows, extend proof windows, or repair an unrelated/retired settings owner by overwriting its config. Establish this shared-owner binding at construction; mismatched bindings fail closed before the roster surface is enabled.
5. **Keep command attempts.** Add an explicit roster-only successor path, not a relaxed generic `publish`. For that path retain the same registered `LocalRequestPreparation` and its attempts/reservations/correlations; supply its already-supported `Authority.publication()` from the live canonical root instead of the captured constant. Prebuild an immutable command publication referencing the new `policy.config` and unchanged rights/source. Existing `#current` checks reject an invocation crossing a publication change, while a fresh authorized invocation can resolve the original attempt ID. Source/writer/handler replacement must retain its existing retirement behavior. Never rescue an old invocation by rebinding it mid-flight.
6. **One synchronous activation.** After the effect-time checks below, switch the active root once, with the corresponding read/command/settings views already staged. No await, external read, reentrant hook or fallible publication callback between authorization and activation. A failed comparison/validation leaves the old root intact. No “saved config, publish later” window and no rollback to old permissions after success. A retired owner cannot activate a successor.

A successor invalidates old reads, forms and in-flight command witnesses. Keep the same command owner and its attempts; a fresh authorized POST may send an unentered original ID or reconcile an uncertain original ID without a second write. In a still-open, unaffected reply page, a person who already saw uncertainty can explicitly check after removal. This does not recover IDs after full navigation, Home context replacement or a crossing response that retired the form.

The opt-in owner rejects stale disclosure tokens and stale policy/config publishers; a retired handler cannot bring back an old roster. Join the existing settings evidence by exact owner, binding, source and compatible Board revision **before** seeding. Cache the view only for an unchanged proof and publication; preserve original validity windows and withdrawals. Do not touch independent proof inputs during the membership switch.

The already-supported command publication callback means this design does not require changing `board/local-requests.ts` or weakening its equality/last-await checks. Likewise, use the existing settings authority dependency rather than editing the settings row store. If either assertion proves false during implementation, review that exact delta before broadening the cut.

## 5. Authority at effect and stale forms

An opt-in opaque registration binds this writer to the exact Board owner, auth lifecycle/realm/incarnation, canonical origin, synchronous session inspector and independently supplied current-team predicate. Reuse `createConfigAuthenticator` for **`member.remove`** and the existing action-scoped CSRF generator; do not accept a browser-supplied actor or an `AuthenticatedIdentity` snapshot as a commit capability.

`GET /members` authenticates the original unambiguous cookie, checks current installation membership/admin and independent eligibility, then issues per-row form contexts. A context authenticates the original session, owner incarnation, exact active revision, literal removal action and target `(issuer, subject)`. It is separate from CSRF and grants no authority by itself. Fence roster HTML and contexts after the last original-cookie lookup; known loss yields generic 404, intact admission with superseded evidence yields opaque 503. No roster in public/error bodies or hidden JSON.

Bind the form to the exact stored-session handle (not just its cookie), sign the issued revision and losslessly encoded identity tuple, and compare the authenticated revision with the current one. Display escaped, unambiguous identity text, never parse it as the target. Resolve the original handle synchronously after the last await on both read and effect/receipt paths. The shared auth/proof clock uses finite Unix seconds; an expired observation cannot revive on clock rewind. A Store `after('read')` control must distinguish a returned-but-retired row from a current row.

Literal **`POST /members/remove`** accepts only the bounded exact JSON shape `{ target: { issuer, subject }, context }`, with the existing separate `X-Desk-CSRF` header. Reject duplicate/ambiguous Cookie, CSRF, Origin, Host and Content-Type fields, wrong exact origin/host, content encoding, extra fields, malformed/truncated/over-limit input and route aliases. Follow the existing bounded settings ingress, including disconnect handling; no mutation GET or request-selected installation.

After input/authentication and all controllable waits, the writer synchronously:

- Resolves the authentic `member.remove` context and **original** stored-session handle through the same source's `inspectCurrentSession`; checks exact binding, identity and finite strict expiry using the owned clock. A revoked/rotated/replaced context cannot be rescued by a newer session.
- Rechecks the active, non-retired canonical owner and original form revision. Obtains strict-positive current team eligibility through the normalized installation-bound predicate; false/missing/async/unknown never admits. Throws fail closed. The supplier must remain synchronous and non-reentrant; this is not remote-provider atomicity.
- Builds `VerifiedSubject` from that current session, invokes `authorizeMembershipEdit(currentConfig, caller, { kind: 'remove', target })`, and rejects self-removal. No role from a session/form, no space-admin shortcut.
- Checks the staged successor still belongs to that same revision and activates it without yielding. Two administrators removing each other cannot both succeed: the first change invalidates the second actor/form; at least the currently eligible acting administrator remains. Concurrent edits to other targets cannot overwrite each other from the same old form.

CSRF is not a one-use invitation or a stale-form guard. Expected-revision comparison supplies the no-lost-update/replay boundary. A membership absent after a competing request is not proof that this request removed it.

## 6. Wire outcomes, readback and revocation bounds

Use private/no-store headers throughout. Unauthorized responses reuse the existing full generic missing response; authorized JSON outcomes carry only a fixed kind and exact completion marker, never target identifiers or internal errors.

| Condition | Public result / browser behavior |
| --- | --- |
| Not opted in, wrong literal path/method, invalid credential/transport/CSRF, non-admin, lost eligibility, foreign owner/scope | Existing generic 404; no roster, diagnostic or target-existence distinction. |
| Currently authorized admin, authenticated but superseded form | 409 `conflict`: 「成员名单已变化，请重新读取后确认。」 No write. |
| Authentically bound request disallowed by the self/administrator invariant | 409 `blocked`: 「不能移除自己；Desk 名单须保留一个管理员角色。」 No write. A tampered self target is a generic denial; the policy's last-admin case does not prove future administrator availability. |
| Known failure before activation | 503 `unavailable`: 「暂时无法更改成员名单。请重新读取后再试。」 No effect is established by the owner, not inferred from HTTP failure. |
| Activated successor, exact current readback, still-authorized original actor | 200 `removed`: 「已移除。请重新读取成员名单。」 Retire all old form contexts in the page; real GET link to `/members`. The fresh server-rendered list, not a DOM-only deletion, confirms absence. |
| Possible effect, lost/truncated response, failed or superseded readback | `unknown` when a safe response is possible, otherwise client uncertainty: 「尚不能确认结果，请重新读取成员名单；不要重复提交。」 Never roll back or replay automatically. Readback reports current membership, not historical human attribution. |
| Actor loses authorization after activation but before output | Generic 404 with no roster/receipt details; committed removal remains. Failed session lookup cannot authorize disclosure; independently known loss still wins. |

Reauthorize and read back from the canonical owner before a success receipt; final original-cookie authentication is followed by synchronous current-owner/config/session/eligibility checks. No Board call is needed to establish absence in the Desk roster. On success/conflict/uncertainty, retire the submitted dialog and all stale controls and expose the real readback link, not a second click on the old form.

**Immediate means server authorization, not erasing already-delivered pixels.** Existing target cookies remain valid identity credentials, but every fresh protected request is denied; held reads cannot publish old names/links and commands cannot newly enter the SDK after the removal fence. An already-entered Board effect may still finish; do not claim cancellation, rollback or deletion of its history. Existing Home/space/detail and command wire semantics stay unchanged. This baseline has no browser push subscription to revoke and cannot retract an already-read page or external Slack/CLI copy. Native history must remain concealed until fresh authorization. Do not claim full G-1 subscription or hosted all-session lifecycle acceptance from this cut.

## 7. Exact ownership

| Path | Work owned by this cut |
| --- | --- |
| `src/server/desk-routes.ts` | Opt-in member registration; canonical roster-only CAS/publication transition; live command publication without owner reset; shared-config settings authority facet; literal member GET/POST; action-bound form context, effect/readback fences; admin-only Home-link admission. Keep unrelated `publish`/retire semantics. |
| `src/server/desk-html.ts` | One protected member page and confirmation/status script; Chinese copy above, Home entry, escaping, generic title, no-store/CSP and existing history behavior. No invitation/role/audience editor. |
| `tests/support/desk-loopback.ts` | Opt-in composition using the same canonical owner, real signed fixture identities and opaque cookies; two sessions for the target, unaffected viewer/admin and other installation controls; independent team evidence; transition/transport barriers stay in process. Never implement removal in a fixture callback instead of the HTTP writer. |
| New `tests/contract/members.test.ts` | Named signed-cookie oracles below, with real local Board-backed destinations and original command IDs. |
| New `tests/e2e/members.spec.ts` | Real desktop interaction and native history through that same listener. |

No auth/session/key implementation, provider, invitation store, membership mirror, database, dependency, deployment or ledger changes. `config.ts`/`access.ts` contracts remain unchanged. Existing assertions directly affected by the opt-in rendered Home link must be updated, not bypassed. LC.files and the deferred narrow diagnostic remain out of scope.

## 8. Narrow acceptance and prospective commands

These tests do not exist yet and were **not run** for this design. New contract titles:

- **`RM1 K.members: removal changes one canonical Desk membership`** — valid admin removes another exact identity; target's two original cookies still authenticate and independent eligibility stays true, but `/entry` gives 403 and Home/space/detail/commands deny. Other installation with the same subject and an unaffected local viewer stay admitted. Fresh authorized roster GET proves absence; no session/team/Board mutation.
- **`RM2 K.members: original session action and form bind the effect`** — positive control plus ambiguous transport, wrong action-CSRF, different session/issuer/scope, forged target/context, aliases, bounded ingress and disconnect. Hold original auth/context acquisition; revoke, rotate, expire, remove/demote actor or withdraw eligibility before effect: no removal. Unknown eligibility is not a directory-removal claim.
- **`RM3 K.members: stale forms and crossing admins preserve a usable administrator`** — same-target replay, different-target stale form, reciprocal admin removals, self/final-admin request and empty roster. One winner at most; no lost updates, auto-bootstrap or self-removal. Known actor loss takes precedence over a stale-form response.
- **`RM4 K.members: held readers and commands lose access without losing sibling attempts`** — hold real Board reads and final auth, then remove target through the real POST. No old HTML/Location or new SDK entry. Separately preserve an unaffected person's prepared text attempt and uncertain real write: fresh authorized same-ID send/check works without duplicate effect. An already-entered target effect is not rolled back or reported as absent.
- **`RM5 K.members: removal preserves unrelated configuration and disclosures`** — compose settings, connection/agent grants and read/write routes. Keep other audiences/approvers, names/templates/row refs, proof windows, source/rights, creator/reply/assistant facts, task state and disclosure revocations. Existing revoked/expired grants do not return. Current getters all resolve the successor; no stale policy mirror or proof reseeding.
- **`RM6 K.members: failure and readback never fabricate success`** — known pre-effect failure leaves canonical state unchanged; lost ACK/transport after activation remains uncertain until fresh authorized readback; successor/readback supersession and post-effect actor withdrawal withhold receipts, never restore membership. Browser duplicate submission never becomes an automatic retry.

New desktop titles: **`RM W.members: administrator removes while existing member stays signed in`** (two isolated contexts, 1440px, keyboard dialog/cancel/confirm/readback, target's real denial and unaffected viewer); **`RM W.members: stale form and uncertain response require a fresh read`** (second admin tab, actual competing POST/lost response, no manufactured success); **`RM W.members: native history never revives the protected roster`** (native Back and Forward, original-document persisted-event/timeOrigin evidence, hidden/inert/unfocusable old roster while one replacement GET is held, withdrawal then generic denial). Synthetic pageshow or an unobserved persisted restore does not pass.

Use distinct current admins in the registered realm, an admin without space rights, two valid cookies for the target, a different-issuer namesake and a separately scoped installation for the unaffected controls. Include a real in-place Home refresh: the admin link must survive framing and remain absent for others. Show an unaffected already-open reply can check its uncertain original ID after removal. Close the native modal and discard grants on page departure; a held Back/Forward GET must not reveal or focus it. Retain the named Home and reply browser predecessors below.

### Implementation review controls

- A Home link must not add a lookup after the last session and Board checks. Obtain its evidence earlier; decide whether to display it synchronously. A Home without settings must retain the same protection. All handlers on a roster-enabled Board must read the owner's active publication, even when they do not serve `/members`.
- Use one session owner, origin and clock for roster and settings. A failed credential read at expiry counts as a time observation: rewinding the clock must not revive the form. A settings proof may follow the same config through roster-only removal, **not** an ordinary replacement merely because the Board revision stayed the same. Test the two publication paths separately.
- Every removable identity in an admitted roster must fit the signed JSON request. An empty component is still an exact string; refuse an unrepresentable roster at provisioning or replacement rather than silently omitting its button.
- The browser checks use the server-rendered response to the readback GET, the named original cookie on the removed member's space and detail, and an explicit click before the survivor's same-ID receipt check. On native history, observe the original shell and modal through the held GET, not just before and after it.

After the last authorized implementation edit, from the implementation checkout:

```sh
npm run typecheck && npm run lint && npm run build:core
node --test --test-concurrency=1 dist/tests/contract/members.test.js dist/tests/contract/access.test.js
node --test --test-concurrency=1 --test-name-pattern='^(FE[2-6] K\.entry:|TE[12] K\.entry:)' dist/tests/contract/first-entry.test.js
node --test --test-concurrency=1 --test-name-pattern='^(renders only exact-space|denies missing, denied, wrong-space and revoked reads|EV18\.agent-local K\.routes: unrelated publications carry owned facts|D20 K\.routes: (current reply form|original-cookie final lookup|actual final GET)|LC\.create K\.routes: Home grants are stable|D-3\.a K\.routes: (warm projection|held settings GET never publishes)|TE3 K\.routes:)' dist/tests/contract/request-routes.test.js
node --test --test-concurrency=1 --test-name-pattern='^(D20 reply seam|LC\.create command seam)' dist/tests/contract/requests.test.js
```

Desktop stage only after separate implementation authorization, using the existing approved installed `DESK_READ_BROWSER`:

```sh
free -m
~/.omp/bin/heavy-gate --status
~/.omp/bin/heavy-gate -n 1 -m 6G -- node --test --test-concurrency=1 --test-name-pattern='^(RM W\.members:|FE W\.entry: protected chooser history reauthorizes|W\.spaces:|D-3\.a W\.spaces:|EV02\.local W\.filters: native persisted Home is cloaked|LC1/LC10 W\.compose: filtered Home|D20 W\.request: lost ACK on a held task)' dist/tests/e2e/{members,first-entry,spaces,filters,compose,request}.spec.js
```

Finite gated bash uses `async:true, timeout:0`, no outer timeout. One serial browser owner, machine-wide width at most two, contexts/pages reused and browser closed in `finally`; stop if isolation is unavailable. Attach only app-first to explicitly already-gated CDP or an existing user relay; no direct eval launch. Record actual matched titles, no silent skips or whole-suite substitution. No browser operation is authorized by this design.

## 9. Retention and genuine prerequisites

This local writer holds canonical configuration and form/publication lineage only for its owning process/installation incarnation. It survives page reload, not restart, multi-worker deployment, backup restoration or source-owner replacement. It does not add an audit log, attribution journal or historical membership database. Do not keep old accepted sessions while silently restoring a seed roster under a new owner; opt-in test incarnations close together. Any future re-enrollment needs fresh explicit audience grants and the separately reviewed credential-generation contract; removal is not permission to revive old grants.

The smallest implementation prerequisite is **the §4 canonical owner and effect fence, delivered with this one removal page**, not a standalone settings dashboard or another fixture-only policy test. If the composition cannot supply the original source's synchronous current-session inspection and coherently shared config/settings views, keep the writer unregistered and identify that exact missing facet; do not substitute a second auth store or a stale Boolean snapshot.

Real-team activation still needs named owner evidence: supported independent `(iss, sub)` → exact-team eligible-person authority with removal/expiry/failure semantics; separately verified preregistered deployer and recovery authority; an accepted durable configuration/session adapter with atomic revocation, restore quarantine and old-worker exclusion under [I2h.a](board-desk-i2ha-plan.md); hosted source/rights and environment binding. Production retention, residency and removal latency require their actual owner decision, not a local default. Already-delivered sign-in/key transport does not satisfy these gates.

Board continues to name its actual project writer. This membership operation makes no Board write and creates no protected human-attribution record for existing requests. Under D25/D22, human attribution remains unconfirmed wherever that independent action-bound record is absent. Invitation, role assignment, self-removal/recovery, general per-space editing, production persistence and live subscriptions remain separately unfulfilled G-1/A-2 obligations.

## Verified local behavior

On the opt-in installation, an eligible Desk administrator opened **成员与角色**, chose another member by issuer and subject, and confirmed removal. The next roster GET omitted that tuple and retained an identically named subject from another issuer. Two existing sessions for the removed member still authenticated, but `/entry` returned 403 and the original space and request returned generic 404s. The removal made no Board write and did not change Vercel team membership or Board permissions.

A stale form could not overwrite the newer roster. When a committed removal lost its response, the page offered **重新读取成员名单**, not a retry; the fresh server-rendered list showed the result. An unaffected member explicitly checked a still-open reply using its original submission ID. Board held exactly one reply, including after that check. Native Back and Forward kept the old roster and dialog concealed during each replacement GET; only the fresh authorized list or the generic denial appeared after release.

The settings row survived a roster-only removal. An ordinary policy replacement, even one handed the same configuration object and Board revision, required a fresh settings proof. A rejected credential lookup at expiry also advanced the clock shared by roster and settings: rewinding the supplied time did not revive the old form or settings right.

Coordinator verification on Node 24.22.3: `typecheck`, `lint`, and `build:core` passed. The §8 selectors passed 33 named core cases (45 TAP nodes including 12 nested controls) and nine serial Chrome 156 cases, with no failures, skips or cancellations. This is process-local removal, not persistent revocation, membership administration at a provider, or recovery of a reply after reloading its page. The production prerequisites in §9 still apply.

## Follow-on: change another existing Desk member's role

`RM.role` covers the role-assignment part of [G-1.a](board-desk-delivery-evidence.md). From **成员与角色**, an independently eligible administrator can promote another rostered member to Desk administrator or demote another Desk administrator to member. Show the exact issuer, subject and requested role at confirmation. No self-change, invitation, new identity, team membership change, or new space, approver or Board grant. The target's existing sessions still need independent current team eligibility.

The literal `POST /members/set-role` accepts only `{target:{issuer,subject},role,context}`. Bind the original session, registration, revision, exact target and requested `admin` or `member` role to the form. Use the existing `member.set-role` action for its own CSRF and effect check, separate from `member.remove`. Both actions must remain representable for every identity admitted by the removal bound. An old form cannot toggle or reapply a role, even when a later change restores the original role. Change just that roster row via the existing publication switch. Preserve ordinary space, command and settings state; normal policy registration must not restore stale roles from a copied configuration.

Preserve the removal wire, stale-form conflicts, original-cookie checks, private final readback, protected history and no-resend behavior. A role success is not a removal success or vice versa. Test both directions with original cookies, a same-subject/different-issuer control, unchanged space entitlements and Board data, late actor demotion, loss of a receipt and fresh server-rendered readback. Run §8's core and Chromium cases, adding `RM.role W.members:` to the browser selector. The hosted and recovery requirements in §9 remain open.

Independent handoff conditions: keep removal at 16,384 bytes and allow the extra 16 bytes for the role field. Read both action-CSRF tokens before the final original-cookie check (`/members` GET #4); the POST effect and receipt remain checks #2 and #3. Test that a deep copy of an outdated role cannot be published under a new policy object, and that an old grant cannot be reused after promotion followed by demotion. Exercise the existing history guard with both kinds of dialog.

**What the admin role enables.** As required by the [space-name contract](board-desk-space-rename-plan.md#composition-and-publication-invariants), a current Desk admin can also rename a space if its audience, Board read, eligibility and settings checks independently pass. Promotion changes this *Desk operation*, not any of those grants or the stored settings row. Demotion must deny even the original open editor's otherwise current save. The confirmation describes this consequence; the regression attempts a real save on an already-admitted space and checks that another space remains inaccessible.

## Verified local role changes

On **成员与角色**, a current administrator can select another member, review the exact identity and promote or demote them. Both of the selected person's existing sessions gained and lost administration on their next request without signing in again. They retained their original space and reply access. The promoted member could rename an already-admitted space, not a restricted one; after demotion the previously open name editor could not save. The role change itself wrote nothing to Board and did not change the spaces or approvers.

Five [role contracts](../../tests/contract/members.test.ts) cover those boundaries, stale forms, conflicting administrators and preserved settings and reply attempts. Two new [Chrome cases](../../tests/e2e/members.spec.ts) covered keyboard confirmation, cancellation and fresh server-rendered readback, including truncated or wrong-action receipts without resubmission. Native Back and Forward kept the old roster and its dialog hidden during the replacement GET. Typecheck, lint and core build passed; **39 named core cases (51 TAP nodes)** and **11 serial Chrome cases** passed, none skipped. TAP and desktop captures: `/tmp/desk-member-role.7xvy30vo/`.

This is the local role editor, not an invitation flow or production membership service. No team or Board permissions changed; role changes do not survive restart.
