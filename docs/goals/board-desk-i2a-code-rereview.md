# Board Desk I2a code rereview — round 2

**Verdict: Pass for the bounded I2a policy seam.** The [round 1 finding](board-desk-i2a-code-review.md#findings) is closed. No new Fix/Replan findings. Discards: none.

## Evidence

- Reviewed the final isolated worktree copies of `src/server/access.ts`, `src/server/config.ts`, and `tests/contract/access.test.ts` against `8d04555`, the round 1 review, and [P2 §3 I2a](board-desk-delivery-plan-review.md#3-independently-passable-local-sections-cut-i1-and-i2-here). The isolated checkout is at `8d04555`; all three reviewed files are untracked additions absent from that baseline.
- `tests/contract/access.test.ts:49–59` holds the eligible caller and grant scope fixed and uses single-action grants with the real `authorizeSpaceAction`. Create-only allows create and denies reply; reply-only allows reply and denies create. If either path checks the other action's grant, its own-grant allow assertion and opposite-grant deny assertion both fail. This is a static assessment; the test was not run.
- The final source preserves the round 1 policy semantics. `src/server/access.ts:46–95` binds a verified, team-eligible caller to the current installation, roster, and exact approved-space audience; actor assertions only narrow access. Board rights must match the tenant, installation, Board, exact space, and requested action. Approval also requires explicit approver membership. `access.ts:98–135` still requires current admin authority for roster edits, protects the last roster admin, and requires a currently valid, recipient- and installation-bound invitation from a current admin for acceptance. Denials retain the uniform `{ allowed: false }` shape. `src/server/config.ts:24–34` still requires authoritative current configuration and independent first-admin proof.

## Credit boundary

Static policy and test-source review only; no runtime gate credit. The [round 1 consumer provenance requirements](board-desk-i2a-code-review.md#provenance-requirements-for-consumers) still apply. No credit for provider identity or effective Board rights verification, first-admin provisioning, persistence or atomic invitation consumption, ownership or approval release, or enforcement at real read, command, stream, download, or serialization boundaries. No tests, browser, exploit replication, or provider calls. No changes to the isolated worktree, frozen I1b, or the ledger.
