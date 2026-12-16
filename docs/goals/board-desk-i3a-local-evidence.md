# Board Desk I3a — local read evidence

Scope: the D9 bounded cut at `f88efe8` with the shared-checkout I3a implementation, not a committed release. Selectors: EV10.routes, EV10.render, EV10.access, EV17.read. Visual sources: B1/Main (including B2/B3/B5 read states), D1/D4, C1, M1, S1. No product AC or hosted gate is claimed.

## Composition

- `src/server/desk-routes.ts` is the read-only Node HTTP handler. A provisioned local source owns the opaque Board revision for its exact SDK principal, tenant, installation and Board. The route consumes one immutable authority snapshot covering config, effective rights and optional display observations, and rejects an unrelated revision before any SDK call, even when the other source has the same channel and declared scope. Reconciler reuse is scoped to the authority snapshot and exact space. Display observations are not carried into another Board revision; a reply role must also match the observed space, root, message ID and version. The pinned local posting index breaks timeline timestamp ties.
- The opaque session cookie and current team, roster and exact space decision gate each new acquisition. After each acquisition, the last session-check continuation compares current authority and rechecks policy; the final continuation renders and sends synchronously, with no intervening promise turn. A revocation returns generic S1 without data, diagnostics or navigation, and does not cancel a shared acquisition. Missing/denied equivalence covers status, headers (excluding Date) and body, not timing.
- Only authoritative channel-level denial permits Home to omit a space. The final synchronous publication check covers both ready batches and authoritative omissions. A later exact-root refusal invalidates a held batch in that space even without feed movement; generic transient failures are not evidence of denial. A direct request with qualified same-space selection can establish absence without unrelated detail traversal. Known absence and exact-target refusal return S1; unknown selection returns S2. A refused detail or continuation still cannot turn incomplete Home traversal into empty or partial counts. The veto is process-local, not an atomic multi-space snapshot, distributed revocation, or detection of unobserved changes.
- The D11/F18 selection-only exit validates winning facts for every observed row, including adjacent channels, before offering absence to the closing-feed guard; only exact-space witnesses are eligible for admission. The route contract replays an adjacent SDK summary across genuine summary pages: identical heads qualify `missing`/S1 without detail; changing only the repeated head text yields typed `ambiguous`/S2, also without detail or a replacement absence.
- `tests/support/desk-loopback.ts` is the only listener: `127.0.0.1`, OS-assigned port, official in-memory `@vercel/board@0.57.0`, actual SDK tasks/replies/attachment objects, signed fixture ID tokens verified through `createAuth`, and an opaque HttpOnly/Secure cookie. Fault controls, fixture seeding/edit/deletion and policy revisions stay in process. No HTTP fixture login, write, approval or admin endpoint; no hosted request. The reader and reviewer use different Desk entitlements on the same Board-readable source.
- Manifest: `test:contract` selects all instantiated contract files; `test:e2e:read` runs one serial browser test. Playwright `1.65.1` is dev-only. Existing build scripts and framework dependencies unchanged.

## Executed checks

After the F28 code edit, lint, typecheck and build passed. The six compiled contract/presenter files passed 109/109 (0 failed, skipped or cancelled):

```sh
npm run lint
npm run typecheck
npm run build
node --test --test-reporter=spec dist/tests/contract/{request-routes,board,events,auth,access}.test.js dist/tests/unit/request-view.test.js
```

F28 preflight (`free -m` and `~/.omp/bin/heavy-gate --status`) showed 7287 MiB available and both slots free. No browser was launched for this correction.

Pre-F28 browser evidence: Linux x64, Node `24.22.3`, npm `12.2.2`, installed Chrome `156.0.8078.79`. The locked install added 121 packages. The browser command passed 1/1, with one Chrome and one test worker; the browser closed in `finally` and test cleanup closed the loopback listener and Board:

```sh
free -m
~/.omp/bin/heavy-gate --status
DESK_READ_BROWSER=/usr/bin/google-chrome-stable \
DESK_READ_ARTIFACTS=/tmp/board-desk-i3a-fix.oRBPqF \
~/.omp/bin/heavy-gate -n 1 -m 6G -- npm run test:e2e:read
```

The explicit executable avoided a browser download. Gate preflight showed 6866 MiB available and two free slots; exit showed 6697 MiB and two free slots. Screenshots include the entire scrollable page. Visually inspected `desktop-active.png` (requirement, plan, progress and reply in order), `desktop-detail.png` (settlement above history, notes closed), `phone-320-home.png` (stacked lanes), `phone-390-detail.png` (notes opened by touch), `phone-empty-inbox.png` (zero inbox items and one board card), and `phone-revoked.png` (generic S1).

| Selector | Local observation |
| --- | --- |
| EV10.routes | `request-routes.test.ts`: the protected task was Board-readable; member received 4 cards/1 inbox item and authorized reviewer 5/2. Canonical encoded slash opened the reviewer space and detail; noncanonical paths returned S1. Distinct same-channel Board registrations and wrong policy Board scope returned S1 with zero Board calls. Detail scope revocation and separate Home roster, session, and Board-rights-only barriers yielded the same status/headers/body as missing; Home made no later-space acquisition. |
| EV10.render | The contracts compare same-space known absence and exact-target refusal under the same fault: identical 404 status, headers except Date, and body. Failure of a task selection continuation returns S2. Home withheld counts and navigation after detail refusal, and three barriers rejected held Home responses after admitted deletion, recovery of a denied nonempty channel, or exact-root refusal with unchanged feed. Editing a reply invalidated its stale annotation; a new Board revision without metadata did not inherit prior display roles. The pre-F28 browser required both Board barrier entry and actual `正在读取…`/`aria-busy=true` before release, directly opened active C1 detail and asserted chronological text/roles, checked pinned settlement above history, and exercised stale same-route retry and the two distinct B5 states (nonempty board/empty inbox and empty board/draft only). |
| EV10.access | The authorized detail held an actual Board attachment; the contract asserted its exact link list and absence of attachment ID/name. Browser-observed requests matched exactly seven expected loopback page URLs, not an unrestricted route prefix. No stream/download implementation or positive service/revocation claim. |
| EV17.read | `desk-read.spec.ts` exercised desktop 1440×900, and 390×844 and 320×844 reads without horizontal overflow. Details retained settlement/context and selectable notes; keyboard skip/focus, note disclosure, touch, loading announcement and reduced-motion preference were tested. The old cookie produced generic S1 on narrow reload after revocation and the refreshed Home omitted the restricted space. |

Only page reads and manual safe page retry are present. No automatic deployment-level retry, subscription, presence, hosted identity/ACL, write controls, decision or safe release, upload/download path, integration audience, I3b preparation, phase completion, or ability to retract bytes already delivered. The responsive verification is Chrome-only; it is not an assistive-technology audit of the complete design inventory.
