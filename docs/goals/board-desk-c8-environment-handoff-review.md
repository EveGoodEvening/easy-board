# C-8.a and environment self-check — independent handoff review

## C-8.a desktop AX evidence — GO (local)

`tests/e2e/dependencies.spec.ts:196–279` calibrates the visible dependency region and exact link in Chrome’s Blink AX tree. Each held Back/Forward sample opens a fresh `chrome://accessibility` document, asserts no pre-existing dump, and invokes Chrome’s tree control. An empty response or another document cannot pass: the dump must have the calibrated URL, generic title, process/RenderView-host pair and AX root ID. Trusted persisted events and foreground samples with the original `performance.timeOrigin` bracket the AX read while the server holds exactly one replacement GET. The same tree must omit the region, link and link name; Back then shows the updated title in a new document, and Forward returns the generic 404 after read withdrawal.

The final coordinator desktop TAP (`wjJsDX3Z`) passed both directions with distinct host/root pairs; the earlier `A2skJVbA` browser failure lacked the held AX response and is not acceptance evidence. The supplied server TAPs passed 8 dependency, 27 caller, 82 settings and 2 CLI tests; the final rename-space and filters browser leaves also passed. No regression found in this evidence.

## Environment self-check plan — NO-GO as written (verification gate only)

The design closes the four substantive findings: a side-effect-free lookup of the exact registered writer; a selected-only Board/name witness with a final original-cookie disclosure fence; validated permission observations kept separate from completed reads and unverified claims; and selectable, exact-space `post`/`label` repair handoff with a real reread, not an executed grant. The seams match the post-C-8 source: `desk-routes.ts:217–241` has the registration predicate ahead of owner allocation, and `:1486–1487,1612–1639` confirm why the diagnostic must bypass sibling acquisition and naming.

The literal commands in plan lines 105–106 disagree with line 103 and silently skip three required leaves. Add `^W\.spaces:` to the browser selector and add the `a held Board read distinguishes refreshed settings admission from actual withdrawal` and `current reply form, exact transport, route-first binding and no post-entry send as check` alternatives under their existing D-3.a and D20 prefixes. Pin the accepted C-8.a revision at implementation handoff; retain the conditional C-8.a and both K.cli consumers if shared detail/fixture behavior changes. Static review only; no reruns, implementation authorization, activation or hosted credit.
