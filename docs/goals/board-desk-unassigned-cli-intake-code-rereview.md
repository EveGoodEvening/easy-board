# Unassigned Desk → stock CLI intake: static re-review

**Accept on static review. All three findings are closed in the final two-leaf `tests/contract/cli-interop.test.ts`.**

1. The signed-in detail check counts the renderer’s `section.panel.result.stack` containers before checking content. The claimed page must have none; the completed page must have exactly one containing the exact heading and settlement copy. Both status chips remain tied to the root heading (lines 199–204, 222, 230–232).
2. The no-`--from` control compares independent Board snapshots including the root version. The projection distinguishes literal `task.claim === null` in ready and completed states from the claim object with the distinct CLI actor (lines 193–220, 228–229).
3. Desk and CLI receipts share a parser that does not echo malformed input. Receipt predicates and projected comparisons use fixed failure messages rather than printing payloads or opaque IDs. The existing read/reply leaf still checks bridge denial, exact timeline order and independent reply identity (lines 27–50, 123–139, 157–189).

No runtime or CI run; execution remains with the coordinator.
