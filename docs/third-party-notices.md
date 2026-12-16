# Maintaining third-party notices

[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) is the generated file to include with a distribution of these dependencies. Keep upstream license and notice files intact. Check the contents of the actual distribution separately, especially any Node runtime, base image, development tools, fonts or other assets added during packaging.

## Routine dependency changes

Run `npm ci`, `npm run notices:generate` and `npm run notices:check` from the repository root. Review the diff alongside `package-lock.json`. The generator reads each non-development package at its locked path, including nested versions. It collects conventional license, copyright and notice files at package roots. It groups identical text after normalizing line endings and trailing whitespace.

The generator runs offline and uses only Node built-ins. An unexpected package layout, missing license, or platform-specific package absent from the installation needs review. Check for bundled code, additional notices in subdirectories and inline attributions when adding a dependency. A package manifest alone cannot identify all of these.

[Supplementary credits](../scripts/package-attributions.json) associate inline source attributions with specific versions. For example, Zod credits a [Stack Overflow answer](https://stackoverflow.com/a/3143231) for its date-time expression, Valibot for a checksum and Jaen for a traversal pattern. The credits describe the sources identified in the corresponding modules. Recheck the upstream comments and licenses when changing those versions.

## Reviewing a Board upgrade

The [Board 0.57.0 build](https://github.com/vercel/board/blob/34d0f584f9446b05d3afbfa73c696e1bf31c043d/packages/board/tsdown.config.ts) embeds server code and builds the browser inspector separately. The [reviewed inventory](../scripts/board-notices.json) records the npm archive integrity, upstream commit, inspector SHA-256 digests and license texts. CI checks the pin and installed inspector files. Routine builds do not download Board's build tools.

1. Match the new npm archive to its release source and inspect the bundling configuration. Use a disposable checkout of that source with the upstream lockfile and package manager.
2. In the upstream `packages/board/tsdown.config.ts`, import the [collection plugin](../scripts/collect-board-inspector.mjs) as a default import by absolute path and add it to the inspector's `page.plugins` array. Preserve any other plugins. Build the inspector with its original production options. The collector writes `dist/inspect/inspector-notices.json` into that checkout.
3. Compare every emitted JavaScript file with the same file in easy-board's installed `node_modules/@vercel/board/dist/inspect`. Resolve differences before using the candidate inventory. The collector groups package roots for modules with nonzero rendered length and reports virtual modules for separate review.
4. Use the candidate's `inspector` and `groups` as a starting point. Check virtual modules, inline notices and bundled server modules against their actual source files. Retain the additional texts and identify any gaps in `note`. Update `version`, `integrity` and `commit` with the reviewed inputs.
5. Regenerate the notices and run `npm run test:notices` and `npm run notices:check`. Review the version, license and attribution changes together.

## Review of Board 0.57.0

Both inspector files matched the npm package byte for byte. The build contained 85 third-party packages plus Rolldown's runtime. The inventory includes Rolldown 1.2.12's own license and third-party credits, the inline path-browserify and Node notices from `vfile/lib/minpath.browser.js`, and the Feather terms in Lucide's license.

The server bundle embeds parts of [experimental-a2 0.24.0](https://registry.npmjs.org/experimental-a2/0.24.0). Its npm archive matched the integrity in [Board's lockfile](https://github.com/vercel/board/blob/34d0f584f9446b05d3afbfa73c696e1bf31c043d/pnpm-lock.yaml). The manifest declares MIT. The archive lacks a package-wide MIT file and copyright line, so the inventory includes the [standard MIT terms](https://opensource.org/license/mit) without assigning a copyright holder. Confirm the attribution upstream before redistributing this component. The archive's separate Apache-2.0 notice concerns an AI module outside the Board server chunks inspected here.
