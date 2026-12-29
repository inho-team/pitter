# Pitter project rules

Pitter is a local-first environment for working with AI. Start in chat. A bot can outline a video or review code in a connected project. The [video engine](packages/video-engine/README.md) renders prepared scenes and narration. The [trading engine](engine/ARCHITECTURE.md) has core types and a CLI. Treat the [trading workflows](docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md) as proposals until implemented and released. See the [first chat](README.md#english), [mobile design](docs/superpowers/specs/2026-12-23-pitter-mobile-app-design.md), [analysis](docs/analysis/) and [plan archive](docs/superpowers/plans/).

Each desktop can run an independent server or connect as a client. A phone uses one registered server at a time. Check [server support by installer](README.md#메인-컴퓨터가-필요한가요). Each server keeps a separate SQLite database. Development builds can opt into [peer sync](docs/peer-sync.md) for selected record types. Processes, permissions and credentials stay local.

## UI copy

Text the user sees follows the rules in [AGENTS.md](AGENTS.md), shared with Codex. The checklist and before/after examples are in [.claude/skills/ui-copy/SKILL.md](.claude/skills/ui-copy/SKILL.md).

@AGENTS.md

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

## Names

- Use `Pitter` in UI text, the app name, and icons.
- Names in code (`@pitter/*` packages, types, functions) are `pitter` too. On a branch that split off before this change, run `node scripts/rename-internal.mjs`, commit, and then merge main.
- The command is `pitter`, skills are `pitter-*`, environment variables are `PITTER_*`, and the message marker is `[pitter]`. Keep accepting the `krill` command, `KRILL_*`, `krill: 끝냄`, and the old cookies so that existing installations keep working. Do not rename `krill.mjs` inside the bundle sent to other devices.
- The app identifier is `dev.pitter.desktop`, the data folder is `Pitter`, the keychain name is `Pitter 2` (never shown on screen), and the database is `pitter.db`. The first launch copies the `krill` folder. Files locked with the keys of the old names (`Pitter`, `krill`) are resealed with the new key, and then the old keychain items are deleted. Do not delete the old folder.
- The daemon (`dev.krill.daemon`), `krill Screen`, the folders of both daemons, and the command folders on other devices (`krill-cli`, `krill\cli`) are still `krill`. Installations and permissions depend on these names, so change them only by passing the [upgrade and rollback checks](docs/identifier-compatibility.md) for the stages in the [internal rename design](docs/superpowers/specs/2026-12-24-pitter-internal-rename-design.md).

## Repository layout

| Path | Role |
| --- | --- |
| `packages/protocol` | Pitter API types (shared by server and UI, zod) |
| `packages/orca-client` | orca connector (orca MIT code plus conformance tests, attribution in `NOTICE.md`) |
| `packages/cli` | `pitter` command, agent skill bodies, and installable stubs |
| `packages/daemon` | Windows terminal daemon and screen sharing on Windows and macOS (orca Rust host plus sessions and history, attribution in `NOTICE.md`) |
| `packages/screen-mac` | `krill Screen` Mac app (Swift, screen capture and input, started by the daemon) |
| `packages/video-engine` | `vengine` video engine (Rust, makes an MP4 from scene JSON and sentence WAVs, attribution in `NOTICE.md`) |
| `packages/scene` | 3D scene kit (Three.js, documents and messages for the isolated frame, built-in places) |
| `packages/server` | Pitter server (web server, translation, SQLite) |
| `apps/desktop` | Electron app (runs the server in main, tray) |
| `apps/web` | React web UI (Vite) |
| `engine/` | `pitter-trade` trading engine (Rust workspace, structure in `engine/ARCHITECTURE.md`) |
| `spikes/` | Throwaway experiment records (not checked) |
| `docs/references/` | Reference source clones (not committed) |

## Code

- TypeScript `strict`. Lint with oxlint, format with prettier, test with vitest.
- Use `pnpm test` during development. Before committing, run `pnpm check:static` and let the [pre-commit hook](.githooks/README.md) run affected tests. If the hook is not installed, run `pnpm test:affected --staged` after staging. All checks must pass. CI runs the full `pnpm check`.
- The web UI does not know orca formats. Keep code that handles orca responses in `packages/orca-client` only.
- Do not silently ignore an unknown orca response. Raise an error that names the method and describes the received value, with any secrets removed.
- When you add a screen feature, add its command and skill too, and record it in `scripts/cli-parity.json`. Without a command, give the reason under `user` (only the user may do it) or `screen` (it has no meaning outside the screen), or list it under `todo` if it is not built yet.

## Commits

- Commit format: `type(scope): summary`, in English.

## orca

- orca code is MIT. Keep the pinned commit and license notice for imported code in `packages/orca-client/NOTICE.md`.
- Do not start an `orca serve` just for Pitter. Attach to the running orca app by pairing.
- Tests must not touch orca sessions in real use. Conformance tests create only test repositories, worktrees, and terminals, and delete them when they finish.
- Cleanup scripts print their targets before deleting. Delete only when the id ends with the test path and it is not the main worktree.

## Processes

- To stop a local server or process, check the listening port, PID, and command, then send SIGTERM to that PID only. Do not use `pkill -f`, `killall`, or `lsof -ti:<port> | xargs kill`.
- Build the app you install on a Mac with `pnpm --filter @pitter/desktop dist`. It must be signed with a Developer ID so that reinstalling does not bring back the keychain prompt. Do not re-sign it ad hoc.

## Lint limits

`pnpm lint` checks file length, function length, and complexity against the ceilings in `scripts/lint-limits.json`. Run `node scripts/lint-limits.mjs --ratchet` (or `--prune`) after reducing violations. Both commands lower ceilings and drop obsolete entries. New violations fail.

If an existing exception must grow, run `node scripts/lint-limits.mjs --raise '<exact key>'` and include a separate line in the PR description starting with `--raise <exact key>: ` followed by the reason. Each approved increase requires removing another exception in the same PR. CI checks committed ceilings against the base commit and enforces the production and combined test and script caps in [the lint rules](scripts/lint-limit-rules.mjs). Keep the kind field generated from the file path. Use `node --test scripts/lint-limits.test.mjs` to check the matching rules.
