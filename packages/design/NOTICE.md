# Attribution notice

Some methods of the UI check were newly written for Pitter after reading the npm package `oh-my-design-cli` 2.0.6 of oh-my-design (https://github.com/kwakseongjae/oh-my-design). No code was copied as is.

| Borrowed method | Original file |
| --- | --- |
| The criteria for whether the page scrolls sideways and whether text is cut by more than 6px | `test-v2/tools/render-integrity.mjs` |
| The rule that reports line breaks in the middle of a Korean word | `skills/hangul/scripts/render-check.mjs` |

The measurement engine does not import brand material, skill texts, agent roles or hooks. The separate offline reference data is described below. The criteria for contrast and target size come from WCAG 2.2.

```
MIT License

Copyright (c) 2026 oh-my-design

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```


## Offline UI and UX references

The [offline guides](../../docs/ui-ux/README.md) and `references/ux-data.json` include token summaries, Korean explanations, rule identifiers and examples derived from the following MIT sources. The MIT permission and disclaimer above apply to each source with the copyright lines below. Keep these notices with redistributed copies. Company names, trademarks and designs belong to their respective owners. Inclusion does not imply endorsement.

| Source and revision | Scope | Copyright |
| --- | --- | --- |
| [kwakseongjae/oh-my-design](https://github.com/kwakseongjae/oh-my-design/tree/52afddb/web/references) `52afddb` | 621 design summaries and token statistics | Copyright (c) 2026 oh-my-design |
| [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/tree/6ee57c6) `6ee57c6` | UX and app guidance, QuickRef | Copyright (c) 2024 Next Level Builder |
| [cuellarfr/design-skills](https://github.com/cuellarfr/design-skills/tree/7e25e66) `7e25e66` | Heuristics, patterns and UX laws | Copyright (c) 2026 Carlos C. |
| [RoleModel/skills](https://github.com/RoleModel/skills/tree/6ca3ab2) `6ca3ab2` | Code mapping and review outline | Copyright (c) 2026 Rolemodel Software |
| [ilyapavlov/ux-heuristic-review-skill](https://github.com/ilyapavlov/ux-heuristic-review-skill/tree/abf2533) `abf2533` | Review questions, scoring and structure | Copyright (c) 2026 Ilya Pavlov |
| [vercel-labs/web-interface-guidelines](https://github.com/vercel-labs/web-interface-guidelines/tree/434b7f9) `434b7f9` | Interface rules and anti-patterns | Copyright (c) 2025 Vercel Labs |
| [antfu/skills](https://github.com/antfu/skills/tree/c35a558/skills/web-design-guidelines) `c35a558` (history checked at `33347c7`) | Historical link to the Vercel guidelines | Copyright (c) 2025-PRESENT Anthony Fu |
