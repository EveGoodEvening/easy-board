# Environment self-check — local read-only plan

**Local implementation handoff on `e9225d3a374557cebec4d5132c685bcbc4bf1f84`.** The [independent handoff review](board-desk-c8-environment-handoff-review.md) accepted C-8.a's held browser evidence and the diagnostic design. Its three missing regression selectors are included in the commands below. This authorizes the five-path local screen and tests, **not** hosted activation.

## Decision and traceability

Build the next screen only as **selected-space, current-admin “环境自检（本地）”**: the actual registered
Desk writer’s observed identity and effective `read`, `post`, `label`, `manage` for that exact space.
The pin supports these reads; the coordinator’s probe establishes differentiated SDK answers.
The remaining gate is actual writer registration plus human/space/name binding, not another feasibility experiment.
[PRD A-3](../../research/fable-5.2-max/board-desk/prd.md#上手a) and [delivery A-3.a–c](board-desk-delivery-evidence.md#3-requirement-to-ac-to-slice-traceability) require identity/scope, actionable repair and honest untested states.
[A13](../../research/fable-5.2-max/board-desk/design/project/A13.dc.html) supplies layout, not evidence.
[P3-01 / EV01.entry](board-desk-delivery-corrections.md) correct its static green checks, “approval unaffected” promise and A8 entry.
This is partial local A-3, not the first-authenticated-opening/deployment gate or a permissions editor.

## Exact public operands and evidence

- `writer.me()` takes no space argument. `Me` exposes `actor`, `principal`, `kind`, `handle`, `name`, `avatar`,
  `profile`, optional `via`, `expiresAt`, `can: AccessSummary`; the latter maps channel patterns to permissions, implications included.
- For canonical channel `S`, evaluate `compileAccess(me.can).can(permission, S)` from `@vercel/board/access`.
  Validate observed fields; malformed/failed observations are **unconfirmed**, never allowed or missing.
  No prefix matching, wildcard-only test, Desk action flag, or reconstructed grant graph.
- `writer.explain(S)` **without a principal selector** independently answers `channel`, `pattern`, `over`, `level`,
  `grants`, `capped`, `can`. Require `channel === S`; compare only `can`. Another `{user}`/`{project}` asks a different question.
  Product acquisition needs only existing `me()` plus the existing authorized Board read; self-explain is the contract oracle.
- Under inspected `node_modules/@vercel/board/`: docs `04-reference/02-board.md:618–663,808–822`,
  `01-board/09-access.md:115–150,245–303,327–405`; types `dist/routes-CSnxZyyb.d.mts:744–783,1966–1974,2196–2209`;
  public export `dist/access.d.mts:28`; evaluator `dist/access-CIj7v_Dr.mjs:146–190`. These are **0.57.0**, not hosted evidence.

**Direct local SDK:** own-code `board({backend:local(...)})` is unrestricted `board:client` unless its handle is narrowed.
`as(profile,{can})` can narrow rights; profile is separate. See `dist/local-Bt1-jA9A.mjs:5227–5248,5336–5340,5581–5594`
and `dist/auth-BDWGvFWl.mjs:511–539`. Do not call this a Vercel project, team owner or deployment credential.
**Normalized local HTTP:** `GET /me` and `GET /grants/explain?channel=<S>` concern the HTTP caller
(`dist/errors-BfMR39F0.mjs:1425–1426,1663–1668`); K.cli’s `local:fixture:cli` is not the direct Desk writer
([contract](../../tests/contract/cli-interop.test.ts#L18-L19), 102–107). No new authenticator or CLI diagnostic.
**Hosted:** `/me` identity/`can` conversion and explain forwarding exist (`dist/exports-x-ioAfbp.mjs:3659–3687,4110–4119`),
but prove neither hosted grants nor installation/team/lossless reads. Node `board()` can select `BOARD_URL` even with `fetch`
(`dist/server-BSexF7Bk.mjs:1114–1119`): never construct an ambient second handle to check the registered source.

## Coordinator’s executed probe — accepted, not repeated

Reported Node 24.22.3/pin 0.57.0, stripped env, disposable `local({memory:true})`; no account, seed, Board write or network:
direct `me()` gave actor `board:client` and wildcard read/post/label/manage; self-explain gave those rights for exact `study` and `control`.
Same backend, `sdk.as(null,{can:{study:['read']}})` kept actor `board:client`, but `me.can` had only `study:read`;
self-explain gave `study:read` and none of those four permissions for exact `control`.
This is real local differentiation, **not** channel existence, data-read/write success, hosted grants or product-writer registration.
The narrowed handle is an independent control, never a diagnostic re-scope or production restriction inferred from a fixture.

## Minimal route and publication contract

1. One GET `/spaces/${encodeURIComponent(S)}/environment`, conditional link from the existing selected-space page.
   Back to exact space/Home and explicit reread only; no first-login redirect, global setup, owner-consent link or fake repair button.
2. Current **Desk admin AND ordinary space-read admission**: original opaque session, installation, current team eligibility,
   roster, audience and bound Board read right. Admin is not entitlement to all spaces. Unauthorized/unknown links get generic missing.
3. Add a side-effect-free lookup inside `bindCommandHandler`, sharing its existing predicate for retirement, publication and `registered.source === commands.source`. Use it for link eligibility and to call `me()` on that exact registration. Do **not** call `ownerFor`, allocate or retire a preparation, mint action CSRF, change command behavior or construct another SDK handle. The original handler and publication must still match even if their successors wrap the same SDK.
4. The diagnostic reads **only `S`** through the existing reconciler, not the settings-enabled sibling-navigation loop. Require a current ready batch for that wrapper and channel. With settings configured, use the current `accessSettings` / `readSettings` / `currentSettings` observation for `S` alone; witnessed absence uses the canonical ID. Without a settings owner, use the admitted policy title. Never substitute a stale name.
5. After `me()` and name acquisition, authenticate the original cookie as the last await. Synchronously test viewer, current entitlement, handler/publication/source and retained batch/name. Known loss or retired registration: generic missing. Still entitled but superseded/broken required witness: opaque retry, no old fields. Failed/malformed `me` alone: render the witnessed read, unknown writer/permissions and explicit reread, not old authority or presumed denial. These are separate timestamped observations, not guarantees about subsequent operations.
6. Ordinary selected Space shows the link only with matching admission, witnesses and read-only writer lookup, without calling `me`. Protect that page when the link is present as well as the diagnostic itself; use a generic title. No Home/sibling link or data, new prepared attempts or mutations.
   Protected escaped/private-no-store shell; pagehide concealment and persisted-history reload. Never disclose credentials,
   raw provider errors, full `me.can` patterns/grant rows or other-space names. Use current admitted Desk title bound to canonical `S`.

Existing seams: [DeskLocalBoard / bindCommandHandler](../../src/server/desk-routes.ts#L198-L240), registration/publication (283–355),
read/name fences (1350–1523); [auth](../../src/server/auth.ts#L341-L377) verifies signed login then issues a scoped **opaque** cookie (386–467).
[Access](../../src/server/access.ts#L77-L99) separates human admission from supplied Board rights;
[LocalRequestSource](../../src/server/board/local-requests.ts#L10-L18) already includes `me`, with writer binding checks at 371–389,730–766.
[Loopback rights](../../tests/support/desk-loopback.ts#L545-L564) are fixture policy, not a capability observation.

## Honest screen and one repair

- Current space/title, “本地观察”, checked time, “仅此空间；不是团队部署检查”; actual writer identity with principal/actor/profile in technical details.
  Separate the logged-in Desk admin and policy from that writer; do not infer Vercel roles/team or human attribution from `me`/OIDC.
- Four rows **读取 / 发言 / 加标签 / 管理**: “本次报告允许 / 本次报告不允许 / 未确认”, SDK operands in details.
  Require a plain `AccessSummary` map of valid pattern → permission arrays and valid displayed identity fields. An empty map is valid; the broader input forms accepted by `compileAccess` are not `Me.can`. Compile once and evaluate each action on `S`. Do not publish raw patterns.
  `post` is not successful task creation; reply also needs read; labels need label; manage is not ownership or approval/release safety.
- Separate actual Board-read completion from capability reporting. Empty lists do not prove existence; 404 alone proves neither missing rights nor absence.
  Missing read keeps opaque denial: this cut does not disclose otherwise unreadable names to repair them.
- Events: “未验证事件监听或端到端延迟”; [local reconciliation](../../src/server/board/events.ts#L23-L35)/Home polling is not a watcher or five-second guarantee.
  Assistants: “未在此检查中验证在线状态”, not “没有助手”. Hosted install/team/connections/owner consent stay unverified.
  Existing assistant entry is granted `/spaces/S/assistants`; E4 remains request-bound `/spaces/S/requests/<root>/connect-agent`, never A8.
- **A-3.b:** only for confirmed missing `post`/`label`, present one selectable handoff: “请把这条请求发给此 Desk 的部署维护者：请在此 Desk 注册的本地写入句柄配置中，仅为空间 <S> 保留现有读取并补上 <实际缺少的权限>。配置更新后，返回此页重新读取。” Reread is an ordinary GET. The observation identifies a missing capability, not its cause.
  Source/space-bound external instruction, not executed repair or no-terminal proof; no wildcard grant, human-role change, grant to `board:client` or token upload.
  Missing manage does not block independently supported reads or promise approval. Failed observation offers reread, not invented privilege repair.

## Ownership, review and exact small gate

After independent plan review and explicit authorization: own `src/server/desk-routes.ts`, `src/server/desk-html.ts`,
new `tests/contract/environment-self-check.test.ts`, new `tests/e2e/environment-self-check.spec.ts`, minimal `tests/support/desk-loopback.ts` changes.
Rebase onto verified C-8.a first; use references to enumerate changed callers/signatures; preserve dependency UI, D-3.a name fences and K.cli writer identity.
Use one immutable real SDK handle for every registered wrapper method, including `me`. For the read-only control seed independently, then bind **all** wrapper operations to the limited handle. Do not change `local-requests.ts`, auth/access/settings, command policy or the dependency acquisition contract.
Use an environment-specific observer/barrier in the opt-in fixture: command-phase instrumentation alone misses `me` outside command requests. The [independent plan review](board-desk-environment-self-check-plan-review.md) defines exact disclosure and caller controls.

- **K.environment:** same real local writer registered for reads/commands; independently compare `me` plus exact self-explain against route output.
  Positive full-rights writer; separately preconfigured/registered real read-only handle gives missing post/label; `control` never inherits `study`.
  Controls: same actor/different source or handler; member versus admin with identical Board rights; unknown space; revocation/admin/audience/name/publication
  change across held read/`me`; malformed/rejected `me` stays unconfirmed. No flags or 404-only negative oracle; no narrowing during diagnostics.
  Observe zero backend mutations/uploads/preparations during checks; preceding fixture content does not establish write capability.
  Include wildcard with an exact channel override, same-actor handler replacement and a visible sibling whose read fails. Check the selected space remains independent; use positive controls for the exact original registration and human admin.
- **W.environment:** real space → entry → observed identity/rights → repair/reread/back; compare real SDK results, admin denial, source retirement and history restore.
  Keyboard, 1440px/390px, no console errors/external requests; no scripted painting of negative states. Reuse the signed-login/opaque-cookie harness.
  Require a trusted persisted return with the former private page hidden and inert until the held fresh GET completes. Do not substitute a synthetic pageshow event.
  Retain the ordinary `W.spaces` selected-space consumer as well as the rename case. The route gate also selects `D-3.a K.routes: a held Board read distinguishes refreshed settings admission from actual withdrawal` and `D20 K.routes: current reply form, exact transport, route-first binding and no post-entry send as check`. Run both current `^K\.cli:` leaves and the C-8.a routes if shared detail/fixture behavior changes. Check the actual matched titles.
- After final edit: `npm run build:core`, then `node --test --test-concurrency=1 dist/tests/contract/environment-self-check.test.js`.
- Existing routes (7 named predecessors plus 8 C-8.a cases on this fixture): `node --test --test-concurrency=1 --test-name-pattern='^(renders only exact-space|denies missing, denied|D-3\.a K\.routes: (warm projection|activated navigation|a held Board read distinguishes refreshed settings admission from actual withdrawal)|D20 K\.routes: (eligible detail with mismatched registration|current reply form, exact transport, route-first binding and no post-entry send as check)|C-8\.a K\.routes:)' dist/tests/contract/request-routes.test.js`.
- Both real CLI fixture consumers: `node --test --test-concurrency=1 --test-name-pattern='^K\.cli:' dist/tests/contract/cli-interop.test.js`.
- Browser, with approved installed `DESK_READ_BROWSER`: `~/.omp/bin/heavy-gate -n 1 -m 6G -- node --test --test-concurrency=1 --test-name-pattern='^(W\.environment:|W\.spaces:|D-3\.a W\.spaces:)' dist/tests/e2e/environment-self-check.spec.js dist/tests/e2e/spaces.spec.js`.
  First check `free -m` and gate `--status`; finite gated calls require `async:true, timeout:0`, no outer timeout; one browser, reused contexts, close in `finally`.
  Stop if isolation unavailable. Add only actual C-8.a/shared-signature callers at handoff, not the whole suite. No installs/provider/CLI/live-Board diagnostics.

## Still open

Real first deployment/authenticated entry (A-1/A-2/EV01.entry), hosted team/role/grants and production/preview controls, write/ownership and approval/resume safety,
watcher health/latency, assistant presence/first claim, inaccessible-space repair, durable auth/configuration, and all real-user/hosted milestones.
The original plan used static source/docs/types comparison and the coordinator’s SDK probe. The subsequent local verification is recorded below.

## Verified local behavior

On a signed-in installation with the matching Board writer registered, an administrator opens **空间 → 环境自检（本地）** (`GET /spaces/<encoded canonical space>/environment`). The screen shows the selected-space read, the writer's observed identity and its reported `read`, `post`, `label`, `manage` separately. Only a confirmed missing `post` or `label` produces a selectable request for the deployment maintainer; reread is a real GET. An unavailable or malformed writer report leaves the four rows **未确认**. The screen neither grants permissions nor checks a live deployment.

The final coordinator gate used Node 24.22.3, npm 12.2.2 and local Board 0.57.0. Typecheck, lint and core build passed. **6** environment contracts, **15** named predecessor routes and **2** stock CLI contracts passed. The sixth contract distinguishes loss of the original writer registration from an inconclusive cookie lookup after the Board read and at final publication; it also checks current Board denial and a failing settings read with and without audience withdrawal. Known withdrawal returns the same 404 as a missing route. A failed lookup without known loss returns opaque 503; it never falls back to the opening identity to publish facts.
The [independent code review](board-desk-environment-self-check-code-review.md) identified the lookup-failure distinction; the [final rereview](board-desk-environment-self-check-code-rereview.md) found no remaining local blocker.

**3** serial gated browser cases passed under Chrome 156.0.8078.79 (environment, ordinary Space, rename). During trusted persisted Back and Forward the foreground original document stayed hidden, inert and unfocusable until its one fresh GET returned. Back rendered the newly authorized name; after registration retirement Forward rendered the generic missing page. No skips. Coordinator logs and inspected 1440px, 390px, refreshed and denied captures: `/tmp/desk-environment-coordinator.THsN9iii/`. No hosted, first-login, live-team, successful write or permission-repair claim.
