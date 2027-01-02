---
name: dev-security
description: Keep secrets, personal data, released migrations, SSH host keys and trust boundaries intact in the public Pitter repository — blocked files and secret shapes, gitleaks, append-only migrations, host-key acceptance, PostgreSQL and Unity bridge trust, capture and app permissions, external URL opening, process stopping and isolated test profiles. Use before committing sensitive material or editing migrations, connections/SSH/DB/Unity code, capture, or opening external links.
---
<!-- Generated mirror of .agents/skills/dev-security/SKILL.md. Edit the canonical file and run node scripts/lint-agent-skills.mjs --write. Do not edit. -->

# Security and privacy guards

This repository is public. Treat every pushed commit as permanently published. `scripts/agent-guard.mjs` blocks the worst cases in git hooks and Claude Code hooks; the rest is on you.

## When to use

- Staging or committing anything that could contain credentials, personal data, local paths or screenshots.
- Editing `packages/server/src/storage/migrations.ts`.
- Changing SSH/SFTP/connections, databases, the Unity bridge, or app permissions/capture.
- Opening URLs from messages, pages, terminals or bots; stopping local processes; writing tests that start Pitter.

## Secrets and personal data

- Never commit API keys, tokens, passwords, pairing codes, private keys, signing files, `.env` files, or user databases.
- Never put real names, emails, usernames, home directory paths, device names, private hosts, or private IP addresses in code, tests, docs, logs, screenshots, commit messages, or pull requests. Do not commit original screenshots.
- Use obvious placeholders: `me@example.com`, `/Users/me`, `192.0.2.1`, `example.ts.net`.
- Read secrets from environment variables, the OS keychain, or the user data folder. Never log them or include them in error messages.
- Run `gitleaks git --staged --redact` before committing. CI scans all history on main and `HEAD^1..HEAD` on PRs. Add a `.gitleaks.toml` allowlist only for a confirmed non-secret and keep it narrow (`targetRules` + `paths` + `regexes`, like the existing entries).
- If a secret is exposed, tell the maintainer at once so it can be revoked. Deleting it in a later commit is not enough. Do not repeat the value in an issue, a pull request, or a chat.

## What the guard blocks (scripts/agent-guard.mjs)

- Paths: `.env`/`.env.*` (`.env.example`, `.env.sample`, `.env.template` allowed), `*.pem`, `*.key`, `*.p8`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `*.mobileprovision`, `google-services.json`, `GoogleService-Info.plist`, `id_rsa|id_dsa|id_ecdsa|id_ed25519`, `push-keys/`, `*.db`/`*.sqlite*`, `.git/hooks/`.
- Content: private key blocks; AWS (`AKIA`/`ASIA`), GitHub (`ghp_`/`github_pat_`), Slack (`xox?-`), Google API (`AIza`), `sk-…` keys — in staged additions, pushed commits and Write/Edit content.
- Commands: shell writes to protected paths, `--no-verify`, `git commit -n`, `-c core.hooksPath=…`, pushing `main`/`master`. Migrations: any edit removing or changing existing lines of `migrations.ts`. `AGENT_GUARD_SKIP=1` is an emergency bypass only, explained in the commit or PR; never for secrets or pushing main.

## Migrations are append-only

`packages/server/src/storage/migrations.ts` holds the released steps. Never edit or delete an existing step; add the next version. Keep existing data working (PR self-check "Storage and compatibility").

## SSH host keys

- A host key is trusted only when the user accepted it. `packages/server/src/connections/ssh-links.ts` raises `HostKeyUnknown` and stops **before authentication** when there is no accepted key — do not take out or ask for secrets before the key is accepted. Keep that order.
- Compare with `sameHostKey`, parse with `hostKeyOf` (`packages/connections/src/host-key.ts`). A changed key shows the previous fingerprint; never accept it automatically and never trust on first use without an explicit user action.
- Host keys and locked connection secrets stay sealed in the store; never log them or return them to the client.

## Database and Unity trust boundaries (docs/connection-trust.md)

- PostgreSQL: keep certificate verification on; there is no encryption-only mode; unknown TLS modes fail before connecting. Never turn TLS off to make a connection work.
- Write confirmation is an accidental-edit safeguard, not a human approval token. Never grant a writable connection to a browser-only client; use database roles. Do not log raw SQL or query parameters into browser history.
- Unity editor bridge token = permission to run project code. Keep `asset.patch` internal (no server command, CLI, MCP or Studio action exposes it); reject `.cs` and `.asmdef` in any data approval; code changes need a separate explicit approval bound to project, path, diff and revision, rechecked at execution.

## Capture and app permissions (docs/app-permissions.md)

Blocking beats temporary control, read-only and prompts; nothing overrides built-in blocks or emergency stop. Do not weaken the built-in password/authentication blocks or masking (screenshots are withheld during secure input and when a sensitive app may overlap). Update the daemon and screen helper together.

## External links

- A link from a message, page, terminal or bot opens only through `externalUrl` in `@pitter/protocol/external-url`: `openLink` (web), `openExternalLink` (desktop). Never call `window.open` or `shell.openExternal` with it directly. An OS settings screen lists its scheme at the call site (e.g. `['ms-settings:']`).

## Processes and test isolation

- To stop a local server: check the listening port, PID and command, then send SIGTERM to that PID only. Never `pkill -f`, `killall`, or `lsof -ti:<port> | xargs kill`.
- Test with isolated Pitter profiles. Never touch live Pitter or Orca sessions. Use disposable repositories, worktrees and terminals and clean them up; cleanup scripts print targets first and delete only when the id ends with the test path and it is not the main worktree.
- Release and signing steps (Developer ID signing, mobile OTA signing, store keys) stay explicit; do not ad-hoc re-sign the installed Mac app.

## Forbidden

- Committing a protected path or secret shape; repeating an exposed secret anywhere.
- Editing or deleting lines in `migrations.ts`.
- Auto-accepting a host key or authenticating before the key is trusted; logging secrets or raw SQL.
- Disabling TLS verification, exposing `asset.patch`, or weakening capture blocks to pass a test.
- `window.open` / `shell.openExternal` for external content; `pkill -f` / `killall` for local processes.

## Verify

```sh
node scripts/agent-guard.mjs --pre-commit   # after staging
gitleaks git --staged --redact
node --test scripts/guards.test.mjs
pnpm --filter @pitter/connections test
pnpm --filter @pitter/server test -- connections
```
