# Initial web bundle (#307)

[Documentation](../../docs/README.md) · [Implementation references](../../docs/README.md#implementation-references)

Measured on 2026-12-27 with Node 26.13.1 and Vite 8.4.4. The baseline was
`6b044d08` with the #328 translation modules applied. Both builds used
`PITTER_E2E_PORT=34307 pnpm --filter @pitter/web build`. Sizes below are
Vite's decimal kB, with gzip kB in parentheses. Totals sum rounded values.

| Output | Before | After |
| --- | ---: | ---: |
| Entry JS | 3,909.61 (1,244.39) | 1,855.14 (585.81) |
| Rolldown runtime | in entry | 0.77 (0.44) |
| English | in entry | 213.06 (64.02) |
| Korean | in entry | 248.14 (72.02) |
| Initial JS, English | 3,909.61 (1,244.39) | 2,068.97 (650.27) |
| Initial JS, Korean | 3,909.61 (1,244.39) | 2,104.05 (658.27) |
| Entry CSS | 604.27 (178.35) | 510.93 (161.61) |
| TerminalPane | in entry | 518.60 (143.58) |
| Markdown | in entry | 189.17 (57.85) |
| BrowserPane | in entry | 44.86 (12.56) |
| MailPane | in entry | 18.16 (6.52) |
| Videos | in entry | 7.63 (2.76) |
| SettingsDialog | in entry | 216.81 (57.53) |
| SettingsScreen | in entry | 7.50 (2.55) |
| KnowledgePane | in entry | 35.25 (10.75) |
| WorkflowEditor | in entry | 33.47 (10.40) |
| WorkflowScreen | in entry | 5.55 (2.09) |
| CodeEditor | 175.13 (56.59) | 175.19 (56.62) |
| addon-webgl | 112.94 (30.66) | 112.94 (30.66) |

Feature rows measure individual JS chunks. A tab can also request shared
chunks and CSS. The editor and WebGL addon already loaded dynamically.
The entry and terminal still exceed Vite's 500 kB warning threshold.

## Service worker installation

New workers activate immediately and claim open pages. When a worker replaces an
existing controller, the page offers to reload now or later. First installs and
language changes do not prompt. If a lazy import fails (including an old asset URL returning
HTML after deployment), the page offers to reload again. Reloads always require
a click to protect drafts and avoid offline reload loops.

Names below omit hashes. Each list includes both HTML routes. Asset totals
exclude HTML, fonts and subsequent runtime requests.

| Build | URLs | dist/sw.js precache | Assets, gzip kB |
| --- | ---: | --- | ---: |
| Before | 9 | /, /index.html, index.js, index.css, addon-webgl.js, browser.js, code-tokens.js, plugin-catalog.js, antigravity.svg | 1,513.55 |
| English | 6 | /, /index.html, index.js, index.css, rolldown-runtime.js, en.js | 811.88 |
| Korean | 6 | /, /index.html, index.js, index.css, rolldown-runtime.js, ko.js | 819.88 |

The worker gets the selected language in its registration URL. Hashed assets,
including editor chunks, use the existing cache-first route after installation.
Searching settings can fetch the second language for bilingual matching.

## Verification

- Followed static `imports` from Vite's entry output and checked `moduleIds`.
  Only the entry and Rolldown runtime were statically reachable. xterm, the
  Markdown renderer, CodeMirror, the listed panels and both message tables
  were outside that graph.
- Run `PITTER_E2E_PORT=34307 pnpm --filter @pitter/web e2e:pwa` with a fresh
  browser context. The production tests check initial requests on a desktop
  with no restored tabs, opening mail and terminal tabs, language switching,
  dictionary download failure, cache contents and offline reloads.
  Restoring an open panel can request its chunk immediately.
