# Review UI and UX offline

[Documentation](../README.md) · [Build and maintain Pitter](../README.md#build-and-maintain-pitter)

Open either local HTML file in a browser. Both guides include their own data, styles and scripts. Searching works offline. Following an external source link requires a connection. The scorecard saves entries in the browser, so keep private content out of notes.

- [Design tokens](omd-ui-ux-encyclopedia/index.html) covers 621 companies and 77 terms. Try the [Toss detail view](omd-ui-ux-encyclopedia/index.html#company/toss).
- [UX principles](ux-principles-encyclopedia/index.html#principles) searches 548 entries. Try `focus` or `대비`. The [machine-readable data](../../packages/design/references/ux-data.json) matches the embedded JSON.
- [Attribution and licensing](../../packages/design/NOTICE.md) lists upstream revisions and rights. These are snapshots from December 27, 2026. References to build scripts in the guides describe the original authoring folders. The repository contains the finished guides only.

## Compare a screen with Pitter

1. Open [Pitter DESIGN.md](../../DESIGN.md) beside the company view. Match the theme, component, state and role. For a primary action on a dark background, compare `color.dark.accent.fill` and `color.dark.accent.on` as a pair with the reference action and label colors.
2. Record the actual computed pair, the Pitter tokens and the reference values in separate columns. Check the screen with `pitter design check`. Use Pitter tokens for recommendations. A different brand's palette is an example, not a pass criterion.
3. Read `pitter skills get pitter-ux-review` for qualitative review. Include direct evidence and check a 390 px viewport. The report outline is editable. Mark unobserved states as unverified.

When replacing a snapshot, update its source notices and run `pnpm --filter @pitter/design test` to check counts and data parity.

The five UX source records cover Next Level Builder, Carlos C., Rolemodel Software, Ilya Pavlov and the historical antfu/skills reference to Vercel Labs. See the [MIT notices](../../packages/design/NOTICE.md) for both Vercel and the historical reference, plus oh-my-design.
