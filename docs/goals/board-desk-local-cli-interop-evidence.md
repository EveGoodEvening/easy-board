# Local Desk–CLI interoperability spike

Checkpoint: `ad4ac1eff9` on `t3/local-dependency-validator`. Observed 2026-11-30 on Linux x64, Node `v24.22.3`, npm `12.2.2`, locked `@vercel/board` `0.57.0`. Dependencies were installed with `npm ci --offline --ignore-scripts --no-audit --no-fund`; `npm run build:core` succeeded. The package declares the `vb` executable as `dist/cli.mjs` and documents `local()` plus `board.fetch` as a local dev-server arrangement. This is not a hosted or deployed Board test.

## Result

A **single in-memory `local()` Board** was held by the probe process. The real Desk `LocalRequestPreparation` used a local `.as('desk-local')` handle on that Board, with the existing signed fixture-login/auth lifecycle pattern. Its real preparation and receipt path confirmed a task. Separate stock `vb` OS processes then read that canonical ID and posted one ordinary reply through that Board's `fetch`. Finally, the real Desk `readLocalBoardSpace` adapter, `projectBoardSpace` projector and `presentRequest` presenter consumed the original local Board handle, not a remote SDK cast to a trusted local capability. No browser or rendered Desk surface was exercised.

Paired observations (irrelevant fields omitted; IDs and timestamps are actual for this run):

| Step | Observed |
| --- | --- |
| Desk prepare | `prepared`, submission ID `46e3cfe9-63ba-4ee3-8246-32c72f343ba8` |
| Desk submit/receipt | `confirmed`, `id` and `rootId` `2`, owner `board:client:desk-local`, command `vb read '2'` |
| Independent `vb read 2 --json` | exit 0; root `id: "2"`, `channel: "work"`, `text: "Interop fixture root"`, `re: null`, task `state: "ready"`, owner `board:client:desk-local`; `replies: []` |
| Independent `vb reply 2 'Interop CLI reply' --json` | exit 0; `outcome: "posted"`, message `id: "5"`, `re: "2"`, text `Interop CLI reply`, actor `local:fixture:cli` |
| Independent Desk read and projection | request `2`, title `Interop fixture root`; ordered entries `[{id:"2",kind:"requirement",text:"Interop fixture root"},{id:"5",kind:"reply",text:"Interop CLI reply"}]` |
| Presenter, not rendered UI | timeline has the same root then reply IDs and text; status `待接单` |
| SDK corroboration | `thread(2)` returned exactly one reply, `{id:"5",re:"2",text:"Interop CLI reply"}` |

The initial empty CLI read, the new CLI reply's ID and association, and the later exact Desk timeline and SDK thread jointly establish same-instance data flow and one observed reply effect. The CLI actor differs from the in-process Desk writer. There was no separate cross-store control. This shows compatibility for this exact local fixture, not production identity or authorization, recovery, scheduling, lifecycle, exclusion, restore, or any D18 property.

The Node HTTP adapter below only translates Node HTTP requests/responses to the documented `board.fetch`; it does not implement Board semantics. It binds an ephemeral port on `127.0.0.1` and mounts under a 192-bit random path. It uses an unconditional **fixture-only** Board authenticator, so the random URL is a bearer capability, not an OS-enforced process-private channel: another local process able to discover that URL could access it while it is running. CLI processes get the URL via their stripped environment, not arguments; same-user process inspection remains a limitation. Do not use this fixture as a security boundary or expose it beyond loopback. The private temporary HOME, XDG directories and cwd contain no user credentials; neither child inherits ambient environment or falls back to a hosted Board because `BOARD_URL` is explicitly set. Server close, local backend close, and joined child processes ran before private scratch removal. Shutdown is not evidence of any durable or lifecycle guarantee.

## Reproduction

Use the checkpoint in an isolated checkout. The first attempted run used an incorrect package subpath and failed before creating a Board; the run below uses the actual package export files. Output IDs, random path, port and timestamps vary. The script runs two independent real CLI processes and prints their full JSON; no secrets or paths are retained by the probe.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run build:core
work=$(mktemp -d); chmod 700 "$work"
mkdir -m 700 "$work/home" "$work/config" "$work/cache" "$work/cwd"
root=$PWD; nodepath=$(command -v node)
cat > "$work/probe.mjs" <<'EOF'
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const [root,home,node]=process.argv.slice(2),load=p=>import(pathToFileURL(root+'/'+p));
const {board}=await load('node_modules/@vercel/board/dist/index.node.mjs');
const {local}=await load('node_modules/@vercel/board/dist/backend-local.mjs');
const {createAuth}=await load('dist/src/server/auth.js');
const {LocalRequestPreparation}=await load('dist/src/server/board/local-requests.js');
const {readLocalBoardSpace}=await load('dist/src/server/board/local-reader.js');
const {projectBoardSpace}=await load('dist/src/server/board/read-model.js');
const {presentRequest}=await load('dist/src/domain/request-view.js');
const {mapAuthLifecycle}=await load('dist/tests/support/auth-lifecycle.js');
const path='/'+randomBytes(24).toString('hex')+'/api/board';
let sdk;
const server=createServer(async(req,res)=>{
  try {
    if(req.url!==path&&!req.url.startsWith(path+'/')) return res.writeHead(404).end();
    const chunks=[]; for await(const c of req) chunks.push(c);
    const body=Buffer.concat(chunks);
    const r=await sdk.fetch(new Request(`http://127.0.0.1:${server.address().port}${req.url}`,{
      method:req.method,headers:req.headers,...(body.length?{body,duplex:'half'}:{})
    }));
    res.writeHead(r.status,Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch(e) { console.error('bridge',e); res.writeHead(500).end(); }
});
await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
const url=`http://127.0.0.1:${server.address().port}${path}`;
const backend=local({memory:true});
sdk=board({backend,basePath:path,url,authenticate:async()=>({id:'local:fixture:cli',kind:'person',handle:'fixture'})});
const env={HOME:home+'/home',XDG_CONFIG_HOME:home+'/config',XDG_CACHE_HOME:home+'/cache',PATH:'/usr/bin:/bin',BOARD_URL:url,NO_COLOR:'1'};
async function cli(args) {
  return new Promise((ok,no)=>{
    const p=spawn(node,[root+'/node_modules/@vercel/board/dist/cli.mjs',...args],{cwd:home+'/cwd',env,stdio:['ignore','pipe','pipe']});
    let out='',err=''; p.stdout.on('data',x=>out+=x); p.stderr.on('data',x=>err+=x);
    p.on('error',no); p.on('close',code=>ok({code,out:out.trim(),err:err.trim()}));
  });
}
try {
  const installation={tenantId:'tenant',installationId:'desk',boardId:'local-board'};
  const identity={issuer:'https://issuer.example',subject:'ada'};
  const config={...installation,roster:[{identity,role:'member'}],spaces:[{id:'work',audience:[identity],approvers:[]}]};
  const rights=new Map([['work',{...installation,spaceId:'work',actions:['create','reply','read']}] ]);
  const source=sdk.as('desk-local'),publication=Object.freeze({source,config,rights});
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const kid='request-fixture',audience='desk-fixture',now=()=>1800000000;
  const jwks={keys:[{...publicKey.export({format:'jwk'}),kid,alg:'RS256',use:'sig'}]};
  const store=mapAuthLifecycle({...installation,issuer:identity.issuer,audience,resource:'request-fixture',incarnation:1n},now,{});
  const auth=createAuth({installation,issuer:identity.issuer,audience,now,jwks,lifecycle:store.lifecycle});
  const start=await auth.beginLogin(),enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const token=[enc({alg:'RS256',kid}),enc({iss:identity.issuer,sub:identity.subject,aud:audience,iat:now(),exp:now()+600,nonce:start.nonce})].join('.');
  const session=await auth.completeLogin(start.browserSession,start.state,()=>Promise.resolve(token+'.'+sign('RSA-SHA256',Buffer.from(token),privateKey).toString('base64url')));
  const credential={session:session.token,csrf:await auth.csrfToken(session.token,'create')};
  const requests=new LocalRequestPreparation(installation,source,{auth,publication:()=>publication,teamMember:()=>true});
  const draft={operation:'create',spaceId:'work',text:'Interop fixture root'};
  const prepared=await requests.prepare(credential,draft); console.log('prepared',JSON.stringify(prepared));
  const confirmed=await requests.submit(credential,prepared.submissionId,draft); console.log('confirmed',JSON.stringify(confirmed));
  const id=confirmed.id; if(!id) throw Error('no confirmed ID');
  const read=await cli(['read',id,'--json']); console.log('cli_read',JSON.stringify(read));
  if(read.code) throw Error('CLI read failed');
  const reply=await cli(['reply',id,'Interop CLI reply','--json']); console.log('cli_reply',JSON.stringify(reply));
  if(reply.code) throw Error('CLI reply failed');
  const rows=projectBoardSpace(await readLocalBoardSpace(sdk,{id:'work',title:'Work'}));
  console.log('desk_projection',JSON.stringify(rows));
  console.log('desk_presentation',JSON.stringify(rows.map(x=>presentRequest(x.request))));
  const detail=await sdk.thread(id);
  console.log('sdk_thread',JSON.stringify({root:detail.message.id,replies:detail.replies.map(x=>({id:x.id,re:x.re,text:x.text}))}));
} finally { await new Promise(ok=>server.close(ok)); await backend.close(); }
EOF
(cd "$work/cwd" && env -i HOME="$work/home" XDG_CONFIG_HOME="$work/config" XDG_CACHE_HOME="$work/cache" PATH=/usr/bin:/bin "$nodepath" "$work/probe.mjs" "$root" "$work" "$nodepath")
code=$?; rm -rf "$work"; exit "$code"
```

## Permanent regression: signed-cookie HTTP and stock `vb`

The [contract test](../../tests/contract/cli-interop.test.ts) starts an isolated Board and creates its own credentials. It does not read your Board or require a running Desk. After the locked install, run:

```sh
npm run build:core
node --test dist/tests/contract/cli-interop.test.js
```

On the shared OMP host, run the Node test under `~/.omp/bin/heavy-gate -n 1 -m 6G --`: the loopback support module also exports browser helpers, though this test launches no browser. The test obtains create permission from the signed-in Home page, requires the **first send** to confirm, runs two separate stock `vb` processes, and fetches the signed-in detail page. The rendered timeline must contain exactly the original requirement followed by the CLI reply. A separate SDK read checks the reply ID, author and thread association that the HTML does not expose. This covers local text interoperability, not hosted authorization or the dependency editor.
