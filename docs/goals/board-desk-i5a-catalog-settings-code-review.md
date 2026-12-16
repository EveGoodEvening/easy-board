# I5al.ca — independent A-only code review

**Hold A.** Static review of the four-file diff against `9929425`, applying the [accepted replan](board-desk-i5a-catalog-settings-replan.md) and its [independent rereview](board-desk-i5a-catalog-settings-replan-rereview.md). Resolve the findings before the focused gate. No test execution, C/catalog credit, or SDK/provider evidence.

## A2 — source replacement leaves fresh attempts admissible under the old binding

The [fixture's current-attempt inspector](../../tests/support/space-settings-fixture.ts#L143) compares the attempt's captured `source` to `sourceRegistration`. However, [`register`](../../tests/support/space-settings-fixture.ts#L175) always pairs the latest `sourceRegistration` with the original `binding` and authority snapshot. After `replaceSource`, a fresh registration therefore passes that inspector while retaining the original component source, principal and grant. S's [`reserve`](../../src/server/space-settings.ts#L368) matches the original `binding`, and `currentAuthority` checks only that unchanged binding. The checked source identities are not required to describe the same source. The held replacement tests cover invalidation of an existing attempt only.

Bind the live source registration to the component's exact source and grant; do not admit a new registration on the old component after its source is replaced. Add a fresh-attempt control after replacement with otherwise-live writer/reader and policy, and a positive control under the correctly bound source.

## A1 — absence ordinals are not bound to a coverage registration

[`readSpaceSettings`](../../src/server/space-settings.ts#L285) records a counter from the coverage object but does not retain that object's identity. [`dispatch`](../../src/server/space-settings.ts#L481) compares that counter with the current interval's `readBaseline`. S permits a different interval after a settled pre-effect fault; if the construction owner also replaces the coverage record, the counters are from different domains. A genuine, still-current S observation from the old coverage can pass the new interval's ordinal fence without any new independently authorized read. The fixture uses stable coverage buckets, so the reacquisition test only distinguishes two intervals on one counter.

Bind each retained observation to the exact coverage registration that provided its ordinal and match it to the dispatch interval. Alternatively, enforce stable coverage identity in the seam itself. Discriminate old versus fresh independent observations following a legitimate unsent reacquisition, including a coverage-record replacement if that is supported.

## A2 — registered intent is not frozen at registration

[`register`](../../tests/support/space-settings-fixture.ts#L175) freezes the outer record but retains the supplied `value` and its nested template by reference. A mutable value of the accepted shape can change between registration and [`reserve`'s parse](../../src/server/space-settings.ts#L379); S then allocates for the changed intent rather than the original immutable attempt. The [preallocation test](../../tests/contract/space-settings.test.ts#L579) parses the draft into a separate frozen object before registration, then mutates the original draft after reserve. That mutation does not exercise the registered input.

Validate and retain an immutable value at registration; keep S's owned staging at reservation. Test mutation of the actual data supplied to registration between registration and reserve, and independently read back the original full value and preallocated ID.

## A3 — closure while actual preparation remains pending is not exercised

The [pre-effect test](../../tests/contract/space-settings.test.ts#L644) shows pending work after a wrapper result, but leaves the attempt open. The [closure test](../../tests/contract/space-settings.test.ts#L803) closes only after `inspect` reports `spent`, when the synchronous transition has already settled. Neither would catch a close implementation that prematurely reports settlement for, or drops ownership of, a still-held preparation.

Close while the real before-effect hook is held. Verify owner-only accounting still reports `preparing` with `closed: true`, retain the actual operation through release and settlement, then independently verify absence and no continuation. Keep the existing after-effect closure discriminator for the disclosure veto.
