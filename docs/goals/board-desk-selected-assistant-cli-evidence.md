# Selected profile: authenticated local CLI intake

## Result

On 2026-11-30, the pinned `@vercel/board@0.57.0` stock CLI, through the authenticated loopback HTTP transport on one disposable in-memory Board, successfully claimed a ready task assigned at creation to the selected profile of the same fixture principal. The baseline and selected identities were each independently read back from their CLI posts. The independent local SDK thread read confirmed the same root, owner, assignment, claim actor, and task epoch as the CLI claim. The CLI's claim JSON puts the epoch in `claim.epoch`; the independently read task puts it in `task.epoch`, not `task.claim.epoch`.

This complements rather than overturns [the in-process local handle mismatch](board-desk-selected-assistant-spike-evidence.md): that test's `as('selected')` yielded colon-form `board:client:selected`, while this authenticated HTTP path produced plus-form `local:fixture:owner+selected`. This is local provider capability only, not D18, hosted authorization, a shipped selector, cross-principal access, lease expiry, reclaim, task execution, or worker behavior. No foreign actor, hosted provider, or non-loopback network was used. The credential was random for this run and authenticated to one fixed owned fixture principal; no profile identity was injected by the bridge.

The [pinned SDK reference, `as`](https://unpkg.com/@vercel/board@0.57.0/docs/04-reference/02-board.md) explicitly distinguishes these actor forms. In the [Desk–CLI regression](../../tests/contract/cli-interop.test.ts) the Desk writer is the in-process `board:client`; in **this** experiment the creator is the authenticated HTTP caller `local:fixture:owner`. They use the same kind of Board, not the same writer identity. This experiment alone does not justify enabling an assistant selector in Desk.

## Reproduce

In a disposable checkout at `7b7404b41ffcdb4cfef611be2a0e14038eca46aa`, with Node 24.22.3 and the lockfile cached offline, run the block as one shell script:

```sh
set -eu
npm ci --offline --ignore-scripts --no-audit --no-fund
probe=$(mktemp ./.selected-cli.XXXXXXXX.mjs)
trap 'rm -f -- "$probe"' EXIT
cat > "$probe" <<'EOF'
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { board } from '@vercel/board';
import { local } from '@vercel/board/backend-local';

const deadline = 5000, basePath = '/api/board', principal = 'local:fixture:owner';
const token = randomBytes(32).toString('base64url'), bearer = `Bearer ${token}`;
const scratch = await mkdtemp(join(tmpdir(), 'selected-cli-'));
const backend = local({memory:true});
let sdk;
const pending = new Set();
const bridge = createServer({requestTimeout:deadline, connectionsCheckingInterval:1000}, (req,res) => {
  const path = req.url ?? '';
  if (path !== basePath && !path.startsWith(basePath + '/')) { res.writeHead(404).end(); return; }
  if (!sdk || req.headers.authorization !== bearer) { res.writeHead(401).end(); return; }
  const job = (async () => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks), headers = new Headers();
    for (const [name,values] of Object.entries(req.headersDistinct)) for (const value of values ?? []) headers.append(name,value);
    const response = await sdk.fetch(new Request(`http://127.0.0.1:${bridge.address().port}${path}`, {
      method:req.method, headers, ...(body.length ? {body} : {}), signal:AbortSignal.timeout(deadline)
    }));
    res.writeHead(response.status,Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
  })().catch(() => { if (res.headersSent) res.destroy(); else if (!res.destroyed) res.writeHead(500).end(); });
  pending.add(job); void job.then(() => pending.delete(job));
});
bridge.setTimeout(deadline);
try {
  for (const dir of ['home','config','cache','data','state','cwd','tmp']) await mkdir(join(scratch,dir),{mode:0o700});
  bridge.listen(0,'127.0.0.1'); await once(bridge,'listening');
  const url = `http://127.0.0.1:${bridge.address().port}${basePath}`;
  sdk = board({backend, url, basePath, authenticate:({credential}) => credential === token ? {id:principal,kind:'person',handle:'fixture-owner'} : null});
  const env = {BOARD_URL:url,BOARD_TOKEN:token,HOME:join(scratch,'home'),TMPDIR:join(scratch,'tmp'),XDG_CONFIG_HOME:join(scratch,'config'),XDG_CACHE_HOME:join(scratch,'cache'),XDG_DATA_HOME:join(scratch,'data'),XDG_STATE_HOME:join(scratch,'state'),NO_COLOR:'1'};
  const vb = resolve('node_modules/@vercel/board/dist/cli.mjs');
  const cli = args => new Promise((resolve,reject) => execFile(process.execPath,[vb,...args,'--json'],{cwd:join(scratch,'cwd'),env,timeout:deadline,killSignal:'SIGKILL',maxBuffer:65536},(err,out) => {
    if (err) return reject(new Error(`vb ${args[0]} failed (${err.signal ?? err.code ?? 'unknown'})`));
    try { resolve(JSON.parse(out)); } catch { reject(new Error('invalid CLI JSON')); }
  }));
  const show = (name,value) => console.log(name,JSON.stringify(value));
  const baseline = await cli(['post','identity','baseline']);
  const selected = await cli(['post','identity','selected','--as','selected']);
  const baselineRead = (await sdk.thread(baseline.message.id)).message;
  const selectedRead = (await sdk.thread(selected.message.id)).message;
  show('baseline',baselineRead.by); show('selected',selectedRead.by);
  assert.equal(baselineRead.by.actor,principal);
  assert.equal(selectedRead.by.actor,`${principal}+selected`);
  assert.deepEqual(baselineRead.by,baseline.message.by); assert.deepEqual(selectedRead.by,selected.message.by);
  assert.equal(selected.message.by.principal,principal);
  const created = await cli(['tasks','create','assigned','assigned request','--for','selected']);
  const root = created.task;
  show('created',{id:root.id,by:root.by,task:root.task});
  assert.equal(root.task.owner,principal); assert.equal(root.task.for,`${principal}+selected`); assert.equal(root.task.state,'ready');
  const claimed = await cli(['tasks','claim','--ready','assigned','--as','selected']);
  show('claim',{id:claimed.task.id,task:claimed.task.task,epoch:claimed.claim.epoch});
  const observed = (await sdk.thread(root.id)).message;
  show('thread',{id:observed.id,channel:observed.channel,re:observed.re,task:observed.task});
  assert.equal(claimed.task.id,root.id); assert.equal(observed.id,root.id);
  assert.equal(observed.task.owner,principal); assert.equal(observed.task.for,`${principal}+selected`);
  assert.equal(observed.task.state,'claimed'); assert.equal(observed.task.claim.actor,`${principal}+selected`);
  assert.equal(observed.task.epoch,claimed.claim.epoch);
} finally {
  try {
    if (bridge.listening) { const closed = new Promise((resolve,reject) => bridge.close(e => e ? reject(e) : resolve())); bridge.closeAllConnections(); await closed; }
    await Promise.all(pending);
  } finally { await backend.close(); await rm(scratch,{recursive:true,force:true}); }
}
EOF
node "$probe"
```

The script gives each CLI process a 5-second deadline and a 64 KiB output limit, uses a scrubbed environment and private temporary home, joins the CLI children and HTTP forwarders, then awaits the public backend `close()`. That is not proof of a transitive SDK drain. The recorded probe ran with a 45-second outer deadline and finished in 1.50 seconds. IDs, port, credential and lease timestamp vary; neither the credential nor the claim secret is printed.

## Paired sanitized output

```text
baseline {"actor":"local:fixture:owner","principal":"local:fixture:owner","profile":null}
selected {"actor":"local:fixture:owner+selected","principal":"local:fixture:owner","profile":"selected"}
created {"id":"5","by":{"actor":"local:fixture:owner","principal":"local:fixture:owner","profile":null},"task":{"state":"ready","owner":"local:fixture:owner","by":"local:fixture:owner","for":"local:fixture:owner+selected","epoch":0,"blocked":null,"result":null,"reason":null,"needs":[],"claim":null}}
claim {"id":"5","task":{"state":"claimed","owner":"local:fixture:owner","by":"local:fixture:owner","for":"local:fixture:owner+selected","epoch":1,"blocked":null,"result":null,"reason":null,"needs":[],"claim":{"actor":"local:fixture:owner+selected","until":"2026-11-30T03:56:19.431Z"}},"epoch":1}
thread {"id":"5","channel":"assigned","re":null,"task":{"state":"claimed","owner":"local:fixture:owner","by":"local:fixture:owner","for":"local:fixture:owner+selected","epoch":1,"blocked":null,"result":null,"reason":null,"needs":[],"claim":{"actor":"local:fixture:owner+selected","until":"2026-11-30T03:56:19.431Z"}}}
```

The first two lines are thread reads of the two ordinary CLI posts, checked against their returned `by`. `created` is `vb tasks create assigned "assigned request" --for selected`; `claim` is `vb tasks claim --ready assigned --as selected`. `thread` is a separate `sdk.thread` on the same Board after the CLI claim. CLI commands also pass `--json`.
