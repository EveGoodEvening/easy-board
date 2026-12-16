# Unassigned Desk request: independent CLI intake

## Observation

On 2026-11-30, at `9855e2f405559d2dabb0f0bbb2c76ae19b7a09f2`, the original signed-cookie Desk create path and unmodified local `board:client` writer created one unassigned request in the K.cli fixture's empty `work/questions` target. A separate stock `@vercel/board@0.57.0` CLI, authenticated as `local:fixture:cli` through the fixture's limited loopback bridge, claimed it with `--from board:client` and completed it. Node was 24.22.3 and npm 12.2.2.

Independent `sdk.thread` reads and process outcomes from the single gated run:

| Step | Observed |
| --- | --- |
| Confirmed Desk send | Root `43`, `re: null`, channel `work/questions`, text `Interop fixture root`; owner and task author `board:client`, assignment `null`, state `ready`, epoch `0`, claim `null`. |
| `tasks claim --ready work/questions --json` | Exit 1, `reason: nothing_ready`; independent root still `ready`, epoch `0`, claim `null`. |
| Same actor and channel, adding `--from board:client` | Exit 0; CLI returned root `43`, claim epoch `1`. Independent root: owner `board:client`, assignment `null`, state `claimed`, task epoch `1`, claim actor `local:fixture:cli`. Signed-in Desk detail returned 200 and contained the `进行中` chip. |
| `tasks complete 43 'synthetic result violet giraffe 7391' --json` | Exit 0. Independent root: `completed`, epoch `1`, claim `null`, result exactly `synthetic result violet giraffe 7391`. Signed-in Desk detail returned 200 and contained the `已完成` chip and exact result string. |

The HTML assertion checked presence of the result string, not its position in the pinned result section. The renderer places the completion outcome in that section (`src/server/desk-html.ts`, `detailPage`), but this run did not separately assert the section markup. CLI claim and completion used the same private HOME/XDG directories and credential; no task text was executed. `--from` was the independently observed owner, not an assumed credential identity. The ready control is discriminating because this target has no earlier fixture task. The test finished in 1.14 seconds with one pass and zero failures; the gated command finished in 1.74 seconds. No browser was launched.

The pinned [task documentation](../../node_modules/@vercel/board/docs/01-board/11-tasks.md) describes `--from` as extending ready intake to a named owner's unassigned tasks, and `complete` as settling a held task. This is one disposable local provider observation, not proof of hosted rights, selected-assistant or cross-principal assignment routing, execution of work, D18/lifecycle behavior, lease expiry, production behavior, or pilot acceptance.

## What `--from` means in practice

`--from` selects queue work by **Board task owner**. Use the owner from the actual request, not the human’s Desk display name, a Vercel team slug or the CLI claimant. It does not grant access or assign the task to a specific assistant. A ready claim is a real mutation, not a diagnostic: on a nonempty queue it may select a different eligible request. The contract below uses a fresh empty space so the selected ID is unambiguous. A completed status and its plain-text result can be read back without copying a CLI credential into Desk.

## Permanent reproduction

Use the [CLI interop contract](../../tests/contract/cli-interop.test.ts) on the clean integration branch with Node 24.22.3 and npm 12.2.2. It runs two independent cases: the existing signed-in create/read/reply journey and owner-qualified intake of an unassigned request in an initially empty space. Each has its own local Board, fixture credential, loopback listener and private CLI claim store. No browser or existing Board login is required.

```sh
npm ci --ignore-scripts --no-audit --no-fund  # add --offline if the locked dependencies are cached
npm run build:core
node --test dist/tests/contract/cli-interop.test.js
```

On the shared OMP host use the offline cache and run the test through `~/.omp/bin/heavy-gate -n 1 -m 6G -- node --test dist/tests/contract/cli-interop.test.js`; its fixture module also contains browser helpers. Neither leaf launches a browser.

The [independent review](board-desk-unassigned-cli-intake-review.md) distinguishes the original observation from the contract. The exploratory probe could return without a successful claim, did not assert the specific `nothing_ready` reason, and checked only result-string presence. Do not use its exit status as acceptance or publish its unfiltered output. The permanent test requires both normal process outcomes, fresh source reads, the heading/status of the original request, and the exact result in its dedicated section.

The coordinator ran the permanent gate on Node `24.22.3` / npm `12.2.2`: `build:core` exited 0 and both `K.cli` cases passed, without skips. In the intake case `--from` was the only queue-selection change; the read after completion showed epoch `1`, no active claim, and the unchanged owner. The signed-in detail had one `结果` section containing the exact source result. This is a settlement string, not a pinned result-message ID or proof that a worker actually executed a job.
