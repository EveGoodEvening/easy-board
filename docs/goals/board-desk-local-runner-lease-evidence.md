# EV06.lease: local stock-runner investigation

## Result: no heartbeat-loss evidence

The attempted observation did **not** establish a qualifying `task.renewed` event within the 25-second startup/renewal budget. It did not perform a post-renewal stop, ready read, expiry observation, or successor claim. No observer branch was reached. This is a failed observation, not evidence that the stock runner failed to renew: the observer's comparison required strict JavaScript equality of the two event `by` values, which would reject separately decoded objects even if they represented the same actor. The discarded event stream was not retained, so whether such a renewal occurred is unknown.

The installed `@vercel/board@0.57.0` task documentation says `vb tasks run` renews at one third of the lease; normal child exit settles the task, and SIGINT/SIGTERM release it. Those are documented behaviors, not established by this attempt.

## Actual invocation and observations

A fresh official in-memory `local({ memory: true })` backend was bound to one `board()` instance. A private `127.0.0.1` listener on an OS-selected port forwarded requests to that instance's public `board.fetch` handler, with a newly generated temporary bearer credential. The CLI and its worker received a clean environment with private HOME and XDG directories. No remote endpoint or existing user Board was used.

The process invocation was equivalent to:

```text
node <installed @vercel/board vb binary> tasks run <owned-root-id> --lease 30s -- node <private temporary worker.mjs>
```

The worker was a Node process with no subprocesses, a PID marker, and a 75-second self-exit timer. The independent local SDK observer read the exact created root and its earlier ordinary reply before the CLI was started. A request to the private bridge without the temporary bearer received HTTP 401. These observations do not establish hosted authorization or independently authenticated hosted principals.

The first scratch script failed at parse time with `SyntaxError: Unexpected token 'else'`; exit 1, before any Board or child process was created. The corrected scratch script reported `matching renewal not observed` at 25,182 ms and exited 1. It did not log the event payloads or establish the old actor, epoch, or deadline.

## Ownership and teardown limitation

The runner was spawned as this experiment's own detached child. On the observation failure, cleanup sent SIGKILL **to that direct child PID**, and joined it; its observed exit was `code: null, signal: SIGKILL` at 25,209 ms. This was cleanup, not proof of expiry. The PID/group verification was placed after the renewal assertion and therefore had not run. Consequently cleanup did **not** establish the worker's identity or join it, and did not prove that the whole process group exited. This fell short of the requested verified-group-only stop discipline. The worker's 75-second self-exit timer was intended to bound any surviving worker; the investigator waited another 55 seconds after the command returned, but did not independently verify its exit. The listener was closed, pending bridge calls drained, the in-memory backend closed, and both private scratch directories removed. No credentials or configuration were retained.

No claim is made about a lease expiry, preservation after a successor claim, transport interruption, hosted runtime, deployment, Desk rendering, or production authorization. A future attempt must verify the owned worker and process group before any cleanup signal, compare actor identities by their documented value rather than object identity, retain only sanitized event facts, and join both owned processes on every path.

## EV06.runner-stop corrective attempt: not run

No second expiring-lease workflow was started. The failed observation above remains the only run and is not a product blocker.

The missing capability is a **verified experiment supervisor**, not a demonstrated lack of Linux kernel support. The stock Node process API available here does not expose `pidfd_open`; Python exposes `os.pidfd_open`, `os.waitid`, and `os.P_PIDFD`. Those API-presence checks do not establish a working subreaper, authenticated worker handshake, or an independently joinable worker on every setup-failure path. No ready supervisor was established for this attempt. In particular, a worker PID marker or a socket handshake alone would not guarantee that a worker spawned before the handshake can be identified and joined if setup fails. No historical PID was inspected or signaled.

The next attempt needs a runnable supervisor that establishes containment **before** spawning the CLI: register and verify Linux child-subreaper status, spawn only the fresh CLI, and reap all descendants adopted from it. Use a private per-run IPC endpoint and nonce to bind the no-child worker's handshake to the owned launch; record and verify the worker's process identity, start time, and process group against that launch before observing renewal. The supervisor must retain verified process handles and bounded cleanup and join paths even if spawning, handshake, or observation fails; do not signal an unverified PID or process group. A handshake is not a substitute for collecting an adopted worker that exits before connecting.

After that prerequisite is implemented and independently checked, use a fresh in-memory Board and loopback bridge with a clean private environment. Create one root and an earlier reply, and capture the independent claim's epoch, deadline, and normalized documented actor/principal/profile strings. Observe events for that exact root; compare scalar identity values, the epoch, and the renewed deadline against the independent claim, not decoded object identity. Record only sanitized event names and matched scalar epochs and ordering. Only after a real matching renewal, abruptly stop the verified owned runner without a normal release, join both CLI and worker and drain bridge work, then independently read ready state, the ordered expiry of the exact old epoch, a higher successor epoch, and the unchanged root and earlier reply. Bound each stage and close the listener, backend, handles, and private scratch in `finally`.

This is a scoped procedure, not a fully reproducible executable recipe: the verified supervisor and its failure-path checks have not been supplied or run. No renewal, expiry, successor, or hosted behavior is claimed by this corrective attempt.

## EV06.runner-stop: standalone Linux containment preflight

The following credential-free, disposable preflight **passed** on this host. It registered and read back child-subreaper status, obtained pidfds for a fresh session leader and its worker, verified their parent/group/start-time fields while both were alive, killed only the verified direct child through its pidfd, and reaped that child and its naturally exiting adopted worker before `ECHILD`. The worker had no children. This establishes kernel support for the exercised happy path, not a guarantee for every failed setup path.

Complete executed recipe (the temporary directory is private and removed afterward):

```sh
d=$(mktemp -d); chmod 700 "$d"; export D="$d"
cat > "$d/proof.py" <<'PY'
import os,sys,ctypes,signal,subprocess,time,select
libc=ctypes.CDLL(None,use_errno=True)
def prctl(op,arg):
 if libc.prctl(op,arg,0,0,0)!=0: raise OSError(ctypes.get_errno(),os.strerror(ctypes.get_errno()))
v=ctypes.c_int(); prctl(36,1); prctl(37,ctypes.byref(v)); assert v.value==1
r,w=os.pipe(); os.set_inheritable(w,True)
worker='import os,time; os.write(int(os.environ["FD"]), (str(os.getpid())+"\\n").encode()); time.sleep(2)'
parent='import subprocess,sys,os,time; subprocess.Popen([sys.executable,"-c",sys.argv[1]],pass_fds=(int(os.environ["FD"]),)); time.sleep(10)'
env=dict(os.environ,FD=str(w)); p=subprocess.Popen([sys.executable,'-c',parent,worker],env=env,pass_fds=(w,),start_new_session=True); os.close(w)
try:
 assert select.select([r],[],[],5)[0], 'handshake timeout'
 pid=int(os.read(r,100)); pf=os.pidfd_open(p.pid); wf=os.pidfd_open(pid)
 def stat(pid):
  s=open('/proc/%d/stat'%pid).read(); a=s[s.rfind(')')+2:].split(); return int(a[1]),int(a[2]),int(a[19])
 pp,pg,ps=stat(p.pid); wp,wg,ws=stat(pid)
 assert wp==p.pid and pg==p.pid and wg==pg and ps and ws
 signal.pidfd_send_signal(pf,signal.SIGKILL); reaped={}
 while True:
  try:
   i,status=os.waitpid(-1,0); reaped[i]=status
  except ChildProcessError: break
 assert set(reaped)=={p.pid,pid}; assert os.WIFSIGNALED(reaped[p.pid]) and os.WTERMSIG(reaped[p.pid])==signal.SIGKILL; assert os.WIFEXITED(reaped[pid])
 print('PASS subreaper set/get; pidfds; parent/worker ownership, group and start time; parent SIGKILL; worker natural exit; both reaped; ECHILD')
finally:
 os.close(r)
PY
python3 "$d/proof.py"; rc=$?; rm -rf "$d"; exit "$rc"
```

Observed: `PASS subreaper set/get; pidfds; parent/worker ownership, group and start time; parent SIGKILL; worker natural exit; both reaped; ECHILD`.

The recipe is a happy-path proof, not a safe general-purpose supervisor: its exception path does not drain the spawned processes. No second Board workflow was started on this basis; guaranteed owned teardown on all setup and observation paths remains unproved. No additional renewal, expiry, ready, successor, or retained-history evidence was collected.
