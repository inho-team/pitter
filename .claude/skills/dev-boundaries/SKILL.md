---
name: dev-boundaries
description: Decide where code goes in the Pitter monorepo and keep module boundaries intact — apps, the packages, server/src folders and their allowed import direction, the connections/browser name pairs, new packages, new server folders and CLI parity. Use before adding a file, folder, package, dependency edge, route or screen feature.
---
<!-- Generated mirror of .agents/skills/dev-boundaries/SKILL.md. Edit the canonical file and run node scripts/lint-agent-skills.mjs --write. Do not edit. -->

# Module boundaries

The workspace is 3 apps (`apps/`) and 17 packages (`packages/`). Most boundary rules are enforced by scripts, so a wrong placement fails `pnpm lint` rather than review. Choose the place before you write code.

## When to use

- Adding a file, folder, package, export or cross-package import.
- A change touches both a `packages/<domain>` package and a `packages/server/src/<domain>` folder.
- Adding a route, store, session or service under `packages/server/src`, or moving or renaming a package.
- Adding a screen feature (needs a command and a product skill).

## Workspace map

| Path | Role | Workspace deps |
| --- | --- | --- |
| `apps/desktop` | Electron window, server startup, remote mode, tray, updates | app-core, design, game-unity, protocol, qa-engine, server |
| `apps/web` | React + Vite UI for desktop and browser clients | app-core, core-runtime, game-unity, protocol, qa-engine, recovery, scene |
| `apps/mobile` | Expo native app (iOS and Android) | app-core, core-runtime, protocol, recovery |
| `packages/server` | HTTP/WS services, SQLite storage | browser, connections, core-runtime, daemon, design, game-unity, mail, protocol, recovery, scene |
| `packages/protocol` | Zod schemas, message unions, API types, server-text i18n | none |
| `packages/cli` | `pitter` commands and product skills `pitter-*` | design, protocol |
| `packages/browser` / `packages/connections` | CDP / SSH·SFTP·Drive primitives, no server state | protocol |
| `packages/daemon`, `app-core`, `core-runtime`, `recovery` | local terminals/helper; shared client logic, runtime utilities, error recovery | protocol |
| `packages/mail`, `scene`, `game-unity`, `design`, `qa-engine` | mail, Three.js scenes, Unity, layout/text/contrast checks, screen checks | protocol (qa-engine also browser, design, recovery) |
| `packages/screen-mac`, `control-windows`, `video-engine` | Swift screen helper, Rust Windows helper, Rust video engine (13 crates) | — |
| `engine` | trading engine, Rust workspace (3 `pitter-trade-*` crates) | — |

Each package name is `@pitter/<folder>` except `engine/` and `apps/*`.
`docs/development.md#repository-layout` is the human table; `node --test docs/entry-guides.test.mjs` fails when a workspace folder is missing from it.

## Hard rules

- No import cycles anywhere (`oxlint import/no-cycle` + `scripts/lint-cycles.mjs`, including type-only and dynamic imports).
- `apps/web` never imports `@pitter/mobile`; `apps/mobile` never imports `@pitter/web`; `packages/app-core` imports neither. Enforced by oxlint `no-restricted-imports` and `lint-cycles.mjs`.
- In `apps/mobile`, do not import `react-native` `Modal` directly (except `src/ui/app-lock.tsx`); use `CoveredModal`.
- Except `@pitter/server` and `@pitter/qa-engine`, packages depend only on `@pitter/protocol` (`@pitter/cli` also on `@pitter/design`). Share code in the lowest package that already has the dependency.
- Code both web and phone need goes to `@pitter/protocol`, `@pitter/app-core` or `@pitter/core-runtime`, never one app importing the other.

## packages/server/src folder direction

`scripts/lint-server-folders.mjs` is the rule. Base (usable everywhere): `diagnostics`, `shared`, `storage` (`storage` keeps the synchronous DB by design). Top (wiring only): `app/` and `index.ts` — `app` may import any folder, nothing but `index.ts` imports `app`, `index.ts` may use anything. `ALLOWED` has 31 folders; each lists what it may import besides base.

Compact view (besides base): `hosts` → live, projects, knowledge · `goals`, `schedule` → hosts · `terminals` → hosts, projects · `workflows` → teams, projects · `callers` → hosts, agents · `agents` → hosts, terminals · `git` → projects, hosts, terminals, agents · `computer` → hosts, callers · `github` → remote · `scenes`, `design`, `capture` → browser · `teams` → goals, live · `kibitzer` → teams, tasks, channels · `tasks` → projects, hosts, callers, agents, teams · `external-assistants` → tasks, teams, remote · `channels` → hosts, callers, tasks, workflows, teams, agents, projects · `cli` → terminals, projects, hosts, callers, browser, connections, computer, video, scenes, design, capture, teams, goals, tasks, channels, remote, trading. The rest (`live`, `projects`, `devices`, `browser`, `connections`, `trends`, `trading`, `video`, `game`, `knowledge`, `mail`, `remote`) have no outgoing edges.

Read the script for the exact list before editing. A new folder starts with base imports only and must be added to `ALLOWED` in the same PR; an import outside the table fails, and a cycle in the table fails even if each edge looks allowed.

## Name pairs: packages/connections vs server/src/connections, packages/browser vs server/src/browser

Both names exist in two layers. Do not create a third folder or merge a pair; pick by what the code needs (no Hono, no SQLite, no sessions in the package).

| Concept | Shared primitives | Server domain |
| --- | --- | --- |
| Connections (SSH, SFTP, Drive, DB) | `packages/connections`: `ssh-link.ts`, `host-key.ts`, `sftp-files.ts`, `remote-files.ts`, `drive-files.ts`; exports `.`, `./drive`, `./ssh`, `./files` | `packages/server/src/connections`: `connection-routes.ts`, `connections-store.ts`, `ssh-links.ts`, `ssh-session.ts`, `remote-sessions.ts`, `transfers.ts`, `db-routes.ts`, `drive-routes.ts`, … |
| Browser (CDP) | `packages/browser`: `cdp.ts`, `page.ts`, `tree.ts`, `pick.ts`, `keys.ts`, `in-page.ts`, `measure*.ts` | `packages/server/src/browser`: `browser.ts`, `browser-routes.ts`, `browser-sessions.ts`, `browser-agent.ts`, `browser-history.ts`, … |

- Protocol/transport logic that only talks to a remote system (ssh2, CDP) → `packages/<domain>`. Anything touching routes, the store, other server folders, devices, permissions or sessions → `packages/server/src/<domain>`.
- `server/src/browser` and `server/src/connections` currently have no outgoing edges besides base. If a feature needs another server domain, add the edge to `ALLOWED` explicitly rather than deep-importing.
- Import the narrow subpath (`@pitter/connections/ssh`, `/files`, `/drive`) instead of the barrel when the server path does not need the driver, so the server startup graph does not load unused dependencies.

## New package checklist

- `packages/<kebab-name>/package.json`: `"name": "@pitter/<kebab-name>"`, `"private": true`, `"type": "module"`, `"exports"` → `./src/index.ts` (`lint-cycles` and api-schema discover entries through `exports`), `scripts.typecheck` (`tsc --noEmit -p .`) and `scripts.test` (`vitest run`); `tsconfig.json` extends the base.
- Add it to `docs/development.md#repository-layout`, run `node --test docs/entry-guides.test.mjs`, and update `pnpm-lock.yaml` with `pnpm install`.

## New screen feature checklist (CLI parity)

- Command in `packages/cli`; product skill `packages/cli/src/skills/pitter-<name>.md` plus `packages/cli/stubs/pitter-<name>/SKILL.md`.
- In `scripts/cli-parity.json` add the call under `calls` with a `user` or `screen` reason, or leave it under `todo` while unbuilt.
- Product skills are `pitter-*` and install to `~/.agents/skills`; repo dev skills are `ui-copy` or `dev-*`. Never give a repo skill a `pitter-*` name.

## Forbidden

- A new server folder without an `ALLOWED` row; an import edge outside the table or closing a cycle.
- `apps/web` ↔ `apps/mobile` imports or `@pitter/mobile`/`@pitter/web` from `packages/app-core`.
- Creating `packages/x` and `server/src/x` where an existing pair covers the name.
- Moving a package without updating `docs/development.md` and the layout test.

## Verify

```sh
node scripts/lint-cycles.mjs
node scripts/lint-server-folders.mjs
pnpm lint
node --test docs/entry-guides.test.mjs
pnpm test:affected --dry-run
```
