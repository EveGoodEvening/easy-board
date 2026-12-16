# I5al.p — independent static code rereview

**The implementation closes the round-one defect. Hold for one oracle gap before the coordinator gate.** Reviewed the whole pure cut against `cdc1e38`: [`src/domain/setup.ts`](../../src/domain/setup.ts) and [`tests/unit/setup.test.ts`](../../tests/unit/setup.test.ts), both additions. No other source or test changes in the cut. Compared with the [controlling pure conditions](board-desk-i5a-local-plan-review.md#pure-cut--implementation-conditions), [plan §2](board-desk-i5a-local-plan.md#2-pure-contracts-and-usetup-oracles) and the [round-one finding](board-desk-i5a-local-code-review.md).

## Exact current-read binding

[`FirstRequestInput`](../../src/domain/setup.ts#L15-L28) carries an independently admitted current read with its own registered source, tenant, installation, Board, space, submission, root if known, acquisition and revision. The [first join](../../src/domain/setup.ts#L52-L74) compares the read target with the server-bound expected target before projecting any fact; the [second join](../../src/domain/setup.ts#L59-L61) checks each fact against that read, including both read IDs. Equal acquisition and revision IDs do not rescue a wrong target. A known expected root must be present and match in the read; otherwise a live admitted root can supply the missing ID, which then constrains claim and work.

The [read-only substitutions](../../tests/unit/setup.test.ts#L113-L130) meet the specific round-one reproduction: each negative changes one read field, leaves both read IDs and the otherwise-positive facts unchanged, and expects all three milestones unknown and Home false. Each has a matched positive. The [per-fact cases](../../tests/unit/setup.test.ts#L62-L78) similarly isolate a field on one fact, including acquisition and revision, and assert which milestones survive.

## Finding: the expected-target join has no isolated negative

Every read-only substitution also puts the read at odds with **all three facts**, so the second join rejects them even if the expected-target comparison at [`setup.ts:72`](../../src/domain/setup.ts#L72) is deleted. The current tests catch the original implementation, but not an implementation that trusts an internally consistent foreign read and its facts. For example, with only the installation changed on the read **and** on the root, claim and work, both read IDs and the root/run still agree; without the first join that input would project all three milestones and authorize Home.

Keep the round-one read-only negatives. Add the complementary control: hold the expected target fixed, change the same single target field on the read and all three facts, preserve both read IDs and a matching claim/run, and assert the full `unavailable` result beside the fully matched `working` control. Use the target-field matrix so the only mismatching join in each case is read versus expected.

## Prior semantics

- Confirmed waiting/ready root gives Created only; receipts, the scenario example and pre-root outcomes do not give Created. Claim is an independent positive fact; separately verified first claim can support reload but cannot prove current work. Home requires a live root and claim, not work. Work needs the exact current claim/run, including same-actor reclaim, and a work-only mismatch leaves an otherwise valid handoff intact. Conflicting claim state suppresses claim/work and Home; explicit noncurrent reads suppress all milestones. No admission, reconciliation, ambient lookup or navigation was added.
- The selector still intersects exact canonical space and assistant, raw state and exact viewer issuer plus subject over already-authorized rows. Literal result IDs, order and row references cover the four-way intersection and one-toggle controls; absent creator and unmapped assistant remain visible when their filters are off. `open`, the seven concrete states, `unknown` and the unfiltered result are independent of I0 presentation. No selector caller or I0 change.

Static only; no checks run and no evidence awarded. After the oracle fix and coordinator gate, credit only the named `EV02.local U.setup` observation and selection cases. No whole `EV02.local`, catalog, recovery, live selector, Board authorization or real claim/run/work evidence.
