# Board Desk — narrow read correction plan

**Static design only.** Correct the two confirmed presentation defects; repair the diagnostic's geometry and held-document oracles without converting missing evidence into a pass. No implementation, browser result or acceptance registration is supplied by this document.

## 1. Authorized cut and source identity

- Implement and verify in a separate checkout based on committed **`2dcc7ba056`**. Do not transfer the integration checkout's working tree wholesale.
- Source inspected: committed `src/server/desk-html.ts`, its `src/server/desk-routes.ts::send` caller, selected committed route/browser tests and the existing fixture/launcher in `/root/.t3/worktrees/easy-board/t3-8277fbc4-b56a066cd279f404`. The uncommitted **`tests/e2e/design.spec.ts`** there is the reviewed narrow diagnostic, not LC.files. Preserve that original diagnostic and its red artifacts; derive a separately identified corrected test from that file alone.
- Controlling observations: [narrow-read evidence review](board-desk-narrow-read-evidence-review.md), [evidence plan](board-desk-narrow-read-evidence-plan.md), [independent evidence-plan review](board-desk-narrow-read-evidence-plan-review.md) and the full [independent fix-plan review](board-desk-narrow-read-fix-plan-review.md). Their earlier checkpoint identities and diagnostic verdicts remain historical facts, not passes at the new base.
- **Future writable implementation paths: `src/server/desk-html.ts` and `tests/e2e/design.spec.ts` only.** Existing caller tests and `tests/support/desk-loopback.ts` remain unchanged. No package script, helper module, dependency or fixture endpoint is needed. This drafting assignment writes only this document in main.
- **LC.files is frozen:** do not inspect its interrupted changes, migrate them, compile them into this execution checkout, execute its cases or modify them. No attachment/download exercise is included in this correction.
- No Back/Forward, persisted restoration, revocation, audience/session withdrawal, security reproduction, command submission, provider operation, ledger update or commit. Preserve those protections statically; do not run a broader test merely because it also contains a useful read assertion.

## 2. Findings to fix, and findings not established

| Observation | Causal conclusion | Required correction |
| --- | --- | --- |
| Native Tab reaches the completed card at both widths, but its bottom outline stroke is missing. The 3 px outline plus 3 px offset extends almost 6 px beyond the viewport even when the control box fits. The 320 px note summary has the same problem before and immediately after opening. | Real keyboard focus-indicator clipping, not a failed activation or horizontal-overflow finding. | Keep a clearly painted ring inside these controls; measure it at the native focus/open instant, before any later scroll. |
| At 320 px the touch summary's box ends at `844.359375` in an 844 px viewport. Its label/marker, taps, native expansion and selection succeeded. | The strict box-containment assertion failed; actionable touch clipping was not demonstrated. | Classify subpixel edge containment separately from label, hit-area and focus-ring loss. Do not rewrite the original red verdict. |
| The trusted inbox click leaves `正在读取…` and `#content[aria-busy=true]`, then `depart() → disposeHome() → cloak()` hides and inerts their ancestor. | The post-handler notice is actually invisible. Keeping text or busy in the DOM does not fix it. | Expose only a constant navigation notice outside the cloaked Home; keep the entire protected surface cloaked. |
| The exact 200 detail response was held before headers, but the subsequent old-context `Runtime.callFunctionOn` timed out. AX sampling was never reached. | Held DOM and AX are missing observations, not measured held-state AX failure. The later 200 arrival is a different observation. | Obtain bounded, post-barrier, original-document DOM and AX evidence independently; otherwise keep N3 unmet. |

## 3. Small production change

### 3.1 Focus: inset only the affected read-control rings

In `src/server/desk-html.ts::css`, retain the global `3px solid #1d4ed8` focus indicator. For **`.card a[data-read]` and `.detail-grid details > summary`**:

- Add stable `4px 6px` padding, not focus-only padding, so the label and native summary marker have clearance from an inset ring without a focus-time layout jump. Retain the existing 44 px minimum height, wrapping and native link/disclosure semantics.
- Set their `:focus-visible` outline offset to **`-4px`**. A 3 px stroke then has its outer edge 1 px inside the border box. This addresses the observed edge crop without requiring the browser to scroll extra space for an external outline.
- Do not remove, thin, make transparent or obscure the focus indicator. Do not alter the skip link, main landmark, navigation links, error controls, other summaries or command controls. No focus/scroll event handler, forced focus, keyboard interception or viewport-specific pixel correction.

The new padding and inset ring must pass actual label/marker and all-four-side paint checks. CSS values alone are not proof. If the ring obscures text or remains clipped, fix the scoped presentation rather than weakening N1. The main landmark may be taller than the viewport: native skip-to-main focus is not a demand to fit the entire landmark on screen.

### 3.2 Pending: a constant Home-departure notice, not an exposed shell

Keep **`#loading` in its current main-child position**. Do not move it or relax `homeScript::projection` to accommodate a new main structure. That validator currently requires the exact four children `#loading`, `#home-status`, `#content`, `#home-trial`, unique ownership and the existing command/trial grammar.

Emit exactly one empty **`#navigation-status[role=status][aria-live=polite]`** as a direct body sibling **outside `#home-surface`, on Home-envelope documents only**, before the shared script looks it up. This is a deliberately separate, data-free departure notice; the existing in-shell status remains the ordinary non-Home navigation status and retains its existing consumers.

- The new region contains only the literal `正在读取…` when populated. No title, space name, URL, count, draft, grant, context, command receipt, projected HTML or interactive child may enter it. Do not copy `#loading.innerHTML` or any protected node into it.
- Use the existing notice colors/padding and an empty clipped presentation. When populated, position it fixed near the top of the viewport, with 16 px inline gutters, a bounded 520 px maximum width and no animation. It must remain visible when Home was scrolled down before departure. It must not create horizontal overflow or cover an active control: the old Home is already hidden/inert.
- In the existing `depart()`, **first call both existing disposers unchanged**. Only after they return, publish if the captured `home` is still connected as a direct child of the current `document.body`, hidden and inert: **`home !== null && home.isConnected && home.parentElement === document.body && home.hidden && home.inert`**. Hidden/inert flags on a detached former Home are insufficient. Publication remains exclusive to the existing accepted `depart()` callers; their accepted-link and filter handlers still set the existing loading text and busy attribute and invoke `depart()` in their current order.
- Do not announce from `cloak()`, background `refresh()`, `failed()` or a direct disposer call. Those paths are not evidence that a user navigation is pending. In particular, ordinary background recovery or withdrawal must not become a spurious navigation announcement.
- Clear the new region on real `pagehide` and at the start of the existing `pageshow` handler, **before** its persisted branch can return. Keep the persisted branch's cloak/reload behavior unchanged; do not synthesize those events or probe history. A fresh Home has an empty sibling; an ordinary detail destination omits it. Existing loading/busy settlement remains unchanged.
- Do not focus the notice. Blurring focus inside the departing shell remains correct; an unfocused live status outside it is the intended held state. Do not put the notice under `aria-busy`, which could delay its exposure.

There is at most one **nonempty, exposed navigation status**: on departing initialized Home the old `#loading` is cloaked and the new region is exposed; on ordinary non-Home reads the existing `#loading` behaves as before. This small extra node avoids changing the authority-bearing projection/adoption boundary. It is not a second read controller.

### 3.3 Invariants that must not change

- `cloak()` still blurs only focus contained in the protected surface and sets that whole surface hidden and inert. All navigation, skip links, cards, titles, detail fields and forms remain inside their current protection boundaries.
- `disposeHome()` remains idempotent; it cloaks, marks disposed, clears the timer, aborts its owned attempt and removes the online listener. `current(attempt)`, deadline handling and late-settlement suppression remain unchanged. `disposeCommand()` and command withdrawal/clear logic remain unchanged.
- Same-tab/unmodified/default-not-prevented link guards, filter canonicalization and the create-receipt URL capture before retirement remain unchanged. The new notice is not an authorization or navigation decision.
- No new reveal path: do not write `hidden=false` or `inert=false` to recover the old Home for N3. Existing admitted fresh-render/application paths remain the only reveal paths.
- Home terminal record, CSP derivation, exact denial digest generation, route authorization and response status/header rules remain intact. Do not pin old CSS/script hashes or add CSP exceptions. The body sibling does not change the protected surface's two children or main's four children; do not adopt the sibling from a fetched projection.
- The existing exact-denial replacement remains unchanged. Its old Home-only status sibling is empty on that background path, has no protected content, and cannot reveal or authorize anything. Replacement detaches the captured Home: a later delegated click on the replacement's `回到首页` link must not publish into that surviving sibling. The connected/direct-body-child guard excludes it. This is a static guard correction, not permission for a denial, withdrawal or history experiment.

## 4. Correct the diagnostic without weakening its question

Retain one browser, default non-persisted launcher, fresh default fixtures/contexts and serial cases at **390×844 and 320×844**. Keep the same reader identity, locale and reduced-motion configuration. Use real Tab/Shift+Tab/Enter/Space, emulated taps and native pointer selection. No forced focus, programmatic disclosure, selection mutation, injected product notice, request fulfillment/abort or synthetic lifecycle events in N1–N4.

### Geometry has three independent outcomes

1. **Control geometry:** retain exact floating-point rectangles and the actual 44 px minimum target height. Record the actual `devicePixelRatio`; for a non-keyboard control, allow at most `min(0.5, 1 / devicePixelRatio)` CSS px of viewport-edge intrusion **only as recorded fractional containment**. It is not permission to clip a label, marker or meaningful hit area. Require a visible usable target, complete label/marker, correct native activation and no clipping ancestor; retain viewport screenshots. Larger loss fails even if a tap happens to work.
2. **Keyboard paint:** require native focus and `:focus-visible`, computed stroke/color/offset and the complete painted indicator inside the viewport and relevant clipping boundaries. Compute signed outer extent as `outlineWidth + outlineOffset`: negative offsets are real insets, not `outlineWidth + max(0, outlineOffset)`. Do not apply the touch tolerance to missing ring strokes or round away the original 6 px loss. Inspect the visible label/marker separately from the ring.
3. **Page/content:** retain horizontal-overflow, text wrapping, clipping-ancestor and reduced-motion checks on the actually used surface. Vertical scrolling is allowed. A later scroll or full-page screenshot cannot retroactively pass an earlier focus state.

Take the summary screenshot and geometry **immediately after Space/tap and before scrolling the note**. Keep that evidence separate from the later revealed-note frame. This fixes the original mismatch between pre-scroll geometry and post-scroll screenshots.

### N1–N4 causal assertions

| Case, both widths | Assertions that must survive the correction |
| --- | --- |
| **N1 — keyboard read journey** | Real 200 Home, native skip to `main`, Tab to the exact `等你处理` inbox link, not its board duplicate; capture its full ring at native focus before Enter. Enter produces the matching main-frame GET and a new 200 waiting-detail document with the real title/reason, requirement/work record and request background. Repeat native skip on waiting detail. Native main-nav `首页` returns to a new Home; repeat native skip there too. Each skip must focus `main`, not fit the entire landmark in the viewport. Tab to the actual completed board card; capture its full ring before Enter. Require the actual result above history in layout and AX. Native summary starts collapsed, opens with Space and closes with Enter; record DOM/AX expanded state and immediate focused paint before opening, immediately after Space and on Enter reclose. No later note scroll substitutes for those frames; no invented heading autofocus or approval capability. |
| **N2 — touch and real reveal** | Separate touch-enabled journey through the same actual links. Classify fractional summary containment separately from clipping. Native tap changes the real `details.open` and AX expanded state, and **reveals the fixture's note**: rendered text with nonzero geometry, no hidden/inert ancestor, and exposed note text in the disclosure subtree. Scroll the revealed text into view without opening or replacing it in script; verify its readable bounds and screenshot. Native mouse double-click/drag produces a nonempty selection with both endpoints inside that note. Tap closes it; the note is no longer rendered/AX-exposed. This is emulated touch activation plus native browser mouse selection, not phone long-press evidence. |
| **N3 — pending and settled are separate** | Arm the exact `holdPage(r => r.method === 'GET' && r.kind === 'navigation' && r.path === f.urls.blocked, 'headers')` and matching main-frame action/response observation before native Enter. Start input without awaiting navigation-dependent completion before inspecting `entered`. Require the hold's request identity and rendered `wire.status === 200`. Obtain the post-handler observation and the independent original-document held DOM, focus, AX and viewport observations below. While held, the whole Home stays hidden/inert and contains no focus; only the constant external notice is visible/exposed. Release the original response, then require a new 200 detail document, real readable waiting context and cleared navigation loading/busy state. Neither arrival nor hidden text/busy passes the pending assertion. |
| **N4 — ordinary fault and manual recovery** | Fresh unavailable and throttled cases, with exact distinct 503/429 title/explanation, exposed alert, real skip/retry/Home links and intact focused paint. Focus the inbox target before injection, arm the exact response waiter, inject and Enter promptly. Disqualify any already in-flight or competing Home read throughout the fault/activation window using passive fixture/browser traces; do not suppress traffic. Keep the same cookie/policy. Clear the fault; for 429 use the existing 1,050 ms test scheduling wait for the real one-second fallback hold, explicitly not app auto-retry. No spontaneous same-path navigation before Enter on retry; exactly one fresh same-path GET then returns 200, removes the alert and exposes the original context. Reset faults in `finally`. |

### N3: bounded original-document DOM, focus, AX and paint

The known failed `Runtime.callFunctionOn` is not the proposed held sampler. Do not repeat it with a larger timeout and call that a fix.

1. **Before navigation input**, attach the page CDP session; record the original main frame/loader, execution context, document-root frontend/backend node identities, notice/shell backend identities and `performance.timeOrigin`. Record previously exposed shell witnesses in AX: the inbox link, completed card and protected body text. Track main-frame commits across the entire held sampling interval.
2. After native focus reaches the actual activating inbox link, mode link or filter select, **positively calibrate** `DOM.querySelector` for `:focus` on that recorded document root; resolve its backend identity and require the actual focused control. Install only a read-only trusted-action observer after the corresponding product handler. For links this observes the accepted click; for the filter it observes **`change` after the filter change handler**, not an inbox click. Its binding payload records post-handler text, role/live, busy, shell state, focus, visibility and the original time origin, from the recorded original execution context. Label this **post-handler, not held**; it cannot supply the later focus assertion.
3. Pre-arm the exact main-frame action/request/response observation and fixture headers hold, then start native input without awaiting its navigation-dependent completion. Await `entered` and verify its `{request, wire}`, exact GET/navigation target and `wire.status === 200`. That acknowledgement concerns publication of an already-rendered response, not a paused SDK acquisition or eventual trace status.
4. **Only after `entered`, while unreleased**, issue independent protocol requests under **one 4,000 ms total held-observation deadline**: `DOMSnapshot.captureSnapshot` with relevant computed styles/rectangles; the calibrated DOM focus query; `Accessibility.getFullAXTree`; and viewport capture such as `Page.captureScreenshot` with `captureBeyondViewport: false`. Request original-root/frame/loader verification and CSS viewport/scroll metrics through `DOM.getDocument`, `Page.getFrameTree` and `Page.getLayoutMetrics` within that same budget, bracketing the sample window. Do not serialize independent requests behind a stalled one. No Playwright readiness/evaluation/locator preflight that can silently wait for the destination, and no `Runtime.callFunctionOn` prerequisite. Bind every usable sample to the captured original root/backend identities and still-current frame/loader; reject changed identities, any destination commit during sampling, replies after the deadline or replies after release. An unavailable identity check makes the affected observation missing, not an assumed old-document result.
5. **Held DOM and paint:** require the original document's `#home-surface[hidden][inert]`, existing `#content[aria-busy=true]`, and the external `#navigation-status` containing only `正在读取…`, with `role=status`, `aria-live=polite` and no hidden/inert/clipping ancestor. Pair snapshot box/styles with the actual held viewport image and returned CSS viewport/scroll metrics to establish the nonempty in-viewport painted notice; a DOM rectangle alone is not paint. The original in-shell `#loading` remains hidden, not rescued. A post-release screenshot cannot fill a missing held image.
6. **Held focus:** repeat the positively calibrated `DOM.querySelector` for `:focus` on the verified original document root after the barrier, within the same deadline. Resolve any match to its backend node and ancestry in that original document; require it outside the protected shell. A successful zero-match reply on the verified root is an observed absence of a focused element; a missing reply, failed calibration, stale root or unresolved containment is **missing focus evidence**, not that absence. Do not infer held focus from hidden/inert attributes, the DOM snapshot, earlier click/change-time focus or settled destination focus.
7. **Held AX:** identify the external notice's backend node as a non-ignored `status`; follow its AX children for the exact exposed `正在读取…` text rather than requiring that text in the status node's accessible name. The previously exposed inbox/card/protected-text witnesses must be absent or ignored in that same tree, with no exposed protected content through the cloaked shell. An absent or ignored shell subtree is expected; the external notice must not contain a copied subtree.
8. Collect DOM, focus, AX, viewport and identity outcomes independently even when one call stalls. **Release first in `finally`**, then bound and join the native action, matching response and outstanding CDP work, settling or detaching the latter and closing its session. Observe the actual new document separately; aggregate failures only after cleanup and the bounded arrival observations. Any unobservable required hold sample remains named missing evidence and fails N3, even when arrival succeeds. No expected failure, skip, `todo`, longer former Runtime timeout or eventual-success substitute.

The protocol DOM/focus/AX/viewport approach is a proposed instrument, not a claimed working workaround. The existing disposed tests' independent held-navigation relay is source precedent only; it does not establish these methods' availability and its rejection latch is not imported. If the proposed instrument cannot demonstrate the held state, retain that explicit limit and do not register a green gate.

## 5. Direct callers and focused regressions

The renderer's `document()` feeds `desk-routes.ts::send`; shared JS also receives Home filter/mode navigation and ordinary detail/error reads. Check those consumers, not just CSS or HTML source strings.

| Coverage | Exact path and gate | Boundary |
| --- | --- | --- |
| Actual inbox/detail/result/disclosure/error consumers | `tests/e2e/design.spec.ts`, N1–N4 above | Default authorized read fixture, both widths; no files or commands. |
| Other Home callers of `depart()` | Add serial children **`N3 caller: Home mode departure`** and **`N3 caller: Home filter departure`** in the same `design.spec.ts`, at 390×844. Use native keyboard activation of `列表` → `/?view=list` and the state select → `/?state=completed`, each from a fresh ready Home. Hold each exact navigation's headers and apply the same bounded original-document DOM/focus/AX/paint oracle. The filter's post-handler observer runs after its real `change` handler; require the old select restored to its default and the new Home showing the requested filter, with the inbox still independent. Mode arrival must have the new mode selected. Both require a real fresh Home, cleared pending state and an empty new notice, not merely a 200 at the target URL. | Same reader, no history traversal, source rewrite, command mode or extra fixture hook. A query change is a real navigation, not direct `goto` setup credited as interaction. |
| Disposed Home cannot wake on late native settlement | Existing `tests/e2e/errors.spec.ts`, unchanged: **`[EV06.replay] E1.deadline-before.headers-disposed W.errors: matching rejection delivery cannot wake disposed old realm`** and **`[EV06.replay] E1.deadline-before.body-disposed W.errors: matching rejection delivery cannot wake disposed old realm`**. Use only the fail-closed parent/descendant selection in §6. | These cases use the real same-identity reload link, a held destination and the existing native-promise delivery instrument. They assert cloak/blur, no old scheduler wake/arm, one owned dispatch and fresh-document recovery. They do not traverse history, revoke access or exercise files. Their established test clocks/instrumentation are not imported into N1–N4. |
| Server framing and connect-src caller | Existing `tests/contract/request-routes.test.ts`: **`[EV06.replay] E0 / E1.wire K.routes: complete authorized bootstrap versus a clean EOF and generic outer failure`**, unchanged. | Checks actual emitted Home/error responses, canonical URL/context, terminal suffix, complete-vs-cut body and generic outer-failure wire; helpers check Home `connect-src 'self'` versus no connect permission on non-Home responses. This is not full CSP correctness or authorization acceptance. No download or revocation case is selected. |

Keep existing script guards, projection shape, protected wrappers and command disposal code unchanged. Static inspection covers their unchanged boundaries; the selected regression cases do not confer new command, restoration or revocation acceptance.

Do **not** run the full `desk-read.spec.ts`: its single test also performs a byte download and revocation. Do **not** select all of `realtime.spec.ts` or its R5 test: R5 includes Back/Forward. Do not select `filters.spec.ts`, all of `errors.spec.ts`, its E6.non-Home case (which downloads files), all route contracts, or any LC.files case. Do not cut prohibited steps out of those established tests and retain their old gate names. The new small caller cases above exercise the authorized behavior under their own names.

## 6. Exact future gates and resource wrapper

Run only after the final implementation/test edit in the separate clean-base checkout. The manifest defines `build:core`; it compiles the new test. No `test:e2e:design` script exists. These commands are proposals and were **not executed** for this draft.

Use explicit installed **Google Chrome Stable**, never managed Chromium, another channel, an installation or an un-gated fallback. Keep one browser process at a time; each named file finishes and closes its browser before the next starts. Record actual Chrome/Node/npm versions, executable, compiled test identity, checkpoint/change identity and all selected leaf names/results.

### Errors gate: exact two-leaf allow-list

The only admitted errors parent is **`W.errors: serial Home recovery, elapsed deadlines and local presentation`**, solely to construct its dynamic subtests. The only admitted direct-child suffixes are the two **complete** `headers-disposed` and `body-disposed` names in §5. No prefix, other sibling or deeper descendant is allowed.

The [reviewed Node v24.22.3 runner](https://github.com/nodejs/node/blob/v24.22.3/lib/internal/test_runner/test.js#L174-L183) matches ancestors recursively and joins their names with a space. **Including the parent alone admits every sibling.** Pair the exact parent include with this fail-closed descendant skip expression, passed as one argument with literal regex backslashes:

```text
^W\.errors: serial Home recovery, elapsed deadlines and local presentation (?!\[EV06\.replay\] E1\.deadline-before\.(?:headers|body)-disposed W\.errors: matching rejection delivery cannot wake disposed old realm$).+$
```

The parent itself has no descendant suffix, so is not skipped. Only the two complete child names evade the skip; every other descendant, including the out-of-scope `E4 / E5` cookie case, is excluded **before its body runs**. Post-run leaf inspection cannot substitute for this exclusion.

Before any gate launch, establish that the installed Node is the reviewed **v24.22.3** and uses those selector semantics, through an identified unchanged release or static inspection of its runner. A version string alone is not the semantic check. If version, identity or semantics differ or cannot be established, stop: no broader discovery run, runtime installation or fallback. The command below repeats the version check; it does not discharge that precondition.

### Commands and independent result collection

Prerequisite/build/isolation failures stop execution. After successful prerequisites, collect each authorized gate's result even if an earlier gate fails; a failing design test must not suppress the disposed regressions. Each process must finish cleanup before the next starts.

```sh
set -eu
free -m
~/.omp/bin/heavy-gate --status
DESK_READ_ARTIFACTS="$(mktemp -d /tmp/desk-narrow-read-fix.XXXXXX)"
export DESK_READ_ARTIFACTS
printf 'Evidence directory: %s\n' "$DESK_READ_ARTIFACTS"
~/.omp/bin/heavy-gate -n 1 -m 6G -- bash -c '
  set -eu
  DESK_READ_BROWSER="$(command -v google-chrome-stable)"
  test -x "$DESK_READ_BROWSER"
  export DESK_READ_BROWSER
  "$DESK_READ_BROWSER" --version
  NODE_VERSION="$(node --version)"
  printf "Node: %s\n" "$NODE_VERSION"
  test "$NODE_VERSION" = "v24.22.3"
  npm --version
  npm run build:core
  route_status=0
  design_status=0
  errors_status=0
  node --test --test-concurrency=1 \
    --test-name-pattern="^\\[EV06\\.replay\\] E0 / E1\\.wire K\\.routes: complete authorized bootstrap versus a clean EOF and generic outer failure$" \
    dist/tests/contract/request-routes.test.js || route_status=$?
  node --test --test-concurrency=1 dist/tests/e2e/design.spec.js || design_status=$?
  node --test --test-concurrency=1 \
    --test-name-pattern="^W\\.errors: serial Home recovery, elapsed deadlines and local presentation$" \
    --test-skip-pattern="^W\\.errors: serial Home recovery, elapsed deadlines and local presentation (?!\\[EV06\\.replay\\] E1\\.deadline-before\\.(?:headers|body)-disposed W\\.errors: matching rejection delivery cannot wake disposed old realm$).+$" \
    dist/tests/e2e/errors.spec.js || errors_status=$?
  printf "Gate exit codes: route=%s design=%s errors=%s\n" "$route_status" "$design_status" "$errors_status"
  if [ "$route_status" -ne 0 ] || [ "$design_status" -ne 0 ] || [ "$errors_status" -ne 0 ]; then
    exit 1
  fi
'
```

Finite Bash call: **`async: true`, `timeout: 0`; no outer `timeout`**. Respect the machine-wide gate/isolation and memory checks; do not overlap another browser verification stage or change gate limits/directories to gain admission. Stop if the installed browser or isolation is unavailable.

Expected executed leaf identities: **12 design children** (10 original width/case combinations plus the two explicitly named Home callers), **exactly the two complete disposed-settlement leaves in §5**, and **one route contract**. In the inner shell's double-quoted patterns, each written `\\` becomes one literal regex backslash in a single Node argument. The errors parent include plus descendant skip is the allow-list; neither the parent match alone nor a disposed-name prefix is safe. Report all actual selected leaf names/results and each independent gate's exit status. Zero required leaves, a missing required leaf or an unexpected executed leaf is not a pass. Excluded existing tests may be reported as filtered by Node; none of the required design assertions may be skipped.

If a check fails, diagnose and correct within the writable cut, then rerun the affected focused check after the last edit. A renderer edit requires both its design behavior gate and these caller regressions again. Do not rerun the original diagnostic merely to confirm its already-reviewed failure, and do not widen to a suite or forbidden scenario to make the result look comprehensive.

All fixture holds are released, native navigation/response promises joined and faults reset in `finally`; contexts/CDP sessions/browser close in `finally`, retaining existing listener/backend teardown and `joinPages()`. No browser, listener, temporary observer or helper process is left running. Keep screenshots and redacted evidence, not cookies, JWTs, auth dumps or private body dumps.

## 7. Handback and ceiling

Hand back per width/case and caller: observed pass, observed failure or missing observation; exact focused command/results and independent gate exits; same-document barrier/root/frame/loader/backend identities; **post-handler versus bounded held DOM, focus, AX and viewport outcomes**, including positive focus calibration, missing samples and late replies; immediate focus/open versus later reveal screenshots; fractional geometry classifications; and separate destination/recovery results. The corrected test has a new identity; do not overwrite the reviewed diagnostic's result history.

Success would support only the exercised **partial `W.design` / EV17.read** read/context and local status/recovery portions under `INV.design`. It does not close full EV17.read without its registered `W.mobile` and remaining design coverage, the 66-state inventory, EV17.phone/full, M-1, approval/answer/deny, compose/drafts, automatic detail retry/countdown, provider SLA/backoff, hosted ACL, files, restoration/revocation or production acceptance. A visible navigation notice is not the complete B3 loading skeleton; DOM/AX inclusion is not a spoken screen-reader announcement or physical-phone verification.

**Static verification for this revision:** compared the plan against the full independent fix-plan review, including the exact parent/descendant allow-list and shell argument escaping, independent gate result collection, connected/direct-body-child publication guard, bounded original-document focus/DOM/AX/paint requirements, and all N1–N4/caller clarifications. Source-level observations remain those of the prior draft and independent review; this revision did not re-inspect executable sources. No executable check, browser, history/revocation probe, LC.files inspection/migration/rerun/edit, ledger change, commit or delegation was performed; no new acceptance evidence is claimed.
