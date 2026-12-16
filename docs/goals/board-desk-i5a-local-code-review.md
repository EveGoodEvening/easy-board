# I5al.p — independent static code review

**Hold on one exact-context defect.** Reviewed both additions, [`src/domain/setup.ts`](../../src/domain/setup.ts) and [`tests/unit/setup.test.ts`](../../tests/unit/setup.test.ts), absent from `cdc1e38`, against [plan §2](board-desk-i5a-local-plan.md#2-pure-contracts-and-usetup-oracles) and the [controlling pure-cut conditions](board-desk-i5a-local-plan-review.md#pure-cut--implementation-conditions).

## Finding: a current read from the wrong scope is indistinguishable

[`ReadIdentity` and `FirstRequestInput.read`](../../src/domain/setup.ts#L10-L22) carry only string acquisition and source-revision IDs; neither the type nor its contract binds that pair globally to one registered source and scope. [`matchesBinding`](../../src/domain/setup.ts#L48-L54) compares the fact’s source and scope with `expected`, and compares its two read IDs with `read`, but never compares the current read’s own source and scope with `expected`. If a different registered source or installation supplies a current read with the same pair of scoped IDs, an otherwise-positive root, claim and work from the original read still give three observed milestones and `homeEligible: true`. The existing [one-field fact mismatches](../../tests/unit/setup.test.ts#L61-L77) and [noncurrent-read controls](../../tests/unit/setup.test.ts#L112-L116) cannot detect that substitution.

Scope the current read to the exact registered source and target, or supply an opaque globally unique context binding with an explicit issuer/scope invariant. Check that binding before projecting milestones. Add a negative that swaps only the current read’s scope, retaining identical read IDs and otherwise-positive facts; assert no observed milestones and no Home eligibility. Keep the matched current read as its positive control.

## Otherwise aligned

- Created requires a live bound root after a confirmed attempt; receipt, scenario example and pre-root outcome are not Created. The claim is independent of root status alone; a separately verified first claim can support reload, but not current work. Work requires a positive current claim and the exact run, including same-actor reclaim. Home needs matching Created and claim, not work; work mismatch alone does not revoke otherwise-supported Home. Explicit stale, rebuilding, conflicted, unavailable and revoked reads suppress all otherwise-positive facts.
- The generic selector takes ordered authorized rows compatible with `RequestSnapshot`, a separate canonical viewer, and normalized predicates. It preserves order and original row references, intersects exact space and assistant IDs with raw state and exact issuer plus subject, and leaves unmapped/missing evidence visible when its filter is off. The four-way positive and one-toggle-at-a-time literal sets isolate the near misses; the raw-state cases cover open, every concrete state, unknown and unfiltered.

Static review only; no checks executed or evidence awarded. The ceiling is the named `EV02.local U.setup` observation and selection cases, not whole EV02.local, Board authorization, a real claim/run/work source, or any live selector.
