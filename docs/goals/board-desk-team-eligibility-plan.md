# D25 — strict current-team admission boundary

**Recommendation: normalize the existing synchronous admission boundary, not another login feature or a purported hosted membership adapter.** This is the only meaningful immediate cut supported by the inspected integration. It closes an ordinary adapter-contract risk without selecting an unverified authority.

Design baseline: `4647020a04`. Controlling sources: [D25](board-desk.md#d25), [independent team eligibility evidence](board-desk-provider-evidence.md#independent-team-eligibility-under-d25), and [first-entry activation gates §7](board-desk-first-entry-plan.md#7-exact-gates-still-blocking-real-team-activation). See [verified local behavior](#verified-local-behavior) for what ran; the real team directory is not activated.

## 1. One route-visible result

An existing signed-in person whose separately supplied current-team result becomes missing, inconclusive or incorrectly asynchronous must receive the existing non-disclosing `/entry` denial, not protected names or a redirect. Their existing space/detail links must likewise remain protected. Keep the session and approved roster intact: restoring a valid synchronous positive permits a fresh request, without another login. An unaffected, independently eligible person must retain their existing access.

Reuse `/entry`'s `403` “当前无法进入此 Desk” and ordinary protected routes' generic `404`. These say that access is unavailable, not that the person was definitively removed from a team. A supplier exception retains existing opaque error handling; it does not become permission or expose a provider error. No new page, permission display, enrollment, logout or membership store.

This is new protection at the consumer boundary. FE already demonstrates independent expiry/removal using controlled observations; reproducing that fixture is not a new membership product.

## 2. Facts that must remain separate

| Fact | What it establishes; what it cannot establish |
| --- | --- |
| Authenticated person | The real auth module returns the original session's exact `(issuer, subject)` and installation scope. Browser sign-in and key rotation establish identity, not continuing team eligibility. |
| Independently current team fact | An independently trusted source binds that same person to this installation's exact team, with supported currentness/removal semantics. A Boolean is the conclusion of that verification, not its evidence. |
| Desk roster | Current administrator-approved membership and Desk role. Team-directory presence neither enrolls someone nor grants administration. |
| Exact space audience | Explicit admission to the canonical space. Neither team membership nor Desk administration bypasses it. |
| Effective Board rights | Current rights for the bound source/principal, Board, environment, space and action further cap access. A supplied rights object is not self-verifying; a team lookup does not supply Board rights or prove a human's eligible seat. |
| Actual writer | Board records the actual Desk project for deployed Desk-originated writes. A verified human attribution requires a separately protected action-bound record. Local writer observations must retain their actual actor; never relabel them as a hosted project or the viewer. |

D25 already requires this intersection. Its missing-current-evidence denial is not an unresolved product choice. Hosted authority, guests/seat eligibility, bootstrap, durable lifecycle, rights and journal activation remain separate gates.

## 3. Static finding and smallest seam

Source anchors in the integration:

- `src/server/access.ts:62–73,83–96`: policy requires `caller.teamMember === true`, then checks installation, roster, audience and rights.
- `src/server/desk-routes.ts:380–392`: `isCurrentTeamMember: (identity: SubjectId) => boolean` is a synchronous, trusted composition dependency.
- `desk-routes.ts:1535–1546,1560–1569,1627–1637`: HTTP admission tests the supplier by truthiness, then constructs `teamMember: true`. The pure policy no longer sees the original result.
- `desk-routes.ts:1034–1050,1081–1094,1663–1722`: settings, environment and ordinary read/publication checks consume the same dependency. `1002–1007` passes it into command binding; `226–252` forwards it to the command owner.
- `tests/support/desk-loopback.ts:848–865,957–980`: FE's independent observations already collapse to real Booleans before reaching that boundary. `tests/contract/first-entry.test.ts:163–199` covers missing, expired, conflicting and unavailable *observations*, not malformed supplier results.

**[INFERENCE] Integration risk:** a forgotten return is already falsy and denies; a truthy “unknown” result object or accidentally asynchronous adapter is not a synchronous positive fact. TypeScript normally rejects those implementations, but JavaScript composition or an incorrectly typed adapter can violate the runtime contract. The strict pure policy cannot repair a result that HTTP composition has already replaced with `true`. This is source reasoning, not a demonstrated bypass.

Proposed implementation:

1. Keep the required synchronous Boolean signature. At `createDeskReadHandler` construction, capture the supplied callback and define one private normalized predicate. At **each existing check**, invoke the supplier once and admit only a result literally equal to `true`. Do not coerce, inspect an object's `eligible` field, memoize an opening result or widen the public contract to accept promises.
2. Make every existing handler use that predicate; pass the same normalized predicate to `bindCommandHandler`. Normalize at composition, not separately at each route and not only in `/entry`. No new exported helper or changes to `VerifiedSubject` are needed.
3. Missing/null/false and all other non-true return values deny immediately. A returned Promise must not be awaited, even if it eventually resolves to `true`; ordinary thenable-shaped objects are not evaluated. Handle a returned native Promise's rejection without allowing settlement to authorize anything or cause an unhandled-rejection failure. Keep this disposal off the normal Boolean path; it is not async-adapter support. Synchronous throws retain the existing opaque error paths (`/entry` and ordinary read outer catches return `503`). A missing callback remains invalid composition, not an optional permissive default.
4. Preserve every original-cookie lookup and synchronous publication fence. In particular, `readEntry`'s final auth lookup remains the last await before HTML or `Location`; no remote lookup is inserted after it. No session/roster mutation, new cache, expiry interval, grace period or background polling.

This protects against malformed *results*. It cannot validate a supplier that incorrectly returns literal `true`, establish source independence or promise zero-lag remote revocation.

## 4. Real read-only source: separate conditional delivery

Do not choose a provider adapter from the public documentation alone. The documented bearer-authorized `GET /v3/teams/{teamId}/members` is a candidate, not this installation's selected authority. OIDC `sub` is not established here as REST `uid`. Invitations, names/emails, a credential-holder's `GET Team` membership, login restrictions and an incomplete page cannot establish the browser person's continuing eligibility. A confirmed member alone also does not settle any required role/seat/guest conditions.

**After an independently established operator-selected provider and identity mapping exist**, a further read-only integration could use a separate local source implementing that specified contract. It must consume an existing authority, not build a second membership database from Desk's roster or login events.

A local independent-source integration can credibly prove:

- Actual read transport and response verification against the selected local source, with immutable source/team/installation binding and the independently supplied exact identity mapping; no request-selected provider, team or UID.
- Correct subject binding, exact confirmed-member interpretation where applicable, pagination/completeness and conflict handling. No inference of absence from a partial enumeration, or of currentness merely from a successful response.
- Same-cookie route denial when that independent source withdraws, expires or cannot verify the fact, including a change during a held request; unrelated eligible viewers remain unaffected.
- No Board mutation or enrollment, and no stale positive surviving the accepted local authority's invalidation/validity boundary.

That proves the implemented **local source contract**, not Vercel membership, hosted endpoint compatibility, credential sufficiency, provider revocation latency or deployment acceptance. A scripted local server remains a transport test, even if independent of the app process; it must not be presented as a real team service. Merely moving FE's observation array behind HTTP earns none of the missing provider evidence.

Real activation still requires the owner's supported service/credential, independently verified `(iss, sub)` mapping, exact least-privilege read permission, eligible-person semantics and currentness contract. Establish pagination consistency, removal/downgrade propagation, expiry/failure behavior and multi-instance coherence. The evidence distinguishes **Team — Read Only** from **Team Members — Read and Write** and records private-beta limits; do not silently request management permission.

A genuinely asynchronous source needs a separately reviewed request-bound observation acquisition and a synchronous currentness/publication check, not an async replacement for this callback. No usable positive while pending or unverifiable; no retained positive beyond an approved freshness boundary. This plan selects neither that protocol nor its timeout/cache policy.

## 5. Exact implementation and regression handoff

Only four prospective patch paths for the immediate cut:

| Path | Change |
| --- | --- |
| `src/server/desk-routes.ts` | Normalize the captured supplier once at composition, preserving repeated checks and command-owner binding. |
| `tests/support/desk-loopback.ts` | Add opt-in, per-principal supplier-result/throw controls at `makeHandler`'s dependency injection. Keep existing FE observation logic and defaults. Controls stay in process; no fault/login endpoint. Any deliberately invalid typing is test-only. |
| `tests/contract/first-entry.test.ts` | Add `TE1 K.entry: only synchronous literal true admits an existing session` and `TE2 K.entry: uncertain eligibility at publication withholds names and redirects`. |
| `tests/contract/request-routes.test.ts` | Add `TE3 K.routes: normalized eligibility protects existing read and command consumers`. |

No changes to auth/sign-in/keys, `access.ts`, config, renderers, Board adapters, command core, manifests or durable storage. Do not resume LC.files or narrow-read work.

Discriminating checks, specified for **post-fix** execution, not a pre-fix bypass demonstration:

- **TE1:** with the same valid session, roster, audience, rights and real local Board, literal `true` reaches the existing member destination. False, no result, null, a nonempty string, a nonzero number, an unknown-result object and Promise results (including eventual true, pending and rejection) produce the existing opaque `403`, no `Location`, private names or protected acquisition. No waiting for a pending result; no unhandled rejection or late response. A synchronous throw produces opaque `503`. Restore the correct supplier: the same cookie succeeds; another independently eligible person was never blocked. Assert no session/roster/Board writes.
- **TE2:** begin with an admitted one-space redirect and separately a multi-space chooser. Hold the actual final original-cookie lookup; change only the supplier's result to inconclusive/asynchronous, then release. Neither old names nor `Location` may publish. Also cover loss after a held Board read, before the next protected acquisition. Pair a rejected final auth lookup with current positive eligibility (`503`) and normalized no-positive eligibility (`403`). Do not call that latter outcome proof of actual removal. Restore eligibility and make a fresh request successfully.
- **TE3:** reuse ordinary Home, space/detail, settings and selected administrator environment consumers. Compare denial with their existing generic missing wire; keep a positive true control so an always-deny implementation fails. Mint an ordinary reply grant while eligible, then make the supplier non-positive before prepare: no writer entry or prepared receipt. This exercises command-owner binding rather than only a standalone predicate. Preserve existing rules for effects already entered; withheld output does not undo a write.

Prospective verification after the last implementation edit: the manifest's `typecheck`, `lint` and `build:core`, then serial Node tests restricted to these source files/selectors (compiled counterparts under `dist/tests/contract/`):

| File | Selector / existing regression |
| --- | --- |
| `first-entry.test.ts` | `^TE[12] K\.entry:` and `^FE[2-5] K\.entry:` — destinations, independent eligibility, intersection and publication. |
| `access.test.ts` | Existing small file — policy separation, revocation, invitations and no bootstrap. |
| `request-routes.test.ts` | `^TE3 K\.routes:`; `^denies missing, denied, wrong-space and revoked reads without observable protected metadata$`; `^EV02\.local K\.routes: live team membership beats (ready completion|acquisition transport failure)$`; `^D20 K\.routes: actual final GET, prepare and send store lookups fence command output$`; `^D-3\.a K\.routes: (a held Board read distinguishes refreshed settings admission from actual withdrawal|held settings GET never publishes a superseded target/sibling or a withdrawn reader)$`. |
| `environment-self-check.test.ts` | `^K\.environment: (human/installation admission and same-actor wrong writer registration stay opaque|held read, me and final original cookie distinguish known loss from superseded evidence|failed cookie or name lookup cannot override a known withdrawal)$`. |

No auth/key-rotation suite or whole-suite substitution. No new browser work for this boundary-only cut: it selects existing wire states without changing renderer, copy, navigation controls or history behavior. If implementation instead changes those browser surfaces, obtain that scope change and verify the affected native FE journey/history cases. Any separately authorized browser launch must use the shared heavy gate (`-n 1 -m 6G`, finite bash `async:true, timeout:0`, resource/status check before fanout, machine-wide width ≤2); attach only app-first to already-gated CDP or the user's relay and close owned resources. No such work is needed for this design.

## 6. Decisions and completion boundary

**Engineering choices within D25:** strict-positive normalization, preserving synchronous fences and current opaque errors, private rejection disposal, per-principal fault controls, and the narrow consumer regressions above. No owner permission or freshness choice is necessary to stop treating non-Boolean results as permission.

**Owner approval/evidence before real-source activation:** selected authority and credential privilege; verified identity/team/installation mapping; any guest/seat/role admission beyond existing decisions; accepted removal latency, bounded-age observations, stale grace or outage fallback; durable/shared authority storage and its recovery contract; bootstrap/recovery, pilot/provider operations and deployment. These materially change availability, security or operational authority. Do not choose them silently or reopen D25's already-decided roster intersection.

This cut does **not** close first-entry §7, supply a hosted membership service, verify human Board authorship or activate a real team.

## Verified local behavior

With the same signed-in session and approved roster, an inconclusive team result denied `/entry` without space names or a redirect (`403`). Ordinary links returned the generic `404`. This also held when the result changed during a read, before a chooser or redirect was sent. Restoring a valid result admitted a fresh request without a new login. The other eligible user was unaffected.

A reply preparation given an unresolved decision at its first membership check returned the fixed denial before any Board or writer call. Rejecting that decision **after** the response did not change the outcome or produce an unhandled rejection; a fresh eligible preparation succeeded. A thrown supplier error kept the existing opaque retry response. No session, roster or Board writes were needed to enforce the negative cases.

Coordinator on Node 24.22.3 / npm 12.2.2: `typecheck`, `lint` and `build:core` passed. The [focused gate](#5-exact-implementation-and-regression-handoff) passed **24/24** named cases: 6 first-entry, 8 access policy, 7 ordinary/command route and 3 environment. No skips, cancellations or browser runs. [Plan review](board-desk-team-eligibility-plan-review.md) · [code review](board-desk-team-eligibility-code-review.md).

This verifies the **consumer** of an independent eligibility decision, not the correctness or timeliness of a live directory. An authenticated project writer is still not the verified human operator.
