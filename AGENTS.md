# Pitter agent rules

Single source of truth for every coding agent on this repository. Codex reads this file directly. Claude Code reads it through the `@AGENTS.md` import in [CLAUDE.md](CLAUDE.md), which adds only Claude Code specifics.

Pitter is a local-first app for working with AI bots in chat. Start with the [first chat](README.md#start-your-first-chat) and [documentation index](docs/README.md). Keep planned [trading workflows](docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md) separate from [implemented crates](engine/ARCHITECTURE.md).

Each desktop can [run a server or connect to one](docs/desktop.md). A phone uses one registered server at a time. Each server has its own SQLite database. Optional [computer sync](docs/peer-sync.md) shares selected records. Processes, permissions, and credentials stay local.

## Before you start

- Run `git config core.hooksPath .githooks` once per clone. Without it a commit or push runs no guard and no affected tests. Claude Code also gets `scripts/agent-guard.mjs` from `.claude/settings.json`; Codex and people rely on the git hooks. Never bypass hooks with `--no-verify`, `git commit -n` or `-c core.hooksPath=...`; `AGENT_GUARD_SKIP=1` is for an emergency explained in the commit or PR only.
- Fetch `origin/main`, then read `git log` and the recently merged PRs. If a change already resolves the issue, skip duplicate work.
- Read this file fully, then open only the skill for your task. Do not load every skill.

## Skills

Shared repo skills live once under `.agents/skills/<name>/SKILL.md`. `.claude/skills/<name>/SKILL.md` is a generated mirror: never edit it; edit `.agents/skills` and run `node scripts/lint-agent-skills.mjs --write`. Product skills for the Pitter app (`packages/cli/src/skills/pitter-*.md`, installed to `~/.agents/skills`) are a different system; do not reuse their names for repo skills.

| Task | Skill |
| --- | --- |
| Text the user sees, ko/en copy, inline colors, phone UI conventions | [ui-copy](.agents/skills/ui-copy/SKILL.md) |
| Where code goes: apps, packages, server folders, connections/browser name pairs, CLI parity | [dev-boundaries](.agents/skills/dev-boundaries/SKILL.md) |
| Checks to run, lint ratchets, commit and PR, docs, coverage, merge cleanup | [dev-verify-pr](.agents/skills/dev-verify-pr/SKILL.md) |
| Secrets, blocked files, migrations, SSH host keys, trust boundaries | [dev-security](.agents/skills/dev-security/SKILL.md) |
| Trading engine (`engine/`) and video engine (`packages/video-engine/`) | [dev-rust-engines](.agents/skills/dev-rust-engines/SKILL.md) |

## Issues and pull requests

- Before starting new work, check `git log` on the latest `origin/main` and review recently merged PRs. If a change already resolves the issue, skip duplicate work.
- For each issue a PR resolves, include `Fixes #<issue-number>` in the PR body so GitHub closes it on merge. Use `Refs #<issue-number>` for partial work that leaves the issue open.
- If a PR has been continuously in GitHub's `DIRTY` state (merge conflicts) for more than 48 hours, rebase it, split it into smaller PRs, or close it before adding any new features.
- Until the 2027-03-01 launch, avoid new features unless they address P0, P1, or security issues. At least one of every three consecutive PRs merged into `main` must fix a bug, address security, refactor code, or improve tests. Check the two most recent merges before choosing the next PR.
- Pull requests use `.github/PULL_REQUEST_TEMPLATE.md`: `Closes #<n>` or `Refs #<n>`, the change type, every self-check item (write `N/A` only where it does not apply), and the checks you actually ran with results. Report an unverified platform and a remaining failure separately.
- External contributors propose the change in an issue first and open a PR only after a maintainer agrees in that issue ([contributing guide](docs/contributing.md)).

## Language

- Keep the [Korean guide](README.md) and [English quick start](README.md#english) in the same README. Update both in the same change when setup, chat, or contribution instructions change. Share the installer table and link to GitHub Releases for current builds. Check both sets of links and match translated actions to the locale tables.
- Outside those localized sections, use English for code, comments, tests, error messages, docs, commit messages, and pull requests.
- Outside the README, Korean is allowed only in the Korean locale tables (such as `apps/web/src/i18n/ko.ts`) and in code, data, or tests that must handle Korean input. Keep those strings as small as the case needs.
- A message that the server words for the screen also needs its Korean line in `packages/protocol/src/i18n`. The web and phone apps look it up when their language is Korean. The CLI and logs stay in English.
- Older files still contain Korean and are being translated package by package. Keep new Korean text within the exceptions above. When you change a Korean comment or message, translate it.

## Secrets and personal data

This repository is public. Treat every pushed commit as permanently published.

- Never commit API keys, tokens, passwords, pairing codes, private keys, signing files, `.env` files, or user databases.
- Never put real names, emails, usernames, home directory paths, device names, private hosts, or private IP addresses in code, tests, docs, logs, screenshots, commit messages, or pull requests. Do not commit original screenshots.
- Use obvious placeholders: `me@example.com`, `/Users/me`, `192.0.2.1`, `example.ts.net`.
- Read secrets from environment variables, the OS keychain, or the user data folder. Never log them or include them in error messages.
- Before you commit, review the staged diff and run `gitleaks git --staged --redact`. CI scans the whole history. Add an exception to `.gitleaks.toml` only for a value you have confirmed is not a secret.
- If a secret is exposed, tell the maintainer at once so it can be revoked. Deleting it in a later commit is not enough. Do not repeat the value in an issue, a pull request, or a chat.

The guard list, released migrations, SSH host keys and trust boundaries are in the [dev-security](.agents/skills/dev-security/SKILL.md) skill.

## Names

- Use `Pitter` in UI text, the app name, and icons.
- Names in code (`@pitter/*` packages, types, functions) are `pitter` too. On a branch that split off before this change, run `node scripts/rename-internal.mjs`, commit, and then merge main.
- The command is `pitter`, skills are `pitter-*`, environment variables are `PITTER_*`, and the message marker is `[pitter]`. Keep accepting the `krill` command, `KRILL_*`, `krill: 끝냄`, and the old cookies so that existing installations keep working. Do not rename `krill.mjs` inside the bundle sent to other devices.
- The app identifier is `dev.pitter.desktop`, the data folder is `Pitter`, the keychain name is `Pitter 2` (never shown on screen), and the database is `pitter.db`. The first launch copies the `krill` folder. Files locked with the keys of the old names (`Pitter`, `krill`) are resealed with the new key, and then the old keychain items are deleted. Do not delete the old folder.
- The daemon (`dev.krill.daemon`), `krill Screen`, the folders of both daemons, and the command folders on other devices (`krill-cli`, `krill\cli`) are still `krill`. Installations and permissions depend on these names, so change them only by passing the [upgrade and rollback checks](docs/identifier-compatibility.md) for the stages in the [internal rename design](docs/superpowers/specs/2026-12-24-pitter-internal-rename-design.md).

## Repository layout

Use the [repository layout](docs/development.md#repository-layout) to locate packages. Update that table when a package moves or changes responsibility; `node --test docs/entry-guides.test.mjs` fails while the table and the workspace disagree.

## Where code goes

Except `@pitter/server` and `@pitter/qa-engine`, packages depend only on `@pitter/protocol` (`@pitter/cli` also on `@pitter/design`); only the apps pull the client packages. `scripts/lint-cycles.mjs` and oxlint `import/no-cycle` reject cycles.

| Kind of code | Place | Never |
| --- | --- | --- |
| Zod schemas, message unions, protocol types, server text for screens | `packages/protocol` | UI or Node-only dependencies |
| Client logic shared by web, phone and desktop | `packages/app-core`, `packages/core-runtime`, `packages/recovery` | importing `@pitter/web` or `@pitter/mobile` |
| React and Vite UI | `apps/web` | importing `@pitter/mobile`; hex/RGB/HSL literals in inline styles |
| Expo native app | `apps/mobile` | importing `@pitter/web`; `react-native` `Modal` directly (use `CoveredModal` from `src/ui/app-lock`) |
| Electron window, server startup, tray, updates | `apps/desktop` | server domain logic |
| HTTP/WS routes, SQLite storage, sessions | `packages/server/src/<folder>` | a folder without an `ALLOWED` row in `scripts/lint-server-folders.mjs`; `app`/`index.ts` are wiring only; `diagnostics`, `shared`, `storage` are the base |
| CDP page primitives, SSH/SFTP/Drive primitives (no server state) | `packages/browser`, `packages/connections` | routes, stores or sessions |
| Browser domain, connections domain (routes, stores, sessions) | `packages/server/src/browser`, `packages/server/src/connections` | a second folder for the same name; server code in the packages |
| Commands and product skills for bots | `packages/cli` (`src/skills/pitter-*.md` + `stubs/<name>/SKILL.md`) | a screen feature without `scripts/cli-parity.json` |

The folder direction table, new-package checklist and CLI parity steps are in the [dev-boundaries](.agents/skills/dev-boundaries/SKILL.md) skill.

## Code

- TypeScript `strict`. Lint with oxlint, format with prettier, test with vitest.
- [Set up the checks](docs/development.md#run-checks) and use `pnpm test` during development. Before committing, run `pnpm check:static` and let the [pre-commit hook](.githooks/README.md) run affected tests. If the hook is not installed, run `pnpm test:affected --staged` after staging. All checks must pass. CI runs the full `pnpm check`.
- Keep provider response formats inside server adapters. Report unsupported messages without exposing secrets.
- When you add a screen feature, add its command and skill too, and record it in `scripts/cli-parity.json`. Without a command, give the reason under `user` (only the user may do it) or `screen` (it has no meaning outside the screen), or list it under `todo` if it is not built yet.
- A route on the phone listener answers only if `packages/server/src/app/phone-surface.json` lists it. Add a line there only when every paired phone should reach the route.
- A link that came from a message, a page, a terminal or a bot is opened only through `externalUrl` in `@pitter/protocol/external-url`: `openLink` in the web app, `openExternalLink` in the desktop app. Do not call `window.open` or `shell.openExternal` with such a link directly. A call site that opens a screen of the operating system lists that scheme itself, such as `['ms-settings:']`.
- Changing a Zod schema in `packages/protocol` can break released clients. Run `pnpm api:schema --check`; breaking changes against `packages/protocol/schema/released.json` fail CI. Regenerate with `pnpm api:schema`; `--release` only at release time.
- Text the user sees follows `DESIGN.md` section 6 and the [ui-copy](.agents/skills/ui-copy/SKILL.md) skill.

### Synchronous fs in the server

A synchronous `fs` call blocks the event loop for every other request in flight. `pnpm lint` counts the synchronous `node:fs` calls per file in `packages/server/src` against `scripts/sync-fs.json`. A file may shrink but never grow, and a new file must use `node:fs/promises`. Run `node scripts/lint-sync-fs.mjs --ratchet` after removing calls. Route a call that must stay synchronous through `packages/server/src/diagnostics/sync-fs.ts` so its blocking time is measured, raise that file's number by hand, and give the reason in the pull request description. `packages/server/src/storage` keeps a synchronous database by design.

### Lint limits

`pnpm lint` checks file length, function length, and complexity against the ceilings in `scripts/lint-limits.json`. Run `node scripts/lint-limits.mjs --ratchet` (or `--prune`) after reducing violations. Both commands lower ceilings and drop obsolete entries. New violations fail.

The same step checks Rust file length and `clippy::too_many_lines` exceptions in `packages/video-engine` against `scripts/video-engine-limits.json`. Run `node scripts/lint-video-engine.mjs --ratchet` after reducing them. Raise a number by hand only with the reason in the PR description.

It also counts, per file under `src`, reads of `process.env` and values written into SQL text against `scripts/source-counts.json`. Read a new variable in the package's `src/env.ts`, which is not counted ([the daemon's](packages/daemon/src/env.ts) is the example), or take the environment as a parameter. Bind SQL values with `?`, and pass a table or column name through [`identifier()`](packages/server/src/storage/identifier.ts). Run `node scripts/lint-source-counts.mjs --ratchet` after removing some.

If an existing exception must grow, run `node scripts/lint-limits.mjs --raise '<exact key>'` and include a separate line in the PR description starting with `--raise <exact key>: ` followed by the reason. Each approved increase requires removing another exception in the same PR. CI checks committed ceilings against the base commit and enforces the production and combined test and script caps in [the lint rules](scripts/lint-limit-rules.mjs). Keep the kind field generated from the file path. Use `node --test scripts/lint-limits.test.mjs` to check the matching rules.

## Checks by change

| Change | Run before you finish |
| --- | --- |
| Any code | `pnpm check:static`, then `pnpm test:affected --staged` (after staging) |
| Rules, skills, docs, guides | `node --test "scripts/*.test.mjs" "docs/**/*.test.mjs"` and `pnpm lint` |
| `packages/protocol` schemas | `pnpm api:schema --check` |
| `packages/server` | `pnpm --filter @pitter/server test` (affected tests run automatically) |
| `engine/` | `pnpm check:engine` |
| `packages/video-engine/` | in that folder: `cargo fmt --all --check`, `cargo clippy --locked --all-targets --target-dir out/target -- -D warnings`, `cargo test --release --locked --target-dir out/target`; `node --test packages/video-engine/scripts/notices.test.mjs` |
| Before every commit | review the staged diff and `gitleaks git --staged --redact` |

Details, ratchets, coverage and PR steps are in the [dev-verify-pr](.agents/skills/dev-verify-pr/SKILL.md) skill.

## Commits

- Commit format: `type(scope): summary`, in English.

## Independent operation

- Keep source references and MIT notices in `packages/core-runtime/PORTS.md` and the relevant package notices.
- Test with isolated Pitter profiles. Never touch live Pitter or Orca sessions. Create disposable repositories, worktrees and terminals for conformance tests and clean them up afterward.
- Cleanup scripts print their targets before deleting. Delete only when the id ends with the test path and it is not the main worktree.

## Processes

- To stop a local server or process, check the listening port, PID, and command, then send SIGTERM to that PID only. Do not use `pkill -f`, `killall`, or `lsof -ti:<port> | xargs kill`.
- Build the app you install on a Mac with `pnpm --filter @pitter/desktop dist`. It must be signed with a Developer ID so that reinstalling does not bring back the keychain prompt. Do not re-sign it ad hoc.

## Portability

- Shared code, package scripts and tests must work from a clean checkout on Windows, macOS and Linux. Keep platform-specific behavior in the adapter that needs it. Use configuration, the OS and tool discovery for paths. Never require a particular user, drive, checkout location or global Git setting.
- Use Node path and filesystem APIs for local files, POSIX paths for protocol values, and argument arrays for child processes. Avoid shell-specific redirection and implicit script launchers. Run JavaScript fixtures with the current Node executable when a shebang is unavailable.
- Build fixtures in temporary directories. Exercise the same behavior without administrator rights, developer mode or locally installed editors. Keep real-device and licensed integration checks explicit. Preserve assertions when substituting native link types or executable layouts.
- Follow `.gitattributes` for line endings. Compare generated text consistently across checkouts and preserve byte-exact checks for binary data.
- For a portability fix, reproduce the failure on the affected OS and run the same regression on another OS locally or in CI. Report any unverified platform and any remaining failure separately.

## UI copy

Write to the person, never about the system. Every string the user sees says what it means for them and what to do next; it never explains how Pitter is built, what a prompt asked for, or what a database, enum or state is doing.

- A button, screen title, toast, empty state or error message names a person-visible outcome and the next action. Follow the voice and terminology in [DESIGN.md](DESIGN.md) section 6 (Content and locales).
- Pitter is chat-first. Keep worktrees and workspaces out of chat-first copy; when a location matters, name the project, folder or branch the user chose.
- Before you finish, read every user-facing string in the diff as someone who has never seen the prompt, the schema or the code.

The full checklist, examples, locale and phone rules are in the [ui-copy](.agents/skills/ui-copy/SKILL.md) skill.

## Reclaim completed worktrees and merged branches

The task owner cleans up dedicated worktrees when work finishes, including investigations without a PR; the merging agent does it for merges before reporting completion. Fetch `origin/main`, verify against the actual merged files (an ancestor check alone proves nothing about uncommitted edits), keep the primary checkout and anything still in use, never force-remove, and remove released worktrees with Orca (`orca worktree rm`) or `git worktree remove`. Delete a local branch only when nothing uses it and it is merged; delete the remote branch with an explicit lease (`git push --force-with-lease="refs/heads/$branch:$head" origin ":refs/heads/$branch"`) after printing the verified head SHA, then verify absence with `git ls-remote --exit-code --heads origin "refs/heads/$branch"`. Report what was removed, what stayed, and why. The full steps are in the [dev-verify-pr](.agents/skills/dev-verify-pr/SKILL.md) skill.
