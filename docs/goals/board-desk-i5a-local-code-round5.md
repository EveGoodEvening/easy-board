# I5al.p — independent static code review, round 5

**Converged for the coordinator gate. No actionable findings.** Reviewed the whole pure cut against `cdc1e38`: [`src/domain/setup.ts`](../../src/domain/setup.ts) and [`tests/unit/setup.test.ts`](../../tests/unit/setup.test.ts), both additions. Reviewed against [plan §2](board-desk-i5a-local-plan.md#2-pure-contracts-and-usetup-oracles), the [controlling pure-cut conditions](board-desk-i5a-local-plan-review.md#pure-cut--implementation-conditions), and [round 4](board-desk-i5a-local-code-round4.md). No I0, caller, route, or provider change in the cut.

## Round 4 controls close the discovery gap

The [positive baseline](../../tests/unit/setup.test.ts#L131-L142) omits both `expected.rootId` and `read.rootId`, keeps the exact live root, claim and work, and asserts state `claimed`, all three milestones observed and Home eligible (`working`). The variant with only the expected root omitted remains positive; a foreign read root and the absence of a live root still have separate negatives. All three new controls compare the entire returned object:

| Control | Expected result | Regression it detects |
| --- | --- | --- |
| [Competing claim root](../../tests/unit/setup.test.ts#L144-L148) | `created`: Created observed, Claim and Work unknown, Home false. | Only `claim.rootId` changes. With neither expected nor read root pinned, the claim still matches the read target and both read IDs. Removing only the discovered-root claim comparison admits the competing claim and enables Home; the unchanged work also matches the admitted run. |
| [Competing work root on the same run](../../tests/unit/setup.test.ts#L150-L154) | `claimed`: Created and Claim observed, Work unknown, Home true. | Only `work.rootId` changes. The claim, run, target and both read IDs still match. Removing only the discovered-root work comparison leaks Work without changing the legitimate handoff. |
| [Pinned expectation with omitted read root](../../tests/unit/setup.test.ts#L156-L158) | `unavailable`: all milestones unknown, Home false. | Only `read.rootId` is omitted; the pinned expectation and all facts remain exact. Treating the omitted read root as a wildcard in the expected-target comparison admits the read and projects `working`. |

These counterfactuals follow from the [expected-target and per-fact joins](../../src/domain/setup.ts#L52-L84); no mutation or test execution was needed. The earlier competing-root controls with a pinned read remain in place and exercise a different path.

## Prior dispositions and acceptance cases

- **Round 3 stays discarded.** The [combined `rootId` case](../../tests/unit/setup.test.ts#L113-L129) holds the expected root fixed and moves the read and all facts together. Dropping only the expected-target root comparison leaks Created even though the downstream comparisons still reject the foreign claim and work. The full `unavailable` assertion catches that leak. The broken result need not be `working`. The six other combined cases, read-only substitutions, and one-field per-fact cases still cover the independent target guard and both read IDs.
- The presenter and its assertions retain queued Created for waiting/ready; current claim or separately verified first claim; Home without work; and exact current-run work, including same-actor reclaim. Missing or nonpositive claim, work without claim, claim without root, contradictory claim state and noncurrent reads still deny unsupported handoff. Draft, no-write and uncertain attempts stay distinct. A receipt, same-copy scenario root, role/prose/timer, back, and skip cannot advance normal Home.
- The selector still intersects exact space and assistant IDs, raw state, and both canonical viewer fields over already-authorized rows. Literal result sets, isolated toggles, wrong issuer/subject, spoofed or missing creator, unmapped assistant, all seven raw states, `open`, `unknown`, and ready-empty selection retain their assertions. Selection preserves input order and row identity without changing I0 lanes or deriving authority.

Static review only. No checks run or evidence awarded here. After the separate coordinator gate, the ceiling is the named `EV02.local U.setup` observation and selection cases only—not whole `EV02.local`, catalog/recovery, live selection, Board authorization, or evidence of a real claim, run, or work source.
