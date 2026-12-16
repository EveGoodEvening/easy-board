# easy-board

easy-board is an independent project built on [Vercel Board](https://github.com/vercel/board). It is not affiliated with, endorsed by, or sponsored by Vercel.

See the [third-party notices](THIRD_PARTY_NOTICES.md) for dependency licenses and the [security policy](SECURITY.md) for private reporting instructions.

Board Desk's local embedding uses the ordinary sign-in, entry and Board routes. It is opt-in, single-process development infrastructure, not hosted bootstrap or a no-credentials demo.

## Start a configured local Desk

Use Node **24.22.3**, npm **12.2.2**, and the pinned dependencies from `package-lock.json`.

```sh
npm ci
npm run start:local -- --config /absolute/path/desk-local.mjs
```

The module is trusted executable operator configuration. Nothing discovers or loads a config from an HTTP request. Missing configuration fails without a usable listener. `--help` prints usage. Ctrl-C and SIGTERM stop new requests, drain Desk's in-flight work, then call the application's cleanup.

The default export implements `LocalDeskOptions` from `dist/src/server/local-entrypoint.js`:

- `port`: use the fixed port registered for your callback. Omission/zero reserves an ephemeral port for embedding, not a promise that a real provider accepts dynamic callbacks.
- `tls: { key, cert, passphrase? }`: explicit PEM material; the certificate must cover `127.0.0.1` and be trusted by your browser. The listener is always HTTPS on **127.0.0.1**, rejects other/ambiguous Host values, and accepts no public-bind option. At port 443 the canonical origin and Host omit `:443`.
- `compose(origin)`: return `{ routes, close }`. `routes` is the existing `createDeskReadHandler` configuration, with its real paired `auth`/`signIn`, an active `DeskLocalBoard` publication, `currentAuthority`, and an independently supplied `isCurrentTeamMember`. Set `signIn` and optional `selfSession` to the exact supplied origin and same auth instance. `close` must release owned key sources, sessions and Board resources. A failing constructor must clean up resources it acquired before returning.

This example opens and owns a local Board. `operator-authority.mjs` is **your already-authorized integration**, not a module supplied by this repository. It supplies TLS and Vercel client configuration, the installation and Board scope, the approved roster and space grants, and independent team evidence:
Place the config where Node can resolve the pinned `@vercel/board` package, such as an untracked module in this checkout. Keep secrets and private keys outside Git.

```js
import { randomBytes } from 'node:crypto';
import { board } from '@vercel/board';
import { local } from '@vercel/board/backend-local';
import { createLocalAuthLifecycle } from '/absolute/path/easy-board/dist/src/server/local-auth.js';
import { createVercelBrowserSignIn } from '/absolute/path/easy-board/dist/src/server/browser-sign-in.js';
import { DeskLocalBoard } from '/absolute/path/easy-board/dist/src/server/desk-routes.js';
import { createSelfSession } from '/absolute/path/easy-board/dist/src/server/self-session.js';
import {
  tls, clientId, clientSecret, scope, dataDirectory, approvedRoster, approvedSpaces,
  isCurrentTeamMember,
} from './operator-authority.mjs';

export default {
  port: 4443,
  tls,
  async compose(origin) {
    const now = () => Date.now() / 1000;
    const backend = local({ dir: dataDirectory });
    let sessions, login;
    async function close() {
      try { await login?.close(); }
      finally {
        try { sessions?.close(); }
        finally { await backend.close(); }
      }
    }
    try {
      const sdk = board({ backend });
      const deskBoard = new DeskLocalBoard(scope, sdk);
      // approvedSpaces: { id, title, actions, audience, approvers } per approved space.
      // The rights below describe the actual local source; they do not replace roster admission.
      const revision = deskBoard.revise(new Map(approvedSpaces.map(({ id, title, actions }) => [
        id, { title, rights: { ...scope, spaceId: id, actions } },
      ])));
      deskBoard.publish(deskBoard.registerPolicy({
        ...scope, roster: approvedRoster,
        spaces: approvedSpaces.map(({ id, audience, approvers }) => ({ id, audience, approvers })),
      }, revision));
      sessions = createLocalAuthLifecycle({
        ...scope, resource: 'local-desk-auth', incarnation: 1n,
        issuer: 'https://vercel.com', audience: clientId,
      }, now);
      login = createVercelBrowserSignIn({
        installation: sessions.binding, deskOrigin: origin,
        clientId, clientSecret, sealingKey: randomBytes(32), now, lifecycle: sessions.lifecycle,
      });
      return {
        routes: {
          auth: login.auth, signIn: login.signIn,
          selfSession: createSelfSession({ auth: login.auth, origin, now }), // Optional.
          // Omit commands for a read-only Desk. Both reads and writes must use this same SDK source.
          commands: { origin, source: sdk, auth: login.auth },
          board: deskBoard, currentAuthority: () => deskBoard.activePublication(),
          isCurrentTeamMember,
        },
        close,
      };
    } catch (error) {
      await close();
      throw error;
    }
  },
};
```

Before running this against real identity, the operator must provide all of:

1. An authorized Sign in with Vercel client with `client_secret_post`, its protected secret, and the exact accepted callback `https://127.0.0.1:4443/login/callback`. Confirm the provider permits that registration; the code does not register it, tunnel it or relax HTTPS. Issuer, authorization, exchange and remote JWKS endpoints remain fixed by the existing Vercel constructor.
2. An explicitly **local** Board SDK source and a registered `DeskLocalBoard` using it. Construct the SDK with `board({ backend: local(...) })`, not ambient `board()`/`BOARD_URL` or a hosted handle. Supply the actual source's approved current rights and policy, and withdraw/republish them when they change. Board remains the only task store. Keep Board files in an explicitly chosen local data directory.
3. A preapproved roster and exact space audiences, plus separate current team eligibility for the exact `(issuer, subject)` and installation. Login claims, roster presence, email and Board profiles are not that authority. The synchronous callback must return false for missing, expired, revoked or unverifiable evidence. No first-login administrator is created. The repository does not supply a real team-membership provider or deployer enrollment.

`createLocalAuthLifecycle` stores only login attempts and opaque-session records in memory. It checks all issuance deadlines against a finite, non-rewinding store clock. At most 1,024 attempts and 1,024 sessions are retained per store: when full, an insert reclaims expired rows or refuses without evicting live rows. Existing sessions can still rotate or sign out. Restart loses every session and pending attempt; a fresh correctly authorized login can work again. `close()` retires the instance. This is not a durable/shared store, restore mechanism or human-attribution journal.

`__Host-desk-login` and `__Host-desk-session` are host-wide cookies. A different loopback port does not isolate them: other HTTPS services on `127.0.0.1` can receive or overwrite them. Use a separate browser profile or cookie jar per independently provisioned Desk and keep unrelated HTTPS services out of that jar. Provision each Desk's auth, Board data and approved grants separately; do not rely on a different port to isolate provisioned environments.

Keep configuration, private keys and secrets outside Git. No fixture issuer, test cookie, user selector, identity fallback or provisioned credential is shipped by the start command. Real-provider and browser acceptance are separate from the local HTTP contract.

## What a signed-in user can do locally

The configuration above enables sign-in, current-session management and the create and reply commands permitted by the provisioned space rights. Omit `routes.commands` to serve reads only. Additional pages require their corresponding registration; a successful login by itself does not enable them.

| Where | Action and limit |
| --- | --- |
| `/entry` | Enter an approved space. Desk checks current team eligibility, the Desk roster, the space audience and registered rights. An authenticated user without an approved space does not gain one. |
| `/members/invitations` and `/invitations` | With the member workspace enabled, an administrator can issue or revoke a one-hour invitation. Only its intended current-team identity can accept. Acceptance adds a Desk role, not space access; Desk does not send email. |
| `/members/space-access` | A current administrator can edit an existing space's Desk audience and designated approvers. Removing audience access also removes that person's designation. This does not change Board or Slack grants or enable approval execution. |
| Space → **我的空间访问** | See your own Desk access and designation separately from the registered Board scope, without listing other members. |
| `/account/session` | Rotate or end this Desk session; other sessions and external sign-in remain unchanged. |
| `/account/notifications` | A rostered member can save or withdraw their own local preferences and preview the next 09:00 digest in their time zone. There is no scheduler or external delivery. |
| Home or request detail | With commands enabled, create a request or add a reply with up to 10 ordered attachments (1 byte to 4 MiB each). If the acknowledgement is lost, **检查原提交** checks the same submission ID without resending. |

An upload receipt confirms only that file. It does not confirm that the request or reply was posted. Keep the original page and files available. If **检查原提交** offers **继续原提交**, it can continue the same submission from the first untouched step.

The check requires the original page, the same still-authorized session and command owner, and an eligible target and any required prerequisites. If those inputs change, access is withdrawn, or a prerequisite is canceled, the outcome can remain unconfirmed even if the write landed. An unavailable or denied check does not prove there was no write. Do not resend or start a new action to recover it.

Register the member workspace with `DeskLocalBoard.registerMembers(...)` and pass the returned handle as `routes.members`. Use the same installation, origin and session lifecycle as sign-in; register any settings owner before members. Supply the real SDK-backed command owner separately for writes. Administrative edits, preferences, offers and attempt recovery here are process-local. Board remains the only task store. Local posts use the configured Board SDK writer's actor, not the signed-in person.

## Board CLI exploration without Desk

The installed Board CLI can run its own ordinary local Board without a Desk login:

```sh
./node_modules/.bin/vb serve --no-inspect --no-open --dir /absolute/path/local-board-data
./node_modules/.bin/vb --url http://127.0.0.1:4100/api/board read dev
```

Run the second command in another terminal. `serve` binds loopback, writes Board data to the chosen directory and manages its own local OS-user credential. The flags prevent an inspector/browser launch; an explicit directory avoids its default `.board/`/`.gitignore` setup. Do not add proxy/tailnet/public-host options for this local workflow. This is **Board CLI, not Desk**: its local identity/token is not a Desk session, Vercel identity, membership proof or bootstrap administrator.

On Board 0.57.0, an authorized task owner's `vb tasks needs ID PREDECESSOR...` replaces the **entire ordered list**; `--none` clears it. A failed prerequisite does not release the dependent. `vb tasks reopen ID` returns the original failed task to the queue and retains its thread and replies. These are Board-owner commands, not Desk permissions, an automatic retry, or commands for approving or unblocking work.

## Focused local contract

After building, the local runtime and lifecycle contract is:

```sh
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 \
  node --test --test-concurrency=1 dist/tests/contract/local-entrypoint.test.js
```

It uses a test-only HTTPS issuer's real consent/code/token/JWKS endpoints and an application-owned standalone local Board backend. No live provider account or browser is used. The contract uses the callback session to create a request and reply, checks both against the configured SDK writer's actor through an independent Board handle, then withdraws team eligibility without revoking the session. It also checks session rotation/sign-out, origin mismatch and shutdown with disconnected in-flight work.

The local fixture does not verify a deployed Vercel project. Attribution to the actual deployed project and separately protected human attribution bound to the exact action remain external verification under [D25](docs/goals/board-desk.md#d25) and [X3](docs/goals/board-desk-delivery-evidence.md#5-external-evidence-and-material-choices).

## Updating third-party notices

After changing dependencies, run `npm ci`, then `npm run notices:generate`. Review the changes to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) alongside the lockfile. Run `npm run notices:check` to check the file without rewriting it. CI runs this check and `npm run test:notices` on pushes and pull requests.

The generator reads the installed packages offline. Board also ships bundled code, so a Board upgrade requires [reviewing its bundled components](docs/third-party-notices.md). Before distributing an image or archive, check what the artifact includes and carry the applicable notices with it.
