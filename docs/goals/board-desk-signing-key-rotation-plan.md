# Human signing keys — fixed-source local rotation

**SK.fixed: [verified locally](#verified-local-behavior).** The opt-in human ID-token verifier reads a fixed HTTPS JWKS source per login round. Static-key callers remain offline. No hosted provider or membership activation.

**Handoff:** [SI.browser passed its local gate](board-desk-browser-sign-in-plan.md#verified-local-behavior) at `190571fb20`; entry 355 at `1c4d8993c2` selects this test. The [independent handoff review](board-desk-signing-key-rotation-plan-review.md) found the seven paths sufficient with the amendments adopted below. No change to the hosted activation or storage contract.

Product sources and tests for this plan are from `/root/.t3/worktrees/easy-board/t3-71317580-9393751eeff1eb4f`. Nothing here uses root-checkout product diffs, LC.files, the standalone narrow diagnostic, live JWKS, identity accounts or SQL. No network operation against the deployed issuer is authorized.

## 1. Controlling evidence and limits

- [D25](board-desk.md#d25): a verified `(issuer, subject)` is identity, not admission. Independently current team eligibility, administrator-approved Desk membership, exact space audience and effective Board rights still intersect. No first-login enrollment or first-admin grant. Board identifies the actual Desk project writer; only separately protected, action-bound evidence can identify the human author.
- [Verified FE.session](board-desk-first-entry-plan.md#verified-local-behavior): existing-session entry checks current admission, original-cookie publication fences, live source/settings and destination permissions. Its documented coordinator gate passed 50 focused cases. That is existing local evidence, not a result of this plan.
- [Provider evidence](board-desk-provider-evidence.md#human-identity-attribution-and-approvals) separates identity, key rotation, live team eligibility and retained Desk sessions. [Entry activation gates](board-desk-first-entry-plan.md#7-exact-gates-still-blocking-real-team-activation) remain open.
- [Vercel's public ID-token documentation](https://vercel.com/docs/sign-in-with-vercel/tokens#id-token), read directly, identifies issuer `https://vercel.com` and demonstrates signature verification using `https://vercel.com/.well-known/jwks`. Its ID token proves identity and grants no Vercel resource access. The example is not a Desk cache, nonce, lifecycle or deployment implementation. The documented access/refresh-token lifetimes are **not** signing-key lifetimes.
- [OIDC Core §10.1.1, Rotation of Asymmetric Signing Keys](https://openid.net/specs/openid-connect-core-1_0.html#RotateSigKeys), read directly: the signer publishes keys at its `jwks_uri`, announces the signing key through `kid`, and the verifier re-retrieves the set for an unfamiliar `kid`. The published set **SHOULD retain recently decommissioned signing keys** for a reasonable transition. This recommendation is to the issuer, not permission for Desk to union removed keys into a permanent cache. No numeric signing-key rotation interval or overlap duration is specified. The `Cache-Control`/`max-age` and internally retained private-key discussion in **§10.2.1 concerns encryption**; it is not a signing-key-cache mandate.

### Actual seams

| Inspected path / symbol | Existing behavior relevant to this cut |
| --- | --- |
| `src/server/auth.ts`: `signingKeys`, `verifyIdentity`, `authCore`, `completeLogin` | Imports trusted public RSA keys once at construction. Rejects token-selected key material/URLs and non-RS256 algorithms. Takes browser-bound state before calling the exchange once. Checks nonce, issuer, exact audience/`azp`, subject and finite token dates. Supplies the original take, token expiry and lower bound to `issueSession`. |
| `src/server/auth.ts`: `AuthLifecycle`, `authenticate`, `rotateSession` | The caller owns storage and exact row contexts. Commit checks attempt/token/session/predecessor deadlines and serializes replacement with revocation. Authentication and opaque-session rotation do not reverify an ID token. |
| `src/server/browser-sign-in.ts`: `createVercelBrowserSignIn`, `composeBrowserSignIn`, `bindBrowserSignIn` | Pins Vercel authorization/token endpoints; constructs one frozen `createAuth` and binds the returned transport to that exact auth and Board scope. The callback has one token exchange and fixed generic terminal outcomes. |
| `tests/support/sign-in-issuer.ts`: `startSignInIssuer`, `compose` | Already serves a public `/.well-known/jwks` on verified fixture HTTPS, but currently injects its public key snapshot into auth. Serving this route alone is not remote-key proof. Token exchange and consent are real fixture HTTP operations; controls are in process. |
| `tests/support/desk-loopback.ts`: `makeSignInStore`, `composeSignIn` | SI uses the original `mapAuthLifecycle` and the composed auth, with no preissued SI session. Non-SI fixtures retain injected static keys. |
| `src/server/desk-routes.ts`: `bindSignInHandler`, `readEntry` | Checks exact auth/Board registration. Entry independently checks team eligibility, roster, source, audience/rights, settings and the original cookie before publishing names or redirects. No JWKS lookup belongs here. |

The static-key callers also include `tests/contract/requests.test.ts` and `tests/support/space-settings-fixture.ts`. Keep their explicit offline key inputs. The auth wrappers `createConfigAuthenticator` and `createCommandAuthenticator` must retain the same identity/session contract. No source-wide login rewrite is needed.

## 2. Small coherent implementation

**Choose one HTTPS read per login verification round, coalescing only concurrently pending reads. Do not introduce a cross-login JWKS cache in this cut.** Even a known `kid` gets a new read. This is deliberately stricter and smaller than selecting a provider-independent cache TTL, unknown-key cooldown and stale fallback policy.

Tradeoff: each non-overlapping login needs a successful JWKS request; an issuer outage blocks new logins even when a prior login used the same key. Existing opaque sessions remain independent. Concurrent callbacks sharing the same source share one read, not one authorization-code exchange. This provides actual rotation/removal behavior without inventing a Vercel TTL or keeping old keys indefinitely. Cross-request caching is not required for this deliverable and is not implicitly approved.

### Exact paths

| Path | Bounded change |
| --- | --- |
| New `src/server/signing-keys.ts` | Shared trusted-RSA set preparation plus the fixed HTTPS source. Own only public-key read state, a bounded in-flight round and retirement/cleanup; no login/session/roster store. Preserve one implementation of key acceptance rules. |
| `src/server/auth.ts` | Add one mutually exclusive key input: existing injected `jwks` **or** the trusted fixed-source object. Keep static construction synchronous and network-free. Split bounded token/header parsing from key selection as necessary, then retain the existing signature/claim verifier and `AuthLifecycle`. |
| `src/server/browser-sign-in.ts` | The opt-in Vercel constructor creates the fixed Vercel key source once, alongside the existing auth/transport pair. The internal composition supports the explicit static or fixed-source input. Match the source's immutable issuer to the auth realm; preserve every existing registration comparison. |
| `tests/support/sign-in-issuer.ts` | Add independently selectable old/new signing keys and published public sets, JWKS request counters, held responses and faults, and separately scoped JWKS TLS controls. Keep the existing static composition available. |
| `tests/support/desk-loopback.ts` | Pass an explicit fixture-only key mode to its existing composition. Do not create a second auth owner or lifecycle, and do not change default non-SI fixtures. |
| `tests/contract/browser-sign-in.test.ts` | Reuse its actual start/consent/callback helpers; add the six SK cases below and retain SI1–SI6. No duplicate login driver or synthetic session insertion. |
| `tests/e2e/browser-sign-in.spec.ts` | After authorization for future proof, select fixed-source fixture mode in the existing setup and retain its three browser journeys. No new UI, route or browser harness. |

No behavioral change to `src/server/desk-routes.ts`, access/config policy or `tests/support/auth-lifecycle.ts` is planned. Existing lifecycle hooks and `advanceEpoch`, `advanceFence`, `advanceGeneration` controls suffice. No dependency or manifest change; use the existing Node HTTPS/crypto stack, not a second verifier library.

The `jwks` and fixed-source inputs must not coexist. A fixed-source failure never falls back to injected keys. Existing static-key tests remain genuinely static, not silently upgraded to networking. Construction performs no fetch; it validates trusted inputs and creates one source. All refreshes use that same source and `createAuth` instance, preserving CSRF, opaque credentials, take handles and predecessor ownership.

## 3. Fixed trust and bounded read

### Source selection

- Production composition pins **issuer `https://vercel.com`** and **exact GET URL `https://vercel.com/.well-known/jwks`**. The operator chooses to compose this source explicitly. No default login activation, discovery request, request/query/UI/environment selector for another issuer, dynamic registration or deployment-OIDC substitute.
- No JWT claim or header can select a URL, hostname, path, CA, proxy or algorithm. `kid` is only an exact map lookup. Preserve rejection of `jku`, `jwk`, `x5u`, `x5c`, `crit` and `b64` in the token header; retain the existing token size/encoding checks before a key read.
- The fixture selects its exact `https://localhost:<owned-port>/.well-known/jwks` and issuer out of band inside `tests/support/sign-in-issuer.ts`. Trust its CA only in that particular HTTPS client, with hostname verification and `rejectUnauthorized: true`. Production has no custom fixture CA or loopback switch. Independently test JWKS trust failure with a successful token exchange; a token-endpoint TLS failure alone cannot test the key client.
- Reject noncanonical URLs, non-HTTPS, userinfo, query and fragment. Never resolve a relative or token-supplied location. Do not follow redirects, including same-origin redirects. No ambient proxy or cookie jar.

### One request, finite work

Proposed **Desk-local resource limits**, not provider promises:

- Five-second **total** deadline, beginning before DNS/TCP/TLS and covering headers and the entire body. Activity/chunks never reset it. Use an abort signal and destroy/join the owned request/response on failure. A separate monotonic deadline check must still reject a late result when timer delivery was delayed.
- At most 16 KiB response headers, 64 KiB total body and 32 JWK entries. Count bytes while receiving, including chunked responses; do not trust `Content-Length`. Reject compression other than identity rather than adding a decompressor. Accept only a complete `200` JSON/JWK-set response; no redirect, partial response or `304` reuse. These limits need compatibility evidence before hosted activation.
- Parse UTF-8/JSON and prepare the set once per read round. Malformed shape, invalid candidate key or ambiguous duplicate candidate `kid` fails the whole read; never install a partial set. Preserve RSA/RS256 signing use, verification operation and minimum 2048-bit checks. Remote input containing private RSA parameters is rejected, not retained or logged. Bound remote RSA modulus size at 8192 bits to bound key-import work; this is a local compatibility ceiling, not a Vercel guarantee.
- Other well-formed unsupported key types/usages confer no trust. A structurally valid set with **zero eligible keys**, including `keys: []`, is an authoritative empty verification set, not a reason to reuse an old set. Keep the existing static constructor's requirement for at least one usable key.
- For this route, a complete well-formed key set that cannot verify the token yields the existing generic **400**; a TLS, transport, deadline, malformed-publication or retired-source failure yields the existing generic **503**. Neither response issues or clears a session cookie. Both use the existing SI pending-cookie rule. No key failure creates a second callback or reopens the taken attempt.
- GET has no body, Authorization, cookies, Referer, client secret, code, PKCE verifier, nonce, ID/access/refresh token or inbound forwarded headers. Use fixed Accept and revalidation request headers only, plus required transport headers. The token POST remains a separate request to its existing fixed endpoint; its credentials must never become JWKS client options.

Request full revalidation (`Cache-Control: no-cache`); do not send validators or build an HTTP cache. Response cache headers cannot extend the local round deadline or authorize reuse by a later login. A completed GET is evidence of the set returned by that selected source, **not** proof of zero provider/CDN propagation delay or globally instantaneous revocation. Public docs do not supply that stronger contract.

## 4. Refresh concurrency, freshness and failure

A source owns only an immutable issuer/URL/trust binding, one optional in-flight read, and a retirement/publication identity. It holds no browser, code, nonce, subject, session or per-`kid` negative-cache map.

1. After token/header preflight, a callback starts a read if none is pending; otherwise it joins the pending read. Bind each waiter to that source and round. No background polling, retry loop, queue of refresh jobs or per-token URL lookup.
2. A successful, complete validated response publishes one immutable snapshot. It **replaces**, never unions with, previous public keys. Parsing/import is shared across the round's waiters.
3. Clear the in-flight slot on success or failure, using round identity so an old completion cannot clear a newer request. A subsequent callback starts a new read even if the last snapshot contained its `kid`.
4. A snapshot is usable only by its waiting verification cohort, while its source remains active, its publication has not been superseded, and monotonic time is strictly before the original read-start plus five seconds. Sample again after signature/claim work immediately before submitting issuance. Do not manufacture a new validity window at response completion. Release key/body references when the round and its waiters are done.
5. If a newer successful publication supersedes a waiter's snapshot before its final check, reject that waiter; do not silently switch its evidence or start another read. This conservative race failure is acceptable. With no intervening await after the final check, key selection, signature/claim validation and submission of the existing issuance intent stay in the same continuation.
6. Missing `kid` after this read means token rejection. There is **no second refresh** for that token and no second authorization-code exchange. Known-key bad signature or invalid claims also reject without another fetch. A future explicit login gets a new read.
7. Transport/TLS/deadline/body/schema/key-import failure makes every waiter on that failed round unavailable. No older successful set is a fallback, even if it was obtained moments ago. Later explicit logins may try one new read; there is no timer-driven retry or fabricated success.
8. Source retirement/shutdown aborts the pending read, makes every outstanding snapshot unusable, and prevents late publication or a new read through that source. It does not revoke stored Desk sessions. Cleanup is source-owned, not a replacement session authority.

Process-local coalescing is not a cross-worker load limiter. Sequential logins each perform a read. That availability/load tradeoff is explicit; this local cut must not be represented as a tuned hosted key cache or a provider revocation SLA.

## 5. One callback and the original lifecycle

Keep this order in `completeLogin`:

1. Validate the original browser/state; take the exact pending record once through the original lifecycle. Wrong/absent/expired input reaches neither the exchange nor JWKS.
2. Call the supplied exchange closure **at most once**. Keep its returned ID token only in this callback's memory. Do not retain the code for a later retry, store the ID token or invoke `completeLogin` again to refresh keys.
3. Recheck the original attempt deadline; perform bounded token/header preflight. Cancellation's existing `undefined` result and malformed/forbidden headers perform no JWKS request.
4. Await at most one fixed-source read/join. Static-key inputs keep their offline path.
5. After the await, sample trusted auth time again. Validate the original attempt, finite prospective session deadline, unchanged nonce, issuer, audience/`azp`, subject, signature, `exp`, `iat` and optional `nbf`. Do not validate against the pre-refresh time. Check the source round's own deadline/publication again after cryptographic work.
6. Pass the **original** `TakenLoginContext`, original saved predecessor relationship, verified token expiry/lower bound and new opaque session intent to the existing `issueSession` once. Do not look up a newer browser cookie, fresh attempt, rotated predecessor or new store to rescue the callback.
7. The original owner performs the existing atomic commit checks. Preserve known-no-effect versus unknown-outcome storage failures; never retry issuance, mint a guessed cookie, compensate a possible replacement or claim rollback.

### Pending-refresh boundary outcomes

| Change while JWKS is pending | Required result |
| --- | --- |
| Attempt or ID token expires; clock becomes invalid or token lower bound is no longer valid | No session. Fresh auth checks deny after the read; atomic token/attempt bounds still apply if time moves again during issuance. No deadline extension or new take. |
| Read deadline expires, source retires, or its result loses publication currency | No usable key proof. Abort/reject without stale fallback or a second read/exchange. |
| Issuer's responding set no longer contains the old key | An old-key token is rejected even if another earlier login used that key successfully. An overlap response can accept both keys. Neither old local maps nor the ID token restore a removed key. |
| Saved predecessor is revoked, expires, is replaced/rotated, or is invalidated by its exact subject generation | Original store rejects replacement using that captured row/context. It must not convert the pending reauthentication into an unbound login or replace a successor. |
| Lifecycle epoch/login fence retires the taken attempt | Original owner rejects the stale take. No rebinding to the current epoch or a different owner. |
| Team eligibility, roster, audience, Board rights or entry publication changes | Key verification cannot supply admission. Any resulting valid identity still goes through current `/entry` and destination fences; known denial and uncertainty retain their existing non-disclosing outcomes. |

A taken attempt remains non-reusable on verification failure, whether its existing test-store representation is `taken` or `terminal`; do not invent a second attempt store merely to rename that state. Foreign or stale callbacks must retain SI's repaired cookie-clearing rules and cannot discard an unrelated pending browser login.

### Precise trust boundary, not an unimplemented commit fence

The current `AuthLifecycle.issueSession` carries token times and original row contexts, **not a JWKS generation**. This proposal samples key-source validity immediately before submitting that intent. It does not promise that a later issuer removal or local key-source retirement atomically cancels an already-submitted storage transaction. In contrast, original attempt/predecessor retirement and time checks remain the store's commit fences.

A fresh response cannot prove the issuer has not changed immediately afterward. If deployment requires key-removal-to-session-commit atomicity or global emergency revocation, this plan does not provide it; that requires an independently reviewed authority/store protocol, not another pre-read or a post-commit compensating revoke. Do not claim that stronger property in local acceptance.

## 6. Rotation versus retained sessions

Exercise distinct keys and distinct `kid` values:

1. Publish `{old}`: a genuine old-key callback succeeds.
2. Publish `{old, new}`: new logins signed by either key succeed through their own read rounds. This is **issuer-published overlap**, not a Desk grace interval.
3. Publish `{new}`: the next completed fresh round rejects an otherwise valid old-key token; a new-key callback succeeds. No process restart or new `createAuth` is needed.
4. Publish an empty eligible set: all new ID-token verification is denied. Unavailable/malformed reads are a separate generic-unavailable outcome, never restoration of `{old, new}`.

A Desk session already issued under the old key is an opaque stored credential, not an old JWT to reverify on every read. Removing a signing key, failing JWKS, or retiring the key reader does **not** silently revoke, extend or rotate that session. Its existing expiry, explicit revocation, predecessor/epoch/generation semantics still govern. Opaque-session rotation retains its existing identity and expiry rules and does not call JWKS.

Prove both halves: the old-key **new login** is refused after removal, while the previously issued live cookie still authenticates. Then withdraw only independent team eligibility: that same authentic cookie loses `/entry` access. Keep separate controls for roster, audience and Board-right withdrawal. No login grants, human-attribution claim, access-token refresh, break-glass key or manual token-paste path.

## 7. Actual future tests

Extend the existing `tests/contract/browser-sign-in.test.ts` setup with explicit fixed-source mode. Reuse real fixture consent and one-use token exchange, the production verifier, original lifecycle, actual callback cookies and seeded Board destinations. Keep SI1–SI6 and all existing static-key auth tests. Add these six top-level cases with isolated subcases:

| Proposed exact title | Discriminating observations |
| --- | --- |
| `SK1 K.sign-in: fixed HTTPS keys do not accept token-selected trust` | Successful token POST followed by actual fixed JWKS GET; exact path/method and no secret/cookie/Referer forwarding. Separately fail untrusted CA and wrong JWKS hostname while token TLS remains valid, then a trusted positive control. Forbidden JWT URL/key headers and algorithm substitution reach neither another target nor a key GET; malformed/duplicate candidate keys cannot select an attacker key. Production construction is tested without contacting Vercel. |
| `SK2 K.sign-in: published overlap and removal affect new logins not retained sessions` | `{old}` → `{old,new}` → `{new}` → empty set using actual signed callbacks. Prove both overlap keys, removed-key rejection, new-key success, no auth/store replacement and original-cookie authentication after removal/outage. Independent eligibility withdrawal denies real entry without revoking that cookie; no roster or Board mutation. |
| `SK3 K.sign-in: concurrent refresh shares keys without sharing login attempts` | Hold JWKS after two distinct valid attempts each exchanged their own code once; exactly one key GET is pending. Release: each receives its own correctly bound session/nonce outcome. Duplicate callbacks for a single attempt still produce at most one token POST and one issuance. A later callback performs a new GET. An unknown `kid` causes no second GET or code exchange. |
| `SK4 K.sign-in: pending key reads cannot outlive original auth authority` | Held real key response with separate attempt, token and predecessor expiry; original predecessor revoke/rotation; bound epoch/fence and predecessor generation retirement. Release and inspect original store rows, exact cookie outcome and counters. Also retire the key source or expire its read-round clock before publication/verification: no late result can issue. Fresh appropriate-owner positive controls distinguish a broken fixture from a real veto. |
| `SK5 K.sign-in: bounded key failures spend one attempt without stale fallback` | First obtain a valid set, then use a new login for non-200/redirect, invalid UTF-8/JSON/shape, private or oversized key material, duplicate candidate ID, oversized/chunked/compressed body, disconnect and total timeout. Stream smaller chunks continuously so the five-second timeout is demonstrably total, not inactivity. Verify abort/closure, redirect sink zero, no session or stale success, one exchange and no automatic retry. Use clocks/barriers for other expiry cases, not sleeps. |
| `SK6 K.sign-in: key waits preserve owner binding and uncertain issuance` | Two individually valid registrations with distinct store bindings and same public keys still reject cross-bound envelopes. A held refresh never moves a take to the other owner or a later predecessor. Repeat the existing known/unknown take/issue fault outcomes through fixed-source mode; compare actual store rows, not only Set-Cookie. Scan retained diagnostic fields/emissions against existing and new sentinels without printing credentials. |

SK4 must isolate time gates rather than expire every object at once. The fixture may select signed token dates **in process**: use an otherwise valid token whose `exp` falls strictly inside the attempt's 600-second window, and separately a long-lived token with only the original attempt expired. For the retained-cookie control, issue the cookie before removal, do **not** pass it as a login predecessor during the intervening fresh logins, and verify it independently against the same store.

Use current `tests/support/auth-lifecycle.ts` hooks to inspect committed outcomes; no fake success result or alternate storage implementation. Extend the issuer's existing private job/hold cleanup so timeout, retirement and failed assertions destroy and join **all** owned requests. Fixture fault controls, key selection and clocks are in-process only; no public fault endpoint, real credentials, outside issuer request or global TLS relaxation.

Retained gates are concrete existing tests:

- `tests/contract/auth.test.ts`: the existing 30 identity/lifecycle top-level cases selected below, including nonce, one-use exchange, commit-time bounds, exact predecessor/owner, uncertainty, epoch/fence/generation and identity-only policy composition. Their `jwks` inputs remain offline.
- `tests/contract/first-entry.test.ts`: FE1–FE6, especially independent eligibility without session revocation, separate roster/audience/Board intersections, original-cookie publication and no enrollment/mutation.
- `tests/contract/access.test.ts`: existing direct authorization intersections.
- `tests/contract/request-routes.test.ts`: the two exact ordinary-read/disclosure cases named below.
- `tests/e2e/browser-sign-in.spec.ts`: retain `SI W.sign-in: keyboard handoff reaches member and admin entry`, `SI W.sign-in: denial and retry preserve identity-only access`, and `SI W.sign-in: callback cookies and expired attempts fail closed`. In fixed-source mode, require the real issuer's JWKS GET counter to advance for a completed approved handoff and stay unchanged on an ordinary denial. This distinguishes the new path from accidentally continuing to inject keys. No preinstalled session, intercepted response or mocked success.

## 8. Cheap executable gates — prospective only

The SI integration gate is complete. For this seven-file local cut only, run the commands below after the last implementation edit in the designated integration checkout. Use its installed pinned toolchain; do not install packages or run a wildcard suite.

```sh
npm run typecheck && npm run lint && npm run build:core
si_node() { env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 node "$@"; }
si_node --test --test-concurrency=1 dist/tests/contract/browser-sign-in.test.js
si_node --test --test-concurrency=1 dist/tests/contract/first-entry.test.js dist/tests/contract/access.test.js
si_node --test --test-concurrency=1 --test-name-pattern='^(?!<root>$|configuration (action scope|reads)|\[I4\.auth\]|\[I7a\.policy\]).+' dist/tests/contract/auth.test.js
si_node --test --test-concurrency=1 --test-name-pattern='^(renders only exact-space authorized tasks, counts, notes and observed facts before serialization|denies missing, denied, wrong-space and revoked reads without observable protected metadata)$' dist/tests/contract/request-routes.test.js
```

The manifest defines the static/build commands; `tsconfig.core.json` emits these tests under `dist`. The auth selector excludes Node 24's synthetic `<root>`. Expect 30 auth, six FE, eight access, two ordinary-route, six SI and six SK top-level HTTP/contract cases. Compare the actual names as well as counts; zero matches or skipped selected cases is not acceptance.

One real active-response timeout adds roughly five seconds; other race cases use barriers/clock changes and small fixture sets. Keep requests serial except the intentional concurrency case. Typechecking does not prove network bounds; HTTP contracts do not prove native cookie/navigation behavior.

Only when the later browser stage is explicitly authorized, use its existing approved installed `DESK_READ_BROWSER` and one serial browser owner:

```sh
free -m
~/.omp/bin/heavy-gate --status
captures=$(mktemp -d "${TMPDIR:-/tmp}/desk-signing-keys.XXXXXXXX")
~/.omp/bin/heavy-gate -n 1 -m 6G -- env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 \
  DESK_READ_BROWSER="${DESK_READ_BROWSER:?approved Chromium path required}" DESK_READ_ARTIFACTS="$captures" \
  node --test --test-concurrency=1 dist/tests/e2e/browser-sign-in.spec.js
```

Finite gated Bash requires `async:true, timeout:0`, with no outer timeout. Machine-wide browser width is at most two; prefer this one owner, reuse contexts/pages, close in `finally` and stop owned browser resources. Stop if isolation is unavailable. No implicit Chromium, uncapped fallback or direct eval launch. If attaching, use explicit already-gated `app.cdp_url` or existing user-owned `app.relay:true`, with `app` first. The same gate applies to Electron/emulators and any work expected above 2 GiB. None is authorized by this document.

## 9. Acceptance boundary

Local acceptance would establish fixed-source TLS acquisition, bounded reads, per-round freshness/concurrency, published old/new overlap and removal, one exchange per attempt, original-owner issuance, failure confidentiality and unchanged D25 fences. It would not establish Vercel's actual key cadence/overlap/cache behavior, instantaneous global revocation, multi-worker load/coherence, hosted client registration/callbacks, real accounts, production session durability, live team eligibility, bootstrap/recovery, Board rights or protected human attribution.

Keep every [entry activation gate](board-desk-first-entry-plan.md#7-exact-gates-still-blocking-real-team-activation), X2/X3 and applicable owner/environment approval open. Do not fetch real JWKS merely because its URL is public. No deployment, enrollment, credentials, SQL store, package installation or implementation authority follows from accepting a static design.

**Design-only verification:** the specified seams, existing caller/test names and prospective commands were checked against the isolated sources, manifest, actual D25/verified-entry record, provider evidence and the two primary documents above. No executable gate was run and no implementation result is claimed.

## 10. Adopted review amendments

The [review's four amendments](board-desk-signing-key-rotation-plan-review.md#required-amendments) are part of the local contract, including its separate fault and positive controls.

1. `createVercelBrowserSignIn` owns one fixed source, accepts no key or network override, and returns an idempotent server-side `close()` beside `{ auth, signIn }`. Only internal composition borrows `keySource` instead of `jwks`, with type and runtime exclusion. Source `issuer` must equal the auth issuer exactly; the separately validated canonical HTTPS URL is not an issuer. In the fixture, close every owned source, including a temporary binding when restored, but not the reinstated original. Stop acceptance, synchronously retire and abort, then join owned network work before draining handlers and closing storage, including failed tests. Closing invalidates prior snapshots without revoking Desk sessions.
2. Validate compact token encoding and header before any key read. Validate the remote set as a whole: typed selectors, public RSA signing candidates only, reject private parameters and malformed or duplicate candidates, including one beside the otherwise matching key. Bound modulus bytes before import; retain static-key behavior. A usable set (even empty) with no valid match returns 400; unusable publication, expired source deadline or retirement returns 503. Keep token TLS trusted while varying only JWKS TLS; an accepted token POST, zero HTTP key hits/issuances, and a separately trusted success distinguish handshake failure from a failure before exchange.
3. Hold the real accepted token exchange before its response: no key GET or issuance. Then hold the actual key GET: no issuance. On release require an authenticated cookie. For concurrency, the fixture observes the actual source's returned pending promise/round, counts two distinct waiters on it **before** releasing the key response and checks two original subjects/cookies. No delay or token POST count substitutes for joining; no production pause or diagnostic route. The streamed deadline control would complete with a valid, sub-limit set after five seconds if not aborted. Require early close and no retry; the core retains only a publication identity, not the prior key map.
4. Vary auth, token and source clocks independently. Expiry before submission means no `before:issue`; predecessor, store fence and generation changes are checked by the original owner. In a separate case cross short-token expiry in the store's `before:issue` hook, not during the GET. Inspect exact rows and known/unknown take/issue effects; no rebind, compensation or code replay. For the surviving cookie, prove `/entry` access at baseline and unchanged authentication after key removal and key-source outage, then remove *only* team eligibility to get 403 with no destination, roster write or Board write. These observations cannot cancel a storage transaction on a public-key change **after** submission.

## Verified local behavior

The same Desk auth and store accepted fresh logins signed by A, then by either A or B while both were published. Once the issuer published B alone, a new A-signed login returned 400 and issued no session; B succeeded. A malformed or unavailable publication returned 503 instead of reusing A. Concurrent callbacks shared a key GET, not a code exchange, nonce, subject, or session. Expiry and store faults did not trigger a second exchange or issuance.

The original A login’s opaque cookie still authenticated after A was removed and after a key outage. Withdrawing **only** its separate team eligibility then made `/entry` return 403 without a destination; the same cookie and stored row remained valid, the roster did not change, and Desk made no Board write.

`createVercelBrowserSignIn(registration)` now owns its pinned key source. Its server-side caller must `await close()` on shutdown. This retires key acquisition and joins any pending read, not stored Desk sessions. The source checks its deadline and currency before submitting the original issuance; a later key change is not an atomic veto on storage.

**Coordinator verification (Node 24.22.3, npm 12.2.2):** `npm run typecheck`, `npm run lint`, `npm run build:core`, then the exact §8 selections: 12 SI/SK HTTP, 14 entry/access, 30 auth, 2 ordinary read, and 3 native Chrome cases. **61 named top-level cases passed**, zero failures, skips or cancellations (105 TAP entries including nested auth tests). Checked all eight 1440/390 px captures: public help, member space, the administrator’s real local `board:client` diagnostic, and identity-only denial. Private TAP and captures: `/tmp/desk-keys-final.OguHMCII/`. Both gate slots were free after teardown.

The [initial product review](board-desk-signing-key-rotation-code-review.md) questioned HTTP 101 cleanup. The [integrated rereview](board-desk-signing-key-rotation-code-rereview.md) withdrew that finding against the pinned Node close path. SK5 observed one exchange and one GET, generic 503, server-observed socket closure, no issuance and a successful fresh login. No previous hang was observed or inferred from that control.

No real Vercel request, team or deployment was used. Actual issuer behavior, resource compatibility, independent current team authority, production storage and protected human attribution remain separate gates.
