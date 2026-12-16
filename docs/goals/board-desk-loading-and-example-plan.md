# B3 ordinary-navigation loading and B5.empty-example — bounded plan

Design handoff against the supplied released basis `121e709ca132e0b5befc36f3e0b0a0ea78c5d73c`, inspected in `t3-71317580-9393751eeff1eb4f`. This is a source-based plan, not browser evidence or a delivery/status change. Only this document is changed. No application, browser, credential operation or test was run to prepare it.

## 1. Source contract and actual gap

- [B3.dc.html](../../research/fable-5.2-max/board-desk/design/project/B3.dc.html) imports `Main` with `variant="loading"`. [Main.dc.html](../../research/fable-5.2-max/board-desk/design/project/Main.dc.html), loading branch and `renderVals()`, supplies **four column placeholders**, each a 72×14 header bar and two 68-high rounded blocks, plus an inbox-shaped group with a 96×14 bar and two 64-high blocks. The grid is responsive. It is static, not a shimmer. `skeleton: [1, 2, 3, 4]` is geometry, not four observed tasks. `showInbox`/`showBoard` are false while loading.
- Do not copy the prototype's surrounding invented spaces, counts, person/role, composer authority or “实时更新中”. Those are not pending-target facts. The [B-3/B-4 and invariant contracts](board-desk-delivery-evidence.md#3-requirement-to-ac-to-slice-traceability) require authorized real board facts, distinct loading/empty/stale states, and keyboard, focus, live-status and reduced-motion behavior. Neither this visual nor a local timer proves B-4's deployed five-second/reconnection obligation. [PRD B](../../research/fable-5.2-max/board-desk/prd.md#首页b) remains the product source.
- The [V1 static delta](board-desk-final-gate-accounting-review.md#v1-static-delta--tracked-through-a8-1f605be-decisions-through-d40) correctly identifies a missing joined visual observation. In [desk-html.ts](../../src/server/desk-html.ts), common `js` writes `正在读取…` into `#loading` and sets `#content[aria-busy]`. The inspected common CSS/markup has **no four-placeholder skeleton/overlay**. A busy attribute alone is not visual equivalence.
- [desk-read.spec.ts](../../tests/e2e/desk-read.spec.ts) currently holds Home → shared-space navigation and samples the old document's text/busy attributes from its click event. It does not sample computed visibility, hit-testing, AX or a held screenshot. Crucially, `depart()` calls `disposeHome()`, which calls `cloak()`: the whole `#home-surface`, including `#loading`, becomes hidden and inert. A successful text sample can therefore describe invisible content.
- [desk-routes.ts](../../src/server/desk-routes.ts) awaits the selected real acquisition and rechecks the original cookie before calling `send()`. `send()` renders the complete document, writes headers, then ends with HTML. No authorized loading shell is streamed before that read. Keep the direct first `GET /` atomic, with its real 404/429/503 selection and JS-off behavior; 1xx supplies no document, and streaming an early 200 or routing/fetching through a shell changes that publication contract.

## 2. Ownership decision: ordinary original document, not a fictitious initial Home

Use an already rendered, admitted, **read-only ordinary Space page**, through an explicit opt-in from that renderer only, as the visible owner. Primary journey: the shared-space page's real `首页` link → `/`, with the actual target GET held in the fixture's Board-read barrier. Empty counterpart: the empty principal's actual empty-space page → `/`. Install each existing fixture session before either journey; do not delay identity, admission or credentials to manufacture a loading screen.

| Situation | Existing ownership and intended disposition |
| --- | --- |
| Admitted ordinary read-only Space → Home or ordinary detail/read | Only the ordinary Space renderer opts in. Its source shell remains visible until `pagehide`; it has no Home/command disposer at click time. Keep its existing protected `pagehide` cloak. Old source navigation remains source navigation, not target authorization. |
| Other source renderers: ordinary/reply detail, common error/denial, forms/settings/members and other protected surfaces | No opt-in, skeleton or new focus handoff. Being non-Home, non-reply or unprotected is not an admission predicate for this presentation. |
| Home → space/filter/mode | Home disposal hides the entire source shell. Keep that privacy lifecycle. The existing held assertion is lifecycle evidence only, **not** B3 visual evidence. This cut does not move a protected subtree outside its cloak. |
| Native restored Home or reply document | Existing trusted persisted `pageshow` cloaks and reloads. Keep the old controls/data unavailable throughout reauthorization. No skeleton change may reveal or revive them. |
| First Home GET with no prior Desk document | There is no Desk DOM to own a pre-response skeleton. **[INFERENCE from response ordering]** a fresh `about:blank` tab retains its browser-owned blank surface until commit; another prior page remains browser-owned. This remains a cold-start contract/disposition, not permission to recreate a held Home diagnostic. Do not call blankness a B3 equivalent. |
| Home periodic reread or error recovery | The existing Home owner uses `#home-pending`, its status/last-success fields and `#content[aria-busy]`. Do not turn background refresh into a full navigation skeleton, change its deadlines or obscure an error. |

This is useful partial B3/INV.design evidence for **ordinary original-document navigation**, not a claim that cold Home now renders the prototype. Keep the cold-Home and outgoing-Home dispositions explicit in the coordinator's accounting. Full B3 equivalence has not been demonstrated or approved. Adding a pre-response Home shell would change acquisition/publication architecture and is outside this small cut, not work blocked on hosted credentials.

## 3. One small implementation cut

Recommended change: one static, decorative skeleton in the existing common renderer, default-off and explicitly opted into only by the admitted read-only ordinary Space renderer, selected by the existing **navigation announcement**, with only the necessary focus handoff. No route, fetch owner, delay, component framework or second renderer.

1. In `document()`, put the static skeleton inside `#content` **only through a default-off explicit opt-in from `boardPage()` when rendering an admitted read-only ordinary Space**. Never infer participation from `!home`, `!protected` or `!reply`: a selected Space already has `protected: true`, which must remain unchanged. Never opt in Home, ordinary/reply detail sources, common error/fixed-denial documents, the separate S1 `readRetryDocument()`, forms/settings/members or other protected renderers. Keep the skeleton CSS-hidden by default. It contains the inbox-shaped group and exactly four repeated column shapes described above, all under `aria-hidden="true"`; no text, headings, links, IDs derived from data, labels, counts, avatars, form controls or target-derived widths. Use native elements and the existing colors/radii/grid breakpoints: four columns at desktop, two at the existing intermediate breakpoint, one at 390/320 pixels. No animation or transition in either motion preference.
2. Reveal it only when that opted-in Space document's `#loading` is nonempty. For `#content` containing this skeleton, hide its **other direct children** from paint, hit-testing, sequential focus and AX in the same state. Keep `#content` itself rendered and busy, containing the visible decorative shapes; keep the existing `#loading` status outside that busy region. Do not key the visual off `aria-busy` alone: Home polling also sets that attribute. Do not overlay still-focusable old request content with an opaque drawing.
3. Keep `#loading.textContent` and its current `role="status"`/polite announcement contract unchanged. Initial/replacement `pageshow` clearing the existing text also hides the skeleton and returns normal content. Do not replace `#loading` with nested markup that its current `textContent` assignments would destroy.
4. The initiating source-nav link remains visibly focused and usable during the hold. If a qualifying `data-read` link originates inside the opted-in Space's content, determine whether the focused link will be hidden **before** toggling the presentation, then move focus to the existing visible `main#main[tabindex="-1"]` without scrolling before leaving the common click handler. Restrict that handoff to this visible opted-in Space presentation; never focus into a cloaked Home/reply form. No focus trap, fake dialog, focusable placeholder or new loading action. Preserve the existing modified-click/other-target/default-prevented guards and download behavior.
5. Preserve `depart()`, `cloak()`, command retirement, native navigation, persisted-history reload and current error/retry owners. The opted-in Space's source shell remains visible until its real `pagehide`, where its existing protected cloak still applies; do not change that lifecycle. Source navigation and browser Back/Reload remain exits; do not time out the skeleton into an invented success, empty state or replay. An aborted navigation must not uncloak a disposed protected shell.
6. Keep the Home envelope unchanged: its projection validator requires four `main` child nodes and four ready `#content` children. Do not add the skeleton to Home, relax the grammar, change terminal-record checks, or create alternate denial bytes. The shared renderer's existing CSP hashing/fixed-denial derivation must remain authoritative; no inline handlers, new CSP exception or network asset.

The loading surface discloses no pending-target body, identities, titles, counts or rights. Any retained space names belong to the **already admitted source navigation**. The placeholder quantity is a fixed visual vocabulary, never an asserted board total. The default hidden state is important: with JavaScript off, the server's real empty/ready/error document and native links still work; no permanent loading screen appears.

## 4. Required browser evidence, not another diagnostic

Extend the existing ordinary `desk-read` leaf; do not introduce `design.spec.ts`, revive N3/D24, copy a held diagnostic, or create synthetic application routes. Ordinary B3 authorizes only the mounted Space-source observations and existing named lifecycle leaves here, not N3/LC.files execution or recreation of their held Home tests. Reuse the real signed-cookie `deskLoopback` listener and `pauseRead(channel, select)`; its gate is in the selected `poll` acquisition, not authentication. Match `method === 'GET'`, the exact destination path and `kind === 'navigation'`. Observe `entered`, then release only after the held evidence is captured; always release and join the pending navigation in `finally`.

Use a native-clock context for the added held observations. Existing paused-clock assertions may remain for their existing accounting, but a fake clock, sleep/minimum-display timer or substituted HTML cannot produce the B3 witness. Keep the exact request-history assertions and update them for the added real journeys, rather than deleting or weakening them.

**Original-renderer observation:** before activation, retain the source execution context/document identity through CDP. While the server barrier is entered, read that same context using CDP; a new Playwright evaluation may wait for the replacement document. Record source URL and `performance.timeOrigin`, loading text, busy state, ancestor hidden/inert/computed styles, geometry, focus and `elementFromPoint` results. Use native `Page.captureScreenshot` and `Accessibility.getFullAXTree` for the displayed main frame. Read-only instrumentation is allowed; no injected styles/controls, state setters, synthetic lifecycle events or screenshots of a reconstructed page. DOM presence or a console sample alone cannot pass.

| Witness | Required visible/behavioral result |
| --- | --- |
| Ordinary source → populated Home, keyboard Enter; 1440×900 | Original source identity persists during the real held GET. The status and inbox-shaped group plus four columns are visibly painted. Source request bodies/counts are not visible, hit-testable or in AX. The source nav's focus ring is visible; shapes are not controls. After release: real 200 Home, authorized counts/progress, no skeleton and no stuck busy state. |
| Ordinary empty space → genuinely empty Home | Same static loading geometry before release, not an early “还没有请求” or count 0 inferred from the target. After the real 200: actual empty-board copy; empty inbox remains a distinct fact. Capture both states. |
| Opted-in ordinary Space → detail content-link navigation | Activate a real detail/read link from that Space through the keyboard. During the hold, focus is on visible main rather than a hidden source link; Tab/Shift-Tab cannot enter hidden old content or placeholders. Release to the actual authorized detail, whose renderer does not opt in as a source. No new POST. |
| 390×844 and 320×844, reduced and normal motion | All four column groups remain present, stack without horizontal overflow, and have visible nonzero geometry; scrolling to lower groups does not expose old content. Hit-test visible shape centers and old-control locations; AX has one truthful status, busy content and no skeleton labels/controls. Computed animation/transition is absent. Inspect actual captures, not only dimension assertions. |
| Error/denial and Back | Release a selected read to the actual stale/unavailable/throttled or denied response; no skeleton participation on the committed error/denial and no target empty/ready claim. Existing manual/qualified safe-read recovery is unchanged. Exercise real Back/Forward with the existing trusted-persisted Space, Home and reply leaves; require fresh admission and unchanged hidden/inert controls. A fresh history load is not the native persisted case. A native browser transport-error page is not Desk's S1/S2 HTML. |
| Home outgoing negative control | Keep the current Home → shared-space event assertion, and distinguish its hidden/inert owner from the new visible ordinary-source witness. Do not count its announcement string as a screenshot/AX pass. |
| Fresh tab, no prior document — contract/disposition only | No Desk DOM, skeleton or target facts exist before the atomic first Home response commits. Retain the cold-start limit and real ready/empty/error statuses; this is not positive B3 evidence or an instruction to add or rerun held Home tests in this cut. Any future cold visual parity needs a separately reviewed publication contract. |
| JavaScript disabled | Native ordinary source links reach actual authorized ready/empty and error pages. Skeleton stays hidden. No new client permission, request, timer or fake successful state is required to read. |

Capture source, held, empty, ready and error states in a private artifact directory with Chrome version, viewport, motion preference, source/destination, response status and barrier identity. Inspect held screenshots against the **actual Main loading branch**, including both inbox group and four columns. Keep DOM/AX/hit-test evidence with the screenshots; never call a saved but uninspected image visual proof. Neither original-source visibility nor these local fixtures establish instantaneous remote revocation or hosted authority.

## 5. B5.empty-example: shipped separate tiny test-only leaf

The [independent review](board-desk-loading-plan-review.md) records the LC1 B5/B-5.a evidence as already checked in. **`LC1 W.compose: genuinely empty Home creates in its one writable space`** in [compose.spec.ts](../../tests/e2e/compose.spec.ts) is the shipped leaf, not a second implementation item. This is B-5.a / canvas **B2**, not canvas B5's empty-inbox claim. No example feature, wizard, new command API or runtime change is needed.

Before that change, the leaf observed real empty Home, then `fillCreate()` replaced the draft with unrelated `'🙂'.repeat(5000)`. The other LC1/LC10 journey is filtered Home; B7 selects an example and resets it. Neither substitutes for the shipped empty-board example → persisted edited-text chain.

Retain the shipped joined sequence in that existing leaf as its contract:

1. Use its existing `commands: 'local-text', create: true` fixture and empty principal. Independently list the target channel's actual tasks before interaction and establish none. On the real unfiltered empty Home, retain the assertion that no prerequisite is offered and that only its actual writable space is selectable.
2. Press the native example button `导出 CSV 时中文乱码`. Verify exact seeded field value, focus in the real `#draft`, and the correct UTF-16 counter. Before submission, assert **no prepare/send/reconcile POST**, no command write and unchanged independent Board task enumeration. Selecting the target and editing must also produce no transport/effect.
3. Keep the example as the beginning of the eventual submitted text. Append a newline and an actual edit such as `补充：` through the field, then pad with astral characters and, if needed, one BMP character to exactly **10,000 UTF-16 code units**. For the expected prefix, use its JavaScript `.length`; fill the remaining even units with `🙂` and the final odd unit with `x`. Assert the final value equals that expected string, `.length === 10000`, the counter is `10000 / 10000 个文本单位`, and submission is enabled. Do not call `fillCreate()` to replace/reset the example, use `form.reset()`, or set `.value` by page script. Native field editing/paste can reuse the existing helper. This retains the leaf's boundary and avoids confusing code points with units.
4. Select the actual empty space through the real select and activate `创建请求` **once**. One logical submission normally uses one `prepare` POST and one `send` POST; do not incorrectly require one HTTP request. Assert that exact phase sequence, its one issued submission ID and canonical create path; no reconcile/resend/second submit on the successful path.
5. Independently read `f.sdk.posted(submissionId)` and the actual SDK thread root. Require matching root ID, `re === null`, exact edited text including whitespace/astral suffix, exact canonical channel, `noSync === true`, and empty prerequisites. Compare the confirmation link to `createPaths.empty + '/' + rootId`; follow it by its real link and compare the ordinary detail requirement to the same text/root/space. Enumerate target tasks again: exactly that one root and no other newly created task. Traverse pagination using `cursor` as `after` to an empty page when necessary; use the existing SDK instance/independent read handle, not another `board({ backend })` binding. Retain `writeCalls === ['createTask']` and zero page errors.

Do not add clipboard/file ingress, lost-ACK orchestration, A8's headed/CLI journey or a second example scenario. The existing B7 leaf keeps 10,001 rejection/recovery coverage. The shipped leaf supplies the joined consumer-visible chain: genuine empty board → real example → actual editing → one persisted exact request.

## 6. Focused implementation verification and delivery boundary

These are **future commands**, after the implementer's last edit, not results from this design task. [package.json](../../package.json) defines `build:core`, `typecheck`, `lint`, `test:e2e:read` and `test:e2e:filters`; it has no aggregate `test:e2e` or `W.design` script. Tests run from compiled `dist/tests/...` using Node's runner, not Playwright's CLI.

Named focused selectors, derived from the actual tracked source titles:

| File / selector | Reason |
| --- | --- |
| `request-routes.test.js`: `^renders only exact-space authorized tasks, counts, notes and observed facts before serialization$` | Same renderer's real authorized Home/space/detail/empty HTML. |
| `request-routes.test.js`: `^denies missing, denied, wrong-space and revoked reads without observable protected metadata$` | Shared denial serialization and original-cookie boundary. |
| `request-routes.test.js`: `^does not serialize a prior snapshot, phantom empty/counts or raw provider errors on an uncertain read$` | Error versus empty and no fabricated protected facts. |
| `desk-read.spec.js`: `^renders authorized Home, space and detail on desktop and narrow Chromium; rechecks original cookie$` | Existing leaf extended with the ordinary B3 witnesses above; `npm run test:e2e:read` selects this file. |
| `filters.spec.js`: `^EV02\.local W\.filters: real intersections, independent state, board/list parity, mutations and sticky history$` and `^EV02\.local W\.filters: native persisted Home is cloaked through fresh held reauthorization in both modes$` | Native Home navigation and strict projection/history callers; these are the two leaves of `npm run test:e2e:filters`. |
| `space-history.spec.js`: `^W\.space-history: native history conceals the ordinary Space until a fresh GET$` | Existing trusted-persisted lifecycle of the actual changed source; preserve its `pagehide` cloak and fresh admission. |
| `request.spec.js`: `^C\.detail W\.request: actual historical progress and current canceled reason$` and `^D20 W\.request: reply-only detail remains cloaked through trusted persisted Back and Forward \(D31 fresh tab\)$` | Ordinary detail output and command-enabled protected history must retain their different lifecycle. |
| `errors.spec.js`: `^D31 S1\.read-retry E6 W\.errors: one native GET, fresh exact Board facts and current session$` | Actual committed ordinary error/retry HTML; do not reopen S1 implementation. |
| `compose.spec.js`: `^LC1 W\.compose: genuinely empty Home creates in its one writable space$`, `^B7 W\.compose: native text limit and original attempt$`, `^LC7 W\.compose: native Back and Forward keep the old real form cloaked through held reauthorization$` | Existing shipped example/10k evidence plus boundary and shared lifecycle callers; regression only, not another B5 implementation. Do not run the whole compose file or A8 for this cut. |

Run from the designated checkout, with the approved installed Chrome absolute path and a private artifact directory already chosen. Use a fresh build from the candidate; no stale `dist` substitution, package/browser download or broader aggregate gate. The following serial invocation covers the named output/callers without running unrelated test leaves:

```bash
free -m
~/.omp/bin/heavy-gate --status
: "${DESK_READ_BROWSER:?approved absolute installed Chrome required}"
: "${DESK_READ_ARTIFACTS:?private capture directory required}"
~/.omp/bin/heavy-gate -n 1 -m 6G -- bash --noprofile --norc -c '
set -euo pipefail
npm run build:core
node --test --test-concurrency=1 \
  --test-name-pattern="^(renders only exact-space authorized tasks, counts, notes and observed facts before serialization|denies missing, denied, wrong-space and revoked reads without observable protected metadata|does not serialize a prior snapshot, phantom empty/counts or raw provider errors on an uncertain read)$" \
  dist/tests/contract/request-routes.test.js
npm run test:e2e:read
npm run test:e2e:filters
node --test --test-concurrency=1 \
  --test-name-pattern="^W\\.space-history: native history conceals the ordinary Space until a fresh GET$" \
  dist/tests/e2e/space-history.spec.js
node --test --test-concurrency=1 \
  --test-name-pattern="^(C\\.detail W\\.request: actual historical progress and current canceled reason|D20 W\\.request: reply-only detail remains cloaked through trusted persisted Back and Forward \\(D31 fresh tab\\))$" \
  dist/tests/e2e/request.spec.js
node --test --test-concurrency=1 \
  --test-name-pattern="^D31 S1\\.read-retry E6 W\\.errors: one native GET, fresh exact Board facts and current session$" \
  dist/tests/e2e/errors.spec.js
node --test --test-concurrency=1 \
  --test-name-pattern="^(LC1 W\\.compose: genuinely empty Home creates in its one writable space|B7 W\\.compose: native text limit and original attempt|LC7 W\\.compose: native Back and Forward keep the old real form cloaked through held reauthorization)$" \
  dist/tests/e2e/compose.spec.js
'
```

Submit the finite gated Bash invocation with `async:true, timeout:0`; never wrap the gate in `timeout`. Require at least 4,500 MiB available and an available shared slot; stop if isolation is unavailable. One serial browser under that one slot, machine-wide width at most two; close every context/browser in `finally`, release held reads and join fixture work. Only loopback listeners; no deployment, external state or credentials. Native `browser.open`, if later used, must attach app-first to an explicitly already-gated CDP browser or an existing user-owned relay, never launch implicitly. No subdelegation for this plan.

Check TAP for the named nonzero passes and no selected failure/skip/cancellation; report excluded leaves as excluded, not green. Include the actual HTML, visible/hit-test/AX/screenshot observations and their limits. D24/N3 and LC.files remain untouched: ordinary B3 is not authorization to run them or recreate their held Home tests. B5 remains shipped; no hosted, realtime SLA, full INV.design, aggregate V1 or rollout credit follows from this bounded mounted-Space observation and the retained B5 evidence.
