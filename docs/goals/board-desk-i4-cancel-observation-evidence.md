# I4 candidate B: local cancel observation

On 2026-11-29, Node v24.22.3, npm 12.2.2, `@vercel/board` 0.57.0 from the lockfile. The public SDK was given an explicit disposable `local({memory:true})` backend per case. Each case had one fixture writer, one space and one root; no listener, hosted backend, credentials or external account. Both backends were closed. No executable probe or database is retained.

## Observation

The explicit cancel resolved successfully; its write response was discarded without inspection. The subsequent feed and current-thread reads were independent of that response. From checkpoint `3`, the feed returned exactly one event, at cursor `4`:

```json
{"type":"task.canceled","createdAt":"2026-11-29T02:08:06.243Z","payload":{"id":"2","thread":"d8a4da2e-cb81-4df5-bb73-e78111ac5051","reason":"fixture cancel reason","by":{"actor":"board:client:fixture","principal":"board:client:fixture","profile":null}}}
```

The independently read `thread("2").message` had channel `i4-observation`, ID `2`, the same thread UUID, `deleted: false`, and `task.state: "canceled"`, `task.reason: "fixture cancel reason"`. Its root `createdAt` was `2026-11-29T02:08:06.225Z`, distinct from the event time. The feed's optional envelope actor was also present; it was not needed to supply `payload.by`. The attached event message was not used as historical state.

Separate root-deletion control, fresh backend: checkpoint `3`, root `2`, thread `f5a037d5-098f-4058-a180-ee59a761cbec`. Deleting the root produced `task.canceled` at cursor `4`, event time `2026-11-29T02:08:06.258Z`, payload ID `2`, the same thread UUID, reason `deleted`, and `by` `{ "actor": "board:client:fixture", "principal": "board:client:fixture", "profile": null }`; then `message.deleted` at cursor `5`. The independently read current root was a tombstone (`deleted: true`), with canceled state and reason `deleted`. Thus a `task.canceled` event alone does not establish an explicit cancel call; even a reason string is not an operation identifier.

This is local single-writer observation, not proof of an authenticated Desk human, competing-decision uniqueness, negative/no-effect from nonterminal state, hosted ownership or recovery. Discarding a response after successful resolution is not a provider failure or unknown-commit test. No replay, claim/release, actor inference, competing decisions, scope or selector credit was attempted.

## Reproduction

In a disposable checkout with Node 24.22.3 and npm 12.2.2, install the locked dependencies (`npm ci --ignore-scripts --no-audit --no-fund`); package installation may use the npm registry. Run the following from the checkout root. The SDK calls use only the explicit memory backend; IDs, UUIDs and timestamps vary. The script removes its own temporary executable after Node exits.

```sh
cat > .cancel-probe.mjs <<'EOF'
import { board } from '@vercel/board';
import { local } from '@vercel/board/backend-local';
for (const mode of ['cancel', 'delete']) {
  const backend = local({ memory: true });
  try {
    const sdk = board({ backend }).as('fixture');
    const root = (await sdk.tasks.create('i4-observation', { text: 'fixture root' })).task;
    const checkpoint = await sdk.poll({ channel: 'i4-observation', last: 100, all: true });
    if (mode === 'cancel') {
      await sdk.tasks.cancel(root.id, 'fixture cancel reason'); // successful ACK deliberately discarded
    } else {
      await sdk.delete(root.id);
    }
    const feed = await sdk.poll({ channel: 'i4-observation', after: checkpoint.cursor, all: true, wait: 0 });
    const current = await sdk.thread(root.id);
    console.log(JSON.stringify({ mode, root: root.id, checkpoint: checkpoint.cursor, feed, current }));
  } finally { await backend.close(); }
}
EOF
env -u BOARD_URL -u BOARD_TOKEN -u BOARD_PROFILE -u VERCEL_AUTH_TOKEN -u VERCEL_OIDC_TOKEN node --no-warnings .cancel-probe.mjs
result=$?; rm .cancel-probe.mjs; exit "$result"
```

The first probe attempt rejected the checkpoint request with `400 invalid_request`: `last` cannot be combined with `wait`. It stopped before any cancel or deletion and closed the backend. The reproduction above removes `wait` from the checkpoint; its run exited 0 and produced the observations above. No cancel was retried.
